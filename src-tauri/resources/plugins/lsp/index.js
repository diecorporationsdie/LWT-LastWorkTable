/**
 * LSP-клиент: автодополнение и диагностика от настоящих языковых серверов.
 *
 * ## Что делает плагин
 *
 * 1. По конфигурации находит сервер для языка (`rust-analyzer`, `typescript-language-server`, …).
 * 2. Проверяет, что программа есть в PATH (`proc.which`): «сервер не установлен» —
 *    это сообщение для пользователя, а не ошибка плагина.
 * 3. Запускает процесс, инициализирует его, открывает документы.
 * 4. Публикует `lsp.api` и связывается с редактором через `editor.api`:
 *    автодополнение подключается как провайдер, диагностика — как событие.
 *
 * ## Почему отдельный плагин, а не часть редактора
 *
 * Языковой сервер — это внешняя программа и отдельный процесс. Редактор не
 * должен зависеть от того, установлен ли `rust-analyzer`. Если LSP нет —
 * редактор работает с автодополнением по словам документа.
 *
 * ## Почему `proc`, а не `pty`
 *
 * LSP говорит по stdio бинарным протоколом с `Content-Length`. PTY подмешивает
 * эхо и преобразования строк — сообщения бы побились. `proc` даёт чистый stdout.
 */

/** @typedef {import('../../../../src/core/plugin').PluginContext} PluginContext */
/** @typedef {import('../../../../src/core/plugin/capabilities').SyntaxApi} SyntaxApi */
/** @typedef {import('../../../../src/core/plugin/capabilities').EditorApi} EditorApi */

import { LanguageServer, fromUri } from './lib/server.js';
import { rangeToEditor } from './lib/positions.js';

/**
 * Конфигурация серверов.
 *
 * `command` ищется в PATH. `args` — массив, а не строка: оболочка не
 * используется, иначе путь с пробелом развалился бы.
 *
 * Список намеренно короткий: это не маркетплейс, а рабочая база для тех
 * языков, которые реально используются в этом проекте (Rust и TS/JS).
 * Добавить свой — через `ctx.storage` ключ `servers`.
 *
 * @type {Record<string, { command: string; args: string[]; env?: Record<string, string>; rootMarkers?: string[] }>}
 */
const DEFAULT_SERVERS = {
  rust: {
    command: 'rust-analyzer',
    args: [],
    rootMarkers: ['Cargo.toml'],
  },
  typescript: {
    command: 'typescript-language-server',
    args: ['--stdio'],
    rootMarkers: ['tsconfig.json', 'package.json'],
  },
  typescriptreact: {
    command: 'typescript-language-server',
    args: ['--stdio'],
    rootMarkers: ['tsconfig.json', 'package.json'],
  },
  javascript: {
    command: 'typescript-language-server',
    args: ['--stdio'],
    rootMarkers: ['jsconfig.json', 'package.json'],
  },
  javascriptreact: {
    command: 'typescript-language-server',
    args: ['--stdio'],
    rootMarkers: ['jsconfig.json', 'package.json'],
  },
};

/** Предел: больше двух серверов одновременно держать не нужно. */
const MAX_SERVERS = 4;

