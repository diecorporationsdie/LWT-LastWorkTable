/**
 * История изменений файлов: отмена по `Ctrl+Z`.
 *
 * ## Что делает
 *
 * Слушает изменения файлов и сохраняет снимки содержимого. `Ctrl+Z`:
 *
 * - фокус в редакторе — откатывает **текущий таб** к предыдущему снимку;
 * - фокус в проводнике — откатывает **последнее файловое действие**
 *   (удаление, переименование, создание), возвращая файл.
 *
 * ## Почему хеши, а не копии текста
 *
 * Снимок каждого изменения — это полный текст файла. На 100 шагах по файлу в
 * 100 КБ получилось бы 10 МБ на один файл, и IDE начала бы есть память
 * незаметно. Здесь хранится **хеш** содержимого (для определения «изменилось
 * ли» и дедупликации) плюс сам текст только для последних снимков.
 *
 * ## Почему кольцевой буфер
 *
 * Память ограничена: 100 шагов на файл, не больше. Старые вытесняются —
 * отмена на 101-й шаг назад просто недоступна, зато IDE не растёт.
 *
 * ## Границы
 *
 * Это отмена **на уровне файла**, а не посимвольная. Посимвольная уже есть
 * в `textarea` (`execCommand('undo')`). Здесь — «вернуть файл к состоянию
 * до правки» и «вернуть удалённый файл», чего нативная отмена не умеет.
 */

/** @typedef {import('../../../../src/core/plugin').PluginContext} PluginContext */

import {
  RingBuffer,
  escapeHtml,
  rowClassFor,
  sanitizeText,
} from './lib/format.js';
import {
  logLineToRow,
  logToRow,
  lspTransitionToRow,
  pluginEventToRow,
  progressToRow,
} from './lib/entries.js';

const STORAGE_KEY = 'history';
/** Сколько шагов хранить на файл. */
const MAX_STEPS = 100;
/** Сколько файлов помнить одновременно: иначе буфер растёт бесконечно. */
const MAX_FILES = 200;
/** Предел размера файла: большие бинарники не историзуем. */
const MAX_BYTES = 2 * 1024 * 1024;
/** Задержка перед снимком: набор текста не должен создавать шаг на символ. */
const DEBOUNCE_MS = 700;

/**
 * @typedef {Object} Snapshot
 * @property {string} hash хеш содержимого
 * @property {number} at время снимка
 * @property {string | null} text содержимое (`null` — файл был удалён)
 * @property {'edit'|'create'|'delete'|'rename'} kind
 * @property {string} [from] прежний путь при переименовании
 */