/** @param {PluginContext} ctx */
export async function activate(ctx) {
  /** @type {any} */
  const proc = await ctx.services.get('proc');
  if (!proc) throw new Error('proc service unavailable');

  /** @type {any} */
  const fs = await ctx.services.get('core.fs');

  /** @type {Map<string, LanguageServer>} */
  const servers = new Map();
  /**
   * Состояние серверов по языкам: статус, PID, ошибка, команда.
   *
   * `status` — единый словарь для пользователя: `starting` с момента запроса
   * на запуск, `ready` после `initialize`, `stopped` после штатной остановки,
   * `error` при отсутствии программы/падении/таймауте.
   *
   * @type {Map<string, { ready: boolean; status: 'starting'|'ready'|'stopped'|'error'; pid: number | null; error?: string; command?: string; languageId: string }>}
   */
  const states = new Map();
  /** @type {string | null} */
  let workspaceRoot = null;
  /** @type {Record<string, { command: string; args: string[]; env?: Record<string, string>; rootMarkers?: string[] }>} */
  let config = { ...DEFAULT_SERVERS };

  const stored = await ctx.storage.get('servers');
  if (stored && typeof stored === 'object') {
    config = { ...config, .../** @type {any} */ (stored) };
  }

  const root = await ctx.storage.get('workspaceRoot');
  if (typeof root === 'string') workspaceRoot = root;

  ctx.subscriptions.add(
    ctx.events.on('explorer:rootChanged', (payload) => {
      const args = /** @type {{ path?: string } | null} */ (payload);
      if (!args?.path) return;
      workspaceRoot = args.path;
      // Смена проекта — другие корни, другие серверы. Старые гасим: иначе они
      // держат файлы и индексы от прошлого проекта.
      void restartAll();
    }),
  );

  /**
   * Записать переход состояния и сделать его видимым: событие `lsp:state`
   * (statusbar рисует точку), строка в logger (её забирает history) — на
   * каждый переход, а не только на итог.
   *
   * @param {string} languageId
   * @param {'starting'|'ready'|'stopped'|'error'} status
   * @param {string} [error]
   * @param {{ quiet?: boolean; pidOverride?: number | null }} [options]
   */
  function setState(languageId, status, error, options = {}) {
    const entry = config[languageId];
    const previous = states.get(languageId);
    const pid = options.pidOverride !== undefined ? options.pidOverride : (servers.get(languageId)?.pid ?? null);
    const next = {
      ready: status === 'ready',
      status,
      pid: status === 'ready' || status === 'starting' ? pid : null,
      ...(error ? { error } : {}),
      ...(entry?.command ? { command: entry.command } : {}),
      languageId,
    };
    states.set(languageId, next);
    if (options.quiet) return next;
    publishState();
    // Строка перехода: уровень error для ошибок — history покрасит красным.
    const line = `LSP ${languageId}: ${previous?.status ?? 'нет'} → ${status}${next.pid ? ` (pid ${next.pid})` : ''}${error ? ` — ${error}` : ''}`;
    if (status === 'error') ctx.log.error(line);
    else ctx.log.info(line);
    ctx.events.emit('lsp:transition', {
      languageId,
      from: previous?.status ?? null,
      to: status,
      status,
      pid: next.pid,
      error,
      message: line,
      at: Date.now(),
    });
    void ctx.io.publish('transition', { languageId, from: previous?.status ?? null, to: status, pid: next.pid, error });
    return next;
  }

  /** Перезапустить все серверы (после смены проекта или конфигурации). */
  async function restartAll() {
    const handle = await ctx.progress.begin('Перезапуск LSP');
    try {
      for (const [, server] of servers) await server.stop();
      for (const languageId of [...states.keys()]) {
        setState(languageId, 'stopped', undefined, { pidOverride: null });
      }
      servers.clear();
      // Открытые документы запускают свои серверы заново по требованию при
      // следующем запросе автодополнения; здесь только явная остановка.
      publishState();
      handle.done();
      ctx.events.emit('lsp:restarted', { ok: true });
    } catch (error) {
      handle.fail(error);
      ctx.log.error(`Перезапуск LSP: ошибка — ${String(error)}`);
      ctx.ui.notify(`Не удалось перезапустить языковые серверы: ${String(error)}`, {
        level: 'error',
      });
      ctx.events.emit('lsp:restarted', { ok: false, error: String(error) });
      throw error;
    }
  }

  function publishState() {
    const snapshot = Object.fromEntries(states);
    ctx.events.emit('lsp:state', snapshot);
    void ctx.io.publish('stateChanged', snapshot);
  }

  /**
   * Найти корень проекта по маркерам (`Cargo.toml`, `tsconfig.json`).
   * @param {string | null} startPath
   * @param {string[]} markers
   */
  async function findRoot(startPath, markers) {
    if (!startPath || !fs) return workspaceRoot;
    // Ищем вверх до 6 уровней: дальше уже не «корень проекта».
    let dir = startPath;
    for (let depth = 0; depth < 6; depth++) {
      for (const marker of markers) {
        const candidate = `${dir}\\${marker}`;
        const exists = await fs.exists(candidate).catch(() => false);
        if (exists) return dir;
      }
      const parent = dir.replace(/[\\/][^\\/]+$/, '');
      if (parent === dir || !parent) break;
      dir = parent;
    }
    return workspaceRoot;
  }

  /**
   * Получить (или запустить) сервер для языка.
   *
   * @param {string} languageId
   * @returns {Promise<LanguageServer | null>}
   */
  async function ensureServer(languageId) {
    const existing = servers.get(languageId);
    if (existing?.ready) return existing;
    if (existing) await existing.stop();

    const entry = config[languageId];
    if (!entry) {
      ctx.log.debug(`LSP для "${languageId}" не настроен`);
      return null;
    }

    // Запуск сервера (spawn + initialize + didOpen) — долгая операция:
    // statusbar показывает лоадер-нянкета, history пишет строку. Handle
    // явно завершается на каждом из выходов, чтобы операция не повисла.
    const progress = await ctx.progress.begin(`Запуск LSP: ${languageId}`);
    ctx.log.info(`LSP ${languageId}: запуск — ${entry.command}`);
    let progressDone = false;
    const finishOk = () => {
      if (progressDone) return;
      progressDone = true;
      progress.done();
    };
    /** @param {unknown} error */
    const finishFail = (error) => {
      if (progressDone) return;
      progressDone = true;
      progress.fail(error);
    };

    // Проверка наличия программы: без неё пользователь получит «os error 2».
    const resolved = await proc.which(entry.command).catch(() => null);
    if (!resolved) {
      const message = `не найдена программа "${entry.command}"`;
      setState(languageId, 'error', message);
      finishFail(message);
      ctx.log.info(
        `LSP для "${languageId}" недоступен: "${entry.command}" нет в PATH. ` +
          'Установите сервер или задайте другой через команду lsp.setServers.',
      );
      ctx.ui.notify(`LSP ${languageId}: ${message}`, { level: 'warn' });
      return null;
    }

    if (servers.size >= MAX_SERVERS) {
      ctx.log.warn(`достигнут предел серверов (${MAX_SERVERS}): ${languageId} не запущен`);
      finishFail(`достигнут предел серверов (${MAX_SERVERS})`);
      return null;
    }

    const projectRoot = await findRoot(workspaceRoot, entry.rootMarkers ?? []);
    const server = new LanguageServer({
      languageId,
      onStateChange: (state) => {
        // Сервер сам сообщает переходы: ready после initialize, error/stopped
        // при выходе процесса или ошибке чтения. Записываем их в историю.
        // PID до `ready` ещё может быть не присвоен — тогда он null.
        if (state.ready) setState(state.languageId, 'ready');
        else if (state.error) setState(state.languageId, 'error', state.error);
        else setState(state.languageId, 'stopped');
      },
    });
    // «starting» виден пользователю до первого ответа сервера.
    setState(languageId, 'starting');

    server.onDiagnostics((params) => {
      const payload = /** @type {{ uri?: string; diagnostics?: any[] } | null} */ (params);
      if (!payload?.uri) return;
      const path = normalizePath(fromUri(payload.uri));

      // Текст нужен, чтобы перевести позиции LSP (строка/символ) в
      // 1-based строки/колонки редактора. Ключи в `openTexts` нормализованы
      // тем же способом: URI даёт `C:/p/a.rs`, а редактор — `C:\p\a.rs`.
      const text = openTexts.get(path)?.text ?? '';

      const diagnostics = (payload.diagnostics ?? []).map((d) => {
        const range = d.range ?? {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        };
        const mapped = rangeToEditor(text, range);
        return {
          line: mapped.line,
          column: mapped.column,
          endLine: mapped.endLine,
          endColumn: mapped.endColumn,
          message: d.message ?? '',
          severity: severityName(d.severity),
        };
      });

      ctx.events.emit('editor:diagnostics', { path, diagnostics });
      ctx.events.emit('lsp:diagnostics', { path, diagnostics });
    });

    try {
      await server.start({
        proc,
        command: entry.command,
        args: entry.args ?? [],
        cwd: projectRoot ?? undefined,
        env: entry.env,
        rootPath: projectRoot ?? undefined,
        rootUri: projectRoot ? pathToUri(projectRoot) : null,
      });
    } catch (e) {
      ctx.log.error(`не удалось запустить LSP для "${languageId}"`, e);
      setState(languageId, 'error', String(e));
      finishFail(e);
      await server.stop();
      return null;
    }

    servers.set(languageId, server);
    setState(languageId, 'ready');
    finishOk();
    ctx.log.info(`LSP запущен: ${languageId} (${entry.command})`);

    // Открываем уже открытые документы этого языка: сервер стартовал позже,
    // и без didOpen он о них не знает.
    for (const [path, doc] of openTexts) {
      if (doc.languageId === languageId) server.didOpen(path, doc.text, languageId);
    }

    return server;
  }

  /**
   * Открытые документы: путь → текст и язык.
   *
   * Нужны для двух вещей: открыть документ на сервере, который стартовал
   * позже, и перевести диагностику (LSP даёт позиции, а не текст).
   *
   * @type {Map<string, { text: string; languageId: string }>}
   */
  const openTexts = new Map();

  // --- связь с редактором --------------------------------------------------

  /**
   * Подключиться к редактору, когда он появится.
   *
   * Ожидание не блокирует активацию: `editor` может стартовать позже, а
   * `waitFor` внутри `activate()` держал бы очередь запуска до таймаута.
   * LSP без редактора работоспособен — просто без автодополнения.
   *
   * @param {any} editorHandle
   */
  function connectEditor(editorHandle) {
    /** @type {EditorApi} */
    const editor = /** @type {any} */ (editorHandle.api);
    ctx.log.info(`editor.api найден (${editorHandle.pluginId}@${editorHandle.version})`);

    // Автодополнение: провайдер спрашивает у сервера, а при его отсутствии
    // возвращает пусто — редактор тогда использует слова документа.
    editor.setCompletionProvider(async (/** @type {any} */ context) => {
      const { path, value, line, column } = context;

      // Язык определяем по пути через syntax.api: LSP не должен знать
      // расширений сам.
      const syntaxHandle = await ctx.capabilities.find('syntax.api');
      /** @type {SyntaxApi | null} */
      const syntax = syntaxHandle ? /** @type {any} */ (syntaxHandle.api) : null;
      const language = syntax?.detect?.(path) ?? null;
      if (!language) return [];

      openTexts.set(normalizePath(path), { text: value, languageId: language.id });

      const server = await ensureServer(language.id);
      if (!server) return [];

      // Документ мог быть открыт после старта сервера.
      server.didOpen(path, value, language.id);
      server.didChange(path, value);

      const items = await server.completion(path, value, line, column);
      return normalizeCompletions(items);
    });

    // Отслеживаем открытие/закрытие/изменение, чтобы держать сервер в курсе.
    ctx.subscriptions.add(
      ctx.events.on('editor:opened', (payload) => {
        const args = /** @type {{ path?: string } | null} */ (payload);
        if (args?.path) void trackDocument(args.path);
      }),
    );

    ctx.subscriptions.add(
      ctx.events.on('editor:changed', (payload) => {
        const args = /** @type {{ path?: string; value?: string } | null} */ (payload);
        if (!args?.path || typeof args.value !== 'string') return;

        const doc = openTexts.get(normalizePath(args.path));
        if (!doc) return;

        // Без `didChange` сервер видит только текст на момент открытия файла:
        // автодополнение и диагностика отстают от того, что набрал
        // пользователь, вплоть до полной неактуальности.
        const server = servers.get(doc.languageId);
        if (!server?.ready) return;

        doc.text = args.value;
        server.didChange(args.path, args.value);
      }),
    );

    ctx.subscriptions.add(
      ctx.events.on('editor:closed', (payload) => {
        const args = /** @type {{ path?: string } | null} */ (payload);
        if (!args?.path) return;
        const key = normalizePath(args.path);
        const doc = openTexts.get(key);
        openTexts.delete(key);
        if (!doc) return;
        servers.get(doc.languageId)?.didClose(args.path);
      }),
    );
  }

  // Редактор мог уже быть — тогда подключаемся сразу; иначе ждём появления
  // в фоне и не задерживаем запуск IDE.
  void ctx.capabilities
    .find('editor.api')
    .then((handle) => {
      if (handle) {
        connectEditor(handle);
        return;
      }
      void ctx.capabilities
        .waitFor('editor.api', { timeoutMs: 0 })
        .then((later) => {
          if (later) connectEditor(later);
        })
        .catch((error) => {
          ctx.log.warn('редактор не подключился', error);
        });
    })
    .catch((error) => {
      ctx.log.warn('editor.api недоступен: LSP работает без автодополнения', error);
    });

  /**
   * Зарегистрировать открытый документ и запустить сервер.
   * @param {string} path
   */
  async function trackDocument(path) {
    const syntaxHandle = await ctx.capabilities.find('syntax.api');
    /** @type {SyntaxApi | null} */
    const syntax = syntaxHandle ? /** @type {any} */ (syntaxHandle.api) : null;
    const language = syntax?.detect?.(path) ?? null;
    if (!language) return;

    // Текст берём из вкладки: редактор отдаёт его через `listTabs`? Нет —
    // через capability нет чтения содержимого, поэтому читаем с диска.
    // Это корректно: `editor:opened` приходит сразу после чтения файла.
    const file = await fs?.readText(path).catch(() => null);
    if (!file) return;

    openTexts.set(normalizePath(path), { text: file.content, languageId: language.id });
    const server = await ensureServer(language.id);
    server?.didOpen(path, file.content, language.id);
  }

  // --- команды ------------------------------------------------------------

  ctx.subscriptions.add(
    ctx.commands.register('lsp.state', () => {
      const snapshot = Object.fromEntries(states);
      // Команда «состояние» не должна быть невидимой: короткая запись в лог
      // (её видит history как информационную строку) + событие для панелей.
      ctx.log.info(
        `lsp.state: ${Object.entries(snapshot)
          .map(([id, value]) => `${id}=${value.status}${value.pid ? ` pid=${value.pid}` : ''}`)
          .join(', ') || 'серверы не запускались'}`,
      );
      ctx.events.emit('lsp:status', snapshot);
      return snapshot;
    }, 'Состояние языковых серверов (доступность, PID, статус)'),
  );
  ctx.subscriptions.add(
    ctx.commands.register('lsp.status', async () => {
      // «Доступность программы, PID, статус» одним вызовом для панели/палитры.
      /** @type {Record<string, { configured: boolean; installed: boolean; command: string; found: string | null; status: string; pid: number | null; error?: string }>} */
      const out = {};
      for (const [languageId, entry] of Object.entries(config)) {
        const found = await proc.which(entry.command).catch(() => null);
        const current = states.get(languageId);
        out[languageId] = {
          configured: true,
          installed: Boolean(found),
          command: entry.command,
          found: found ?? null,
          status: current?.status ?? 'stopped',
          pid: current?.pid ?? null,
          ...(current?.error ? { error: current.error } : {}),
        };
      }
      ctx.events.emit('lsp:status', out);
      return out;
    }, 'Статус языковых серверов: программа, PID, starting/ready/stopped/error'),
  );
  ctx.subscriptions.add(
    ctx.commands.register(
      'lsp.restart',
      /**
       * @param {{ languageId?: string } | undefined} args
       */
      async (args) => {
        const label = args?.languageId ? `Перезапуск LSP: ${args.languageId}` : 'Перезапуск всех LSP';
        const handle = await ctx.progress.begin(label);
        try {
          if (args?.languageId) {
            const languageId = args.languageId;
            const server = servers.get(languageId);
            if (server) {
              await server.stop();
              servers.delete(languageId);
            }
            setState(languageId, 'stopped');
            handle.done();
            ctx.events.emit('lsp:restarted', { languageId, ok: true });
            return true;
          }
          await restartAll();
          handle.done();
          return true;
        } catch (error) {
          handle.fail(error);
          ctx.ui.notify(`${label}: ${String(error)}`, { level: 'error' });
          ctx.events.emit('lsp:restarted', {
            ok: false,
            languageId: args?.languageId,
            error: String(error),
          });
          return false;
        }
      },
      'Перезапустить языковой сервер',
    ),
  );
  ctx.subscriptions.add(
    ctx.commands.register(
      'lsp.setServers',
      /**
       * @param {{ servers?: Record<string, any> } | undefined} args
       */
      async (args) => {
        if (!args?.servers) return config;
        config = { ...config, ...args.servers };
        await ctx.storage.set('servers', config);
        await restartAll();
        return config;
      },
      'Настроить языковые серверы',
    ),
  );
  ctx.subscriptions.add(
    ctx.commands.register('lsp.available', async () => {
      /** @type {Record<string, { configured: boolean; found: string | null }>} */
      const out = {};
      for (const [languageId, entry] of Object.entries(config)) {
        const found = await proc.which(entry.command).catch(() => null);
        out[languageId] = { configured: true, found: found ?? null };
      }
      return out;
    }, 'Какие языковые серверы доступны'),
  );

  // --- публичный API ------------------------------------------------------

  const api = {
    version: '1.1.0',
    /**
     * Запросить автодополнение напрямую.
     * @param {string} languageId
     * @param {string} path
     * @param {string} text
     * @param {number} line
     * @param {number} column
     */
    async completion(languageId, path, text, line, column) {
      // Текст запоминаем до запроса: диагностика может прийти в ответ на
      // `didOpen`, и для перевода позиций ей нужен именно этот текст.
      openTexts.set(normalizePath(path), { text, languageId });

      const server = await ensureServer(languageId);
      if (!server) return [];
      server.didOpen(path, text, languageId);
      server.didChange(path, text);
      return normalizeCompletions(await server.completion(path, text, line, column));
    },
    /** @param {string} languageId */
    isReady: (languageId) => servers.get(languageId)?.ready ?? false,
    state: () => Object.fromEntries(states),
    /** @param {string} languageId */
    restart: (languageId) => ctx.commands.execute('lsp.restart', { languageId }),
  };
  const status = await ctx.capabilities.provide('lsp.api', api);
  if (status.code !== 200) {
    throw new Error(`не удалось опубликовать lsp.api: ${status.message ?? status.code}`);
  }

  ctx.subscriptions.add({
    dispose: () => {
      for (const [, server] of servers) void server.stop();
      servers.clear();
    },
  });

  ctx.log.info('LSP-клиент готов (серверы запускаются по требованию)');
}

/**
 * Привести путь к одному виду.
 *
 * URI отдаёт `C:/p/a.rs`, редактор и файловая система — `C:\p\a.rs`. Без
 * нормализации диагностика для файла не находила бы его текст, и позиции
 * считались бы по пустой строке — то есть подчёркивалось бы не то место.
 *
 * @param {string} path
 */
function normalizePath(path) {
  return String(path).replace(/\//g, '\\');
}

/**
 * Привести элементы `CompletionItem` LSP к виду попапа редактора.
 *
 * @param {any[]} items
 */
function normalizeCompletions(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    // `insertText` или `textEdit.newText`: сервер вправе использовать любой.
    const edit = item.textEdit;
    const insertText =
      (edit && 'newText' in edit ? edit.newText : undefined) ?? item.insertText ?? item.label;

    return {
      label: String(item.label ?? ''),
      detail: typeof item.detail === 'string' ? item.detail : undefined,
      insertText: String(insertText),
      kind: kindName(item.kind),
    };
  });
}

/**
 * Числовой `CompletionItemKind` LSP → имя для иконки.
 * @param {number | undefined} kind
 */
function kindName(kind) {
  switch (kind) {
    case 2:
      return 'method';
    case 3:
      return 'function';
    case 4:
      return 'function';
    case 5:
      return 'field';
    case 6:
      return 'variable';
    case 7:
      return 'class';
    case 8:
      return 'interface';
    case 9:
      return 'module';
    case 10:
      return 'property';
    case 14:
      return 'keyword';
    case 15:
      return 'snippet';
    case 21:
      return 'constant';
    case 22:
      return 'type';
    case 25:
      return 'type';
    default:
      return 'text';
  }
}

/**
 * Числовой `DiagnosticSeverity` LSP → имя для стиля.
 * @param {number | undefined} severity
 */
function severityName(severity) {
  switch (severity) {
    case 1:
      return 'error';
    case 2:
      return 'warning';
    case 3:
      return 'info';
    default:
      return 'info';
  }
}

/**
 * Путь → URI (для `rootUri`).
 * @param {string} path
 */
function pathToUri(path) {
  const normalized = path.replace(/\\/g, '/');
  const withSlash = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return `file://${encodeURI(withSlash)}`;
}