/** @param {PluginContext} ctx */
export async function activate(ctx) {
  /** @type {any} */ (await ctx.services.get('core.fs'));

  /**
   * История по пути: массив снимков, новые в конце.
   * @type {Map<string, Snapshot[]>}
   */
  const history = new Map();

  /** Очередь «что откатывать»: последнее действие сверху. */
  /** @type {Array<{ path: string; kind: string }>} */
  const undoStack = [];

  /** Фокус в проводнике — откат файловых действий, иначе — откат таба. */
  let explorerFocused = false;

  // --- Хеширование -------------------------------------------------------

  /**
   * SHA-256 содержимого.
   *
   * `crypto.subtle` есть в WebView2 и в Node 20+. Если его нет (старый
   * движок), падаем на простой FNV-1a: коллизии возможны, но для «изменилось
   * ли» этого достаточно, а падать из-за отсутствия API нельзя.
   *
   * @param {string} text
   * @returns {Promise<string>}
   */
  async function hash(text) {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      try {
        const data = new TextEncoder().encode(text);
        const digest = await subtle.digest('SHA-256', data);
        return [...new Uint8Array(digest)]
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      } catch {
        // Падать нельзя: ниже есть запасной вариант.
      }
    }

    // FNV-1a 32 бита: быстро, без API.
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `fnv:${h.toString(16)}`;
  }

  // --- Снимки ------------------------------------------------------------

  /** @param {string} path @returns {Snapshot[]} */
  function bucket(path) {
    let list = history.get(path);
    if (!list) {
      list = [];
      history.set(path, list);
      // Больше `MAX_FILES` файлов не держим: вытесняем самый старый.
      if (history.size > MAX_FILES) {
        const oldest = history.keys().next().value;
        if (oldest !== undefined) history.delete(oldest);
      }
    }
    return list;
  }

  /**
   * Записать снимок, если содержимое отличается от последнего.
   *
   * @param {string} path
   * @param {string | null} text
   * @param {Snapshot['kind']} kind
   * @param {string} [from]
   */
  async function push(path, text, kind, from) {
    if (text !== null && text.length > MAX_BYTES) return;

    const digest = text === null ? 'deleted' : await hash(text);
    const list = bucket(path);
    const last = list.at(-1);
    // Дубликат не нужен: отмена на тот же текст ничего не изменит.
    if (last && last.hash === digest && last.kind === kind) return;

    list.push({ hash: digest, at: Date.now(), text, kind, from });
    if (list.length > MAX_STEPS) list.splice(0, list.length - MAX_STEPS);

    undoStack.push({ path, kind });
    if (undoStack.length > MAX_STEPS) undoStack.splice(0, undoStack.length - MAX_STEPS);

    await persistSoon();
  }

  /** Сохранение на диск с задержкой: не писать на каждый символ. */
  let saveTimer = 0;
  function persistSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      void persist();
    }, 1500);
  }

  async function persist() {
    // Тексты не сохраняем между сессиями: это память, а не документ.
    /** @type {Record<string, Array<{ hash: string; at: number; kind: string }>>} */
    const meta = {};
    for (const [path, list] of history) {
      meta[path] = list.map((s) => ({ hash: s.hash, at: s.at, kind: s.kind }));
    }
    await ctx.storage.set(STORAGE_KEY, meta).catch(() => {});
  }

  // --- Отслеживание изменений -------------------------------------------

  /**
   * Прочитать файл и записать снимок.
   *
   * @param {string} path
   * @param {Snapshot['kind']} kind
   * @param {string} [from] прежний путь при переименовании
   */
  async function capture(path, kind = 'edit', from) {
    const fs = /** @type {any} */ (await ctx.services.get('core.fs'));
    if (!fs?.readText) return;

    try {
      const file = await fs.readText(path);
      await push(path, file?.content ?? '', kind, from);
    } catch {
      // Файла нет — это удаление.
      await push(path, null, 'delete');
    }
  }

  // Редактор сообщает о правке — снимаем снимок с задержкой.
  /** @type {Map<string, number>} */
  const timers = new Map();

  ctx.subscriptions.add(
    ctx.events.on('editor:changed', (payload) => {
      const args = /** @type {{ path?: string; value?: string } | null} */ (payload);
      if (!args?.path) return;

      // Если редактор прислал текст — берём его, не читая диск.
      if (typeof args.value === 'string') {
        const path = args.path;
        const value = args.value;
        const existing = timers.get(path);
        if (existing) clearTimeout(existing);
        timers.set(
          path,
          setTimeout(() => {
            timers.delete(path);
            void push(path, value, 'edit');
          }, DEBOUNCE_MS),
        );
        return;
      }

      void capture(args.path, 'edit');
    }),
  );

  // Открытие файла — точка «до правки»: иначе первый `Ctrl+Z` некуда откатывать.
  ctx.subscriptions.add(
    ctx.events.on('editor:opened', (payload) => {
      const args = /** @type {{ path?: string } | null} */ (payload);
      if (args?.path) void capture(args.path, 'edit');
    }),
  );

  // Проводник сообщает об операциях одним событием с `kind` — они тоже
  // отменяемы. Каталоги не историзуем: отмена удаления папки — это отдельная
  // операция с деревом, а не с содержимым одного файла.
  /** @type {Record<string, Snapshot['kind']>} */
  const OPERATION_KINDS = { created: 'create', renamed: 'rename', removed: 'delete' };
  ctx.subscriptions.add(
    ctx.events.on('explorer:changed', (payload) => {
      const args = /** @type {{ path?: string; kind?: string; from?: string; isDir?: boolean } | null} */ (payload);
      if (!args?.path || args.isDir) return;
      const kind = OPERATION_KINDS[args.kind ?? ''];
      if (!kind) return;
      if (kind === 'delete') void push(args.path, null, 'delete');
      else void capture(args.path, kind, args.from);
    }),
  );

  // `Ctrl+Z` уже занят `editor.undo` (нативная отмена по символам). Перекрывать
  // его нельзя: в редакторе посимвольная отмена точнее, и пользователь ждёт
  // именно её. Поэтому `history` не ворует клавишу, а перехватывает **только
  // в проводнике** — там своего `Ctrl+Z` нет, и отменять нечего, кроме
  // файловых операций.
  //
  // Приоритет выше `editor.undo` (10): ядро хранит привязки к одному
  // сочетанию стопкой, поэтому по уходе фокуса из дерева редакторская отмена
  // снова становится действующей.
  /** @type {{ dispose(): void } | null} */
  let undoBinding = null;

  function syncUndoBinding() {
    if (explorerFocused && !undoBinding) {
      undoBinding = ctx.keybindings.register('Ctrl+Z', 'history.undoOperation', {
        priority: 20,
        description: 'Отменить операцию в проводнике',
      });
      return;
    }
    if (!explorerFocused && undoBinding) {
      undoBinding.dispose();
      undoBinding = null;
    }
  }

  // Привязку надо снять и при выгрузке плагина, пока фокус ещё в дереве.
  ctx.subscriptions.add({ dispose: () => undoBinding?.dispose() });

  // Фокус в дереве: `Ctrl+Z` отменяет файловые операции.
  ctx.subscriptions.add(
    ctx.events.on('explorer:focus', () => {
      explorerFocused = true;
      syncUndoBinding();
    }),
  );
  ctx.subscriptions.add(
    ctx.events.on('explorer:blur', () => {
      explorerFocused = false;
      syncUndoBinding();
    }),
  );

  // --- Отмена ------------------------------------------------------------

  /**
   * Откатить файл к предыдущему снимку.
   *
   * @param {string} path
   * @returns {Promise<boolean>}
   */
  async function undoFile(path) {
    const list = history.get(path);
    if (!list || list.length < 2) return false;

    const fs = /** @type {any} */ (await ctx.services.get('core.fs'));
    if (!fs) return false;

    // Последний снимок — текущее состояние; откатываемся к предыдущему.
    list.pop();
    const previous = list.at(-1);
    if (!previous) return false;

    try {
      if (previous.text === null) {
        // Предыдущее состояние — файла не было.
        await fs.remove(path, true);
      } else {
        await fs.writeFile(path, previous.text);
      }

      ctx.events.emit('editor:reloaded', { path });
      ctx.ui.notify(`Отменено: ${path.split(/[\\/]/).pop()}`, {
        level: 'info',
        timeoutMs: 1500,
      });
      return true;
    } catch (error) {
      ctx.ui.notify(`Не удалось отменить: ${String(error)}`, {
        level: 'error',
        timeoutMs: 3000,
      });
      return false;
    }
  }

  /**
   * Откатить последнее файловое действие (удаление/переименование/создание).
   *
   * @returns {Promise<boolean>}
   */
  async function undoFileOperation() {
    const fs = /** @type {any} */ (await ctx.services.get('core.fs'));
    if (!fs) return false;

    while (undoStack.length > 0) {
      const entry = undoStack.pop();
      if (!entry) break;

      const list = history.get(entry.path);
      if (!list) continue;
      const last = list.at(-1);
      if (!last) continue;

      if (last.kind === 'delete') {
        // Вернуть удалённый файл: содержимое было в предыдущем снимке.
        const previous = list.at(-2);
        if (!previous || previous.text === null) continue;
        try {
          await fs.writeFile(entry.path, previous.text);
          list.pop();
          ctx.ui.notify(`Восстановлен: ${entry.path.split(/[\\/]/).pop()}`, {
            level: 'success',
            timeoutMs: 2000,
          });
          return true;
        } catch {
          continue;
        }
      }

      if (last.kind === 'rename' && last.from) {
        try {
          await fs.rename(entry.path, last.from, false);
          list.pop();
          ctx.ui.notify('Переименование отменено', { level: 'info', timeoutMs: 1500 });
          return true;
        } catch {
          continue;
        }
      }

      if (last.kind === 'create') {
        try {
          await fs.remove(entry.path, true);
          list.pop();
          ctx.ui.notify(`Создание отменено: ${entry.path.split(/[\\/]/).pop()}`, {
            level: 'info',
            timeoutMs: 1500,
          });
          return true;
        } catch {
          continue;
        }
      }

      // Обычная правка — откатываем содержимое.
      if (await undoFile(entry.path)) return true;
    }

    return false;
  }

  // --- Команды -----------------------------------------------------------

  ctx.subscriptions.add(
    ctx.commands.register('history.undo', async () => {
      // Фокус в проводнике — отменяем файловую операцию, иначе — правку таба.
      if (explorerFocused) return undoFileOperation();

      const editor = await ctx.capabilities.find('editor.api');
      const api = /** @type {any} */ (editor?.api);
      const active = api?.getActive?.() ?? null;
      if (!active) return undoFileOperation();
      return undoFile(active);
    }, 'Отменить изменение файла'),
  );

  ctx.subscriptions.add(
    ctx.commands.register('history.stats', () => {
      const out = [];
      for (const [path, list] of history) {
        out.push({ path, steps: list.length, last: list.at(-1)?.at ?? 0 });
      }
      return { files: out.length, operations: undoStack.length, entries: out };
    }, 'История: состояние'),
  );

  ctx.subscriptions.add(
    ctx.commands.register('history.clear', async () => {
      history.clear();
      undoStack.length = 0;
      await ctx.storage.delete(STORAGE_KEY).catch(() => {});
      return true;
    }, 'История: очистить'),
  );

  ctx.subscriptions.add(
    ctx.commands.register('history.undoOperation', () => undoFileOperation(),
      'Отменить файловую операцию'),
  );

  // --- Лента событий: MMO-чат (кибер-панк) ---------------------------------
  //
  // Снимки файлов выше — это отмена правок. Здесь — видимая пользователю
  // лента: прогресс (ProgressService), логи (ctx.log / app:log), переходы LSP
  // и жизненный цикл плагинов. Кольцевой буфер ограничивает память, панель
  // живёт в регионе bottom и не трогает чужие слоты (регион растягивается).

  const MAX_ROWS = 2000;
  const rows = new RingBuffer(MAX_ROWS);
  let seq = 0;
  /** @type {'all' | string} */
  let typeFilter = 'all';
  /** @type {'all' | string} */
  let pluginFilter = 'all';
  let paused = false;
  let disposed = false;
  /**
   * Идти ли за хвостом ленты (как в MMO-чате).
   *
   * Флаг, а не формула по scrollTop: сразу после монтирования или смены
   * высоты лента ещё не прокручена (scrollTop=0), но пользователь внизу не
   * «отматывал вверх» — новые строки обязаны её прокручивать. Отматывание
   * вверх ловит scroll-слушатель: тогда флаг снимается, пока человек не
   * вернётся к концу. Пауза — отдельный флаг (кнопка), она не зависит от того,
   * где сейчас скролл.
   */
  let followTail = true;
  /** @type {HTMLElement | null} */
  let feed = null;
  /**
   * Фильтры — нативные `select`, а не чипы-кнопки.
   *
   * Чипы в узкой колонке проводника не помещались и обрезались краем панели;
   * «обрезано» здесь недопустимо в принципе. `select` всегда занимает ровно
   * свою ширину, список вариантов рисует сам браузер поверх панели, поэтому
   * ни один вариант не может быть обрезан окном плагина.
   * @type {HTMLSelectElement | null}
   */
  let typeSelect = null;
  /** @type {HTMLSelectElement | null} */
  let pluginSelect = null;
  /** @type {HTMLElement | null} */
  let pauseButton = null;
  /** @type {HTMLElement | null} */
  let countLabel = null;

  /**
   * Добавить строку в ленту. Падение подписчика изолировано: лента не имеет
   * права ронять шину прогресса, логгер или ядро.
   *
   * @param {{ type?: string; plugin?: string; text?: string; time?: string } | null} row
   */
  function appendRow(row) {
    try {
      if (!row || typeof row.text !== 'string' || !row.text.trim()) return;
      const entry = {
        seq: ++seq,
        type: rowClassFor(row.type).replace('history-row--', ''),
        plugin: String(row.plugin ?? 'core') || 'core',
        text: sanitizeText(row.text),
        time: typeof row.time === 'string' && row.time ? row.time : nowTime(),
        at: Date.now(),
      };
      rows.push(entry);
      renderNewRow(entry);
      refreshFilters();
      updateCount();
    } catch (error) {
      ctx.log.warn('history: не удалось добавить строку ленты', error);
    }
  }

  /** @param {number} at */
  function nowTime(at = Date.now()) {
    const d = new Date(at);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  }

  /** Строка проходит фильтры типа/плагина? */
  /** @param {any} entry */
  function passesFilters(entry) {
    return (
      (typeFilter === 'all' || entry.type === typeFilter) &&
      (pluginFilter === 'all' || entry.plugin === pluginFilter)
    );
  }

  /** @param {any} entry */
  function buildRowElement(entry) {
    const el = document.createElement('div');
    el.className = `history-row ${rowClassFor(entry.type)}`;
    el.dataset.type = entry.type;
    el.dataset.plugin = entry.plugin;
    el.dataset.seq = String(entry.seq);
    el.innerHTML =
      `<span class="history-row__time">${escapeHtml(entry.time)}</span>` +
      `<span class="history-row__plugin">[${escapeHtml(entry.plugin)}]</span>` +
      `<span class="history-row__text">${escapeHtml(entry.text)}</span>`;
    return el;
  }

  /** Прокрутить к хвосту, если пользователь не отматывал и нет паузы. */
  function scrollToTail() {
    if (!feed || paused || !followTail) return;
    feed.scrollTop = feed.scrollHeight;
  }

  /** @param {any} entry */
  function renderNewRow(entry) {
    if (!feed) return;
    if (!passesFilters(entry)) return;
    // Если пользователь отмотал вверх — новые строки накапливаются в DOM, но
    // скролл не дёргается (MMO-чат: читаешь историю — тебя не уносит вниз).
    const el = buildRowElement(entry);
    el.classList.add('history-row--fresh');
    feed.appendChild(el);
    // DOM-узлов не больше, чем строк в буфере: вытесненные удаляем.
    while (feed.childElementCount > MAX_ROWS) feed.firstElementChild?.remove();
    scrollToTail();
  }

  /** Полная перерисовка по текущим фильтрам. */
  function renderAll() {
    if (!feed || disposed) return;
    const visible = rows.toArray((entry) => passesFilters(entry));
    const fragment = document.createDocumentFragment();
    for (const entry of visible) fragment.appendChild(buildRowElement(entry));
    feed.replaceChildren(fragment);
    if (!paused) {
      followTail = true;
      feed.scrollTop = feed.scrollHeight;
    }
    updateCount();
  }

  function updateCount() {
    if (countLabel) countLabel.textContent = `${rows.size} / ${MAX_ROWS}`;
  }

  /** Пересобрать варианты фильтра источников (плагины появляются по мере событий). */
  function refreshFilters() {
    if (!pluginSelect) return;
    const plugins = [...new Set(rows.toArray().map((entry) => entry.plugin))].sort();
    if (pluginFilter !== 'all' && !plugins.includes(pluginFilter)) pluginFilter = 'all';
    /** @type {Array<[string, string]>} */
    const items = [['all', 'все источники']];
    for (const plugin of plugins) items.push([plugin, plugin]);
    rebuildOptions(pluginSelect, items);
    pluginSelect.value = pluginFilter;
  }

  /** Подсветить select типа цветом выбранного типа (как строку ленты). */
  function syncTypeState() {
    if (!typeSelect) return;
    if (typeFilter === 'all') delete typeSelect.dataset.state;
    else typeSelect.dataset.state = typeFilter;
  }

  /**
   * Пересобрать список `select`, сохранив текущее значение.
   * @param {HTMLSelectElement} select
   * @param {Array<[string, string]>} options
   */
  function rebuildOptions(select, options) {
    const keep = select.value;
    const fragment = document.createDocumentFragment();
    for (const [value, label] of options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      fragment.appendChild(option);
    }
    select.replaceChildren(fragment);
    if (options.some(([value]) => value === keep)) select.value = keep;
  }

  // Событие прогресса: только завершение (success) и провал (error).
  async function subscribeProgress() {
    try {
      const sub = await ctx.progress.onDidChange((event) => {
        try {
          appendRow(progressToRow(event));
        } catch (error) {
          ctx.log.warn('history: ошибка обработки прогресса', error);
        }
      });
      ctx.subscriptions.add(sub);
    } catch (error) {
      ctx.log.warn('history: прогресс недоступен', error);
    }
  }
  await subscribeProgress();

  // Логи ядра/плагинов: LogService передаёт записи с уровнем, источником и
  // временем. Подключаемся, если сервис есть; без него лента всё равно ловит
  // события шины (прогресс, LSP, плагины).
  try {
    const coreLog = /** @type {any} */ (await ctx.services.get('core.log'));
    if (coreLog && typeof coreLog.onDidLog === 'function') {
      ctx.subscriptions.add(
        coreLog.onDidLog((/** @type {any} */ record) => {
          try {
            // Свои служебные записи history (ошибки отрисовки и т.п.) в ленту не
            // пишем: иначе предупреждение о сбое отрисовки снова зовёт отрисовку.
            const source = String(record?.source ?? '');
            if (source === 'plugin:history' || source.startsWith('plugin:history/')) return;
            appendRow(logToRow(record));
          } catch (error) {
            ctx.log.warn('history: ошибка обработки лога', error);
          }
        }),
      );
    }
  } catch (error) {
    ctx.log.warn('history: core.log недоступен', error);
  }
  // `app:log` из Rust (предупреждения/ошибки бэкенда) — тоже строки ленты.
  ctx.subscriptions.add(
    ctx.events.on('app:log', (payload) => {
      const record = /** @type {any} */ (payload);
      appendRow(
        logToRow({
          level: record?.level,
          source: record?.target ?? record?.source ?? 'backend',
          message: record?.message,
          time: record?.time,
        }),
      );
    }),
  );
  ctx.subscriptions.add(
    ctx.events.on('lsp:transition', (payload) => {
      appendRow(lspTransitionToRow(payload));
    }),
  );
  for (const name of ['plugin:activated', 'plugin:failed', 'plugin:deactivated']) {
    ctx.subscriptions.add(
      ctx.events.on(name, (payload) => {
        appendRow(pluginEventToRow(name, payload));
      }),
    );
  }

  // --- Панель под проводником, на высоте нижней области ---------------------
  //
  // История — не часть терминала: она живёт в боковой колонке под деревом
  // проекта и занимает ровно высоту `bottom` (dock). Терминал при этом
  // остаётся единственным владельцем нижней области.

  const slot = await ctx.ui.slot('sidebar', { scroll: false, dock: 'bottom' });
  ctx.subscriptions.add(slot);
  slot.element.replaceChildren();

  const panel = document.createElement('section');
  panel.className = 'history-panel';
  panel.setAttribute('aria-label', 'История событий IDE');

  const head = document.createElement('div');
  head.className = 'history-head';
  const title = document.createElement('span');
  title.className = 'history-title';
  title.textContent = '▚ ИСТОРИЯ СЕССИИ';
  head.appendChild(title);
  // Счётчик в той же строке, что и заголовок: в узкой колонке проводника
  // каждая строка шапки на счету.
  countLabel = document.createElement('span');
  countLabel.className = 'history-count';
  head.appendChild(countLabel);
  // Кнопки — в строке заголовка справа; чипы идут под ними.
  const actions = document.createElement('div');
  actions.className = 'history-actions';
  head.appendChild(actions);
  // Фильтры — нативные `select`: их список рисует браузер поверх панели,
  // поэтому он не может быть обрезан узкой колонкой проводника.
  const filters = document.createElement('div');
  filters.className = 'history-filters';
  const typeLabel = document.createElement('label');
  typeLabel.className = 'history-filter';
  typeLabel.title = 'Фильтр сообщений по типу';
  const typeCaption = document.createElement('span');
  typeCaption.className = 'history-filter__caption';
  typeCaption.textContent = 'тип';
  typeSelect = document.createElement('select');
  typeSelect.className = 'history-select history-select--type';
  typeSelect.dataset.filter = 'type';
  typeSelect.setAttribute('aria-label', 'Фильтр сообщений по типу');
  for (const [value, label] of [
    ['all', 'все типы'],
    ['info', 'info'],
    ['success', 'success'],
    ['warn', 'warn'],
    ['error', 'error'],
    ['debug', 'debug'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    typeSelect.appendChild(option);
  }
  typeSelect.value = typeFilter;
  typeLabel.append(typeCaption, typeSelect);
  filters.appendChild(typeLabel);
  const pluginLabel = document.createElement('label');
  pluginLabel.className = 'history-filter';
  pluginLabel.title = 'Фильтр сообщений по источнику';
  const pluginCaption = document.createElement('span');
  pluginCaption.className = 'history-filter__caption';
  pluginCaption.textContent = 'источник';
  pluginSelect = document.createElement('select');
  pluginSelect.className = 'history-select history-select--plugin';
  pluginSelect.dataset.filter = 'plugin';
  pluginSelect.setAttribute('aria-label', 'Фильтр сообщений по источнику');
  pluginLabel.append(pluginCaption, pluginSelect);
  filters.appendChild(pluginLabel);
  refreshFilters();
  head.appendChild(filters);
  const pauseEl = document.createElement('button');
  pauseEl.type = 'button';
  pauseEl.className = 'history-btn history-btn--pause';
  pauseEl.dataset.action = 'pause';
  pauseEl.textContent = '⏸';
  pauseEl.setAttribute('aria-label', 'Пауза');
  pauseEl.title = 'Остановить автоскролл к новым строкам';
  pauseButton = pauseEl;
  actions.appendChild(pauseEl);
  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'history-btn history-btn--clear';
  clearButton.dataset.action = 'clear';
  clearButton.textContent = '⌫';
  clearButton.setAttribute('aria-label', 'Очистить ленту');
  clearButton.title = 'Очистить ленту';
  actions.appendChild(clearButton);
  const sessionButton = document.createElement('button');
  sessionButton.type = 'button';
  sessionButton.className = 'history-btn history-btn--session';
  sessionButton.dataset.action = 'session';
  sessionButton.textContent = '📄';
  sessionButton.setAttribute('aria-label', 'История сессии');
  sessionButton.title = 'Показать последние строки лог-файла сессии (core.fs, по запросу)';
  actions.appendChild(sessionButton);
  panel.appendChild(head);

  feed = document.createElement('div');
  feed.className = 'history-feed';
  feed.setAttribute('role', 'log');
  feed.setAttribute('aria-live', 'polite');
  panel.appendChild(feed);
  slot.element.appendChild(panel);
  // Пользователь отмотал вверх → не уносим его к хвосту; вернулся к концу
  // (или нажал «продолжить») → снова идём за новыми строками.
  feed.addEventListener('scroll', () => {
    if (paused) return;
    followTail = feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 24;
  });
  renderAll();

  typeSelect.addEventListener('change', () => {
    typeFilter = typeSelect.value || 'all';
    syncTypeState();
    renderAll();
  });
  pluginSelect.addEventListener('change', () => {
    pluginFilter = pluginSelect.value || 'all';
    renderAll();
    refreshFilters();
  });
  pauseButton.addEventListener('click', () => {
    paused = !paused;
    if (!paused) followTail = true;
    pauseButton.classList.toggle('history-btn--paused', paused);
    pauseButton.textContent = paused ? '▶' : '⏸';
    pauseButton.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
    pauseButton.setAttribute('aria-pressed', paused ? 'true' : 'false');
    if (!paused && feed) feed.scrollTop = feed.scrollHeight;
  });
  clearButton.addEventListener('click', () => {
    rows.clear();
    renderAll();
    refreshFilters();
  });

  /** Показать хвост лог-файла сессии: файл читается ТОЛЬКО по запросу. */
  sessionButton.addEventListener('click', async () => {
    try {
      const fs = /** @type {any} */ (await ctx.services.get('core.fs'));
      if (!fs?.readText) throw new Error('core.fs недоступен');
      const dirs = await ctx.env.dirs();
      const logDir = dirs?.log ?? ctx.env.app?.logDir;
      if (!logDir) throw new Error('каталог логов неизвестен');
      const path = `${String(logDir).replace(/[\\/]+$/, '')}\\last-work-table.log`;
      const file = await fs.readText(path);
      const lines = String(file?.content ?? '').split('\n').slice(-300);
      if (typeFilter !== 'all') {
        typeFilter = 'all';
        typeSelect.value = 'all';
        syncTypeState();
      }
      if (pluginFilter !== 'all') {
        pluginFilter = 'all';
      }
      for (const line of lines) {
        const row = logLineToRow(line);
        if (!row) continue;
        const entry = {
          seq: ++seq,
          type: row.type,
          plugin: row.plugin,
          text: row.text,
          time: row.time ?? '--:--:--',
          at: Date.now(),
        };
        rows.push(entry);
      }
      renderAll();
      refreshFilters();
    } catch (error) {
      ctx.log.warn('history: не удалось показать историю сессии', error);
      ctx.ui.notify(`История сессии недоступна: ${String(error)}`, { level: 'warn' });
    }
  });

  // Команды панели: те же действия доступны из палитры.
  ctx.subscriptions.add(
    ctx.commands.register('lifecycle.rows', () => rows.toArray(), 'История событий: строки ленты'),
  );
  ctx.subscriptions.add(
    ctx.commands.register('lifecycle.stats', () => {
      const all = rows.toArray();
      /** @type {Record<string, number>} */
      const byType = {};
      for (const entry of all) byType[entry.type] = (byType[entry.type] ?? 0) + 1;
      return { rows: all.length, capacity: MAX_ROWS, byType, paused, typeFilter, pluginFilter };
    }, 'История событий: состояние ленты'),
  );
  ctx.subscriptions.add(
    ctx.commands.register('lifecycle.pause', (/** @type {unknown} */ value) => {
      paused = value === undefined ? !paused : Boolean(value);
      if (!paused) followTail = true;
      if (pauseButton) {
        pauseButton.classList.toggle('history-btn--paused', paused);
        pauseButton.textContent = paused ? '▶' : '⏸';
        pauseButton.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
        pauseButton.setAttribute('aria-pressed', paused ? 'true' : 'false');
      }
      if (!paused && feed) feed.scrollTop = feed.scrollHeight;
      return paused;
    }, 'История событий: пауза автоскролла'),
  );
  ctx.subscriptions.add(
    ctx.commands.register('lifecycle.clear', () => {
      rows.clear();
      renderAll();
      refreshFilters();
      return true;
    }, 'История событий: очистить ленту'),
  );
  ctx.subscriptions.add(
    ctx.commands.register('lifecycle.info', () => ({
      buffer: rows.size,
      maxRows: MAX_ROWS,
      progress: typeof ctx.progress.list === 'function',
    }), 'История событий: о ленте'),
  );

  ctx.subscriptions.add({ dispose: () => {
    disposed = true;
    undoBinding?.dispose();
    undoBinding = null;
    if (saveTimer) clearTimeout(saveTimer);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  } });
}
