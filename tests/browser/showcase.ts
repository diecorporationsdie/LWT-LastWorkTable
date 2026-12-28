/**
 * Витрина для README: настоящие плагины `explorer`, `editor`, `terminal`,
 * `statusbar` и `history` в настоящем DOM, в раскладке IDE. Это НЕ мокап:
 * берутся те же
 * `resources/plugins/*` через `GraphModuleLoader`, те же CSS.
 *
 * Страница не входит в обязательные проверки (`npm run test:browser`), но
 * собирается тем же Vite-конфигом. Скриншот с неё снимается Playwright-ом:
 *
 *   node tests/browser/showcase-shot.mjs
 *
 * Результат — `readme/assets/statusbar.png` и `readme/assets/history.png`.
 * В странице нет ничего, что могло бы «подрисовать» интерфейс: разметка
 * всех регионов — из плагинов, сетка — из `src/styles/layout.css`.
 */

import { GraphModuleLoader } from '../../src/core/plugin/module-loader';
import type { PluginManifest } from '../../src/core/plugin/source';
import { ProgressService } from '../../src/core/services/progress';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import '../../src/styles/base.css';
import '../../src/styles/layout.css';
import '../../src/styles/scrollbar.css';

interface Slot {
  readonly element: HTMLElement;
  dispose(): void;
  dataset: DOMStringMap;
}

interface Loaded {
  readonly id: string;
  readonly slots: Slot[];
  readonly progress: ProgressService;
  readonly events: { on(type: string, fn: (payload: unknown) => void): { dispose(): void } };
  readonly commands: Map<string, (args?: unknown) => unknown>;
  notify(message: string, level?: string): void;
}

interface Deps {
  readonly events: Loaded['events'];
  readonly progress: ProgressService;
  readonly capabilities: {
    provide(id: string, api: unknown): Promise<{ code: number }>;
    find(id: string): Promise<{ api: any } | null>;
    handle(pluginId: string, id: string): Promise<{ api: any } | null>;
    all(id: string): Promise<Array<{ api: any }>>;
    list(): Promise<unknown[]>;
    waitFor(id: string): Promise<{ api: any } | null>;
    onChange(listener: (change: unknown) => void): { dispose(): void };
    inject(): Promise<{ code: number }>;
  };
  readonly services: Record<string, unknown>;
  readonly regions: Record<string, HTMLElement>;
  readonly log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void; debug(...a: unknown[]): void };
}

/** Простая шина событий: обработчики плагинов не должны ронять витрину. */
function makeEvents() {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    on(type: string, fn: (payload: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
      return { dispose: () => set.delete(fn) };
    },
    once(type: string, fn: (payload: unknown) => void) {
      const sub = this.on(type, (payload) => {
        sub.dispose();
        fn(payload);
      });
      return sub;
    },
    emit(type: string, payload: unknown) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        try {
          fn(payload);
        } catch {
          // Витрина не должна падать от одного подписчика.
        }
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
    list: () => [...listeners.keys()],
  };
}

const log = {
  info: (...args: unknown[]) => console.debug('[showcase:info]', ...args),
  warn: (...args: unknown[]) => console.debug('[showcase:warn]', ...args),
  error: (...args: unknown[]) => console.debug('[showcase:error]', ...args),
  debug: () => {},
};

async function main(): Promise<void> {
  const app = document.getElementById('app') as HTMLElement;

  // Та же сетка, что создаёт LayoutManager: регионы с теми же классами.
  const shell = document.createElement('div');
  shell.className = 'ide-shell';
  const css = document.documentElement.style;
  css.setProperty('--ide-sidebar-width', '230px');
  css.setProperty('--ide-bottom-height', '268px');
  css.setProperty('--ide-statusbar-height', '30px');
  const regions: Record<string, HTMLElement> = {};
  for (const [region, className] of [
    ['sidebar', 'ide-sidebar'],
    ['main', 'ide-main'],
    ['bottom', 'ide-bottom'],
    ['statusbar', 'ide-statusbar'],
    ['overlay', 'ide-overlay'],
  ] as const) {
    const el = document.createElement('div');
    el.className = `ide-region ${className}`;
    el.dataset.region = region;
    regions[region] = el;
    shell.appendChild(el);
  }
  app.appendChild(shell);

  const events = makeEvents();
  const progress = new ProgressService();

  // Capability-реестр: editor публикует editor.api, syntax — syntax.api.
  const caps = new Map<string, unknown>();
  const capabilities: Deps['capabilities'] = {
    async provide(id, api) {
      caps.set(id, api);
      return { code: 200 };
    },
    async find(id) {
      return caps.has(id) ? { api: caps.get(id) } : null;
    },
    async handle(_pluginId, id) {
      return caps.has(id) ? { api: caps.get(id) } : null;
    },
    async all(id) {
      return caps.has(id) ? [{ api: caps.get(id) }] : [];
    },
    list: async () => [...caps.keys()].map((id) => ({ id })),
    async waitFor(id) {
      return caps.has(id) ? { api: caps.get(id) } : null;
    },
    onChange: () => ({ dispose() {} }),
    inject: async () => ({ code: 200 }),
  };

  // Настоящее содержимое редактора: короткий Rust-файл.
  const fileText = [
    '// LAST WORK TABLE — живой DOM плагинов',
    'use std::fs;',
    '',
    'fn main() -> Result<(), Box<dyn std::error::Error>> {',
    '    let path = "README.md";',
    '    let text = fs::read_to_string(path)?;',
    '    println!("{} строк", text.lines().count());',
    '    Ok(())',
    '}',
  ].join('\n');
  const files = new Map<string, string>([['C:\\proj\\src\\main.rs', fileText]]);
  const fs = {
    async readText(path: string) {
      if (!files.has(path)) throw new Error(`NOT_FOUND: ${path}`);
      const content = files.get(path) ?? '';
      return { content, size: content.length, mtime: 1, encoding: 'utf-8', eol: '\n' };
    },
    async writeText(path: string, content: string) {
      files.set(path, content);
      return { isFile: true, isDir: false, size: content.length, mtime: 1 };
    },
    async stat(path: string) {
      if (path === 'C:\\proj' || path === 'C:\\proj\\src') {
        return { isFile: false, isDir: true, size: 0, mtime: 1 };
      }
      return files.has(path) ? { isFile: true, isDir: false, size: 1, mtime: 1 } : null;
    },
    async readDir(path: string) {
      const map: Record<string, Array<{ name: string; path: string; isDir: boolean }>> = {
        'C:\\proj': [
          { name: 'src', path: 'C:\\proj\\src', isDir: true },
          { name: 'Cargo.toml', path: 'C:\\proj\\Cargo.toml', isDir: false },
          { name: 'README.md', path: 'C:\\proj\\README.md', isDir: false },
        ],
        'C:\\proj\\src': [
          { name: 'main.rs', path: 'C:\\proj\\src\\main.rs', isDir: false },
          { name: 'lib.rs', path: 'C:\\proj\\src\\lib.rs', isDir: false },
        ],
      };
      return map[path] ?? [];
    },
    async exists() {
      return false;
    },
    async mkdir() {},
    async remove() {},
    async rename() {},
    async homeDir() {
      return 'C:\\proj';
    },
    async reveal() {},
    async open() {},
  };

  const loader = new GraphModuleLoader();
  const loaded: Loaded[] = [];

  async function loadPlugin(id: string, services: Record<string, unknown> = {}): Promise<Loaded> {
    const base = `/${id}`;
    const manifest = (await fetch(`${base}/plugin.json`).then((r) => r.json())) as PluginManifest;
    const entryName = manifest.entry ?? 'index.js';
    const entryCode = await fetch(`${base}/${entryName}`).then((r) => r.text());
    const styleName = (manifest as { style?: string }).style ?? 'style.css';
    const styleCode = await fetch(`${base}/${styleName}`)
      .then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? r.text() : ''))
      .catch(() => '');
    if (styleCode) {
      const style = document.createElement('style');
      style.dataset.pluginId = id;
      style.textContent = styleCode;
      document.head.appendChild(style);
    }

    const module = await loader.load({
      manifest,
      entryCode,
      entryPath: entryName,
      async readFile(path: string) {
        const clean = path.replace(/^\/+/, '');
        const response = await fetch(`${base}/${clean}`);
        if (!response.ok || (response.headers.get('content-type') ?? '').includes('text/html')) {
          throw new Error(`нет файла ${path}`);
        }
        return response.text();
      },
    });

    const slots: Slot[] = [];
    const commands = new Map<string, (args?: unknown) => unknown>();
    const notifications: string[] = [];
    const ctx = {
      manifest,
      commands: {
        register(name: string, handler: (args?: unknown) => unknown) {
          commands.set(name, handler);
          return { dispose: () => commands.delete(name) };
        },
        async execute(name: string, args?: unknown) {
          return commands.get(name)?.(args);
        },
        has: (name: string) => commands.has(name),
        list: () => [...commands.keys()].map((name) => ({ id: name })),
      },
      events,
      ui: {
        async slot(
          region: string,
          options?: { grow?: boolean; scroll?: boolean; dock?: string },
        ) {
          const element = document.createElement('div');
          element.className = 'ide-slot';
          element.dataset.region = region;
          element.dataset.pluginId = id;
          element.dataset.grow = options?.grow ? 'true' : 'false';
          element.dataset.position = 'relative';
          element.dataset.tier = 'normal';
          if (options?.dock) element.dataset.dock = options.dock;
          if (!options?.scroll) element.style.overflow = 'hidden';
          regions[region]?.appendChild(element);
          const handle: Slot = { element, dispose: () => element.remove(), dataset: element.dataset };
          slots.push(handle);
          return handle;
        },
        notify(message: string) {
          notifications.push(message);
          return { dispose() {} };
        },
        async confirm() {
          return true;
        },
        async prompt() {
          return null;
        },
        get theme() {
          return {
            dark: true,
            token: (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
            setToken: (name: string, value: string) => document.documentElement.style.setProperty(name, value),
          };
        },
      },
      services: { get: async (name: string) => services[name] },
      storage: {
        async get(_key: string, fallback?: unknown) {
          return fallback;
        },
        async set() {},
        async delete() {},
      },
      progress: {
        begin: (label: string) => Promise.resolve(progress.begin(`plugin:${id}`, label)),
        list: () => Promise.resolve(progress.list()),
        onDidChange: (listener: (event: unknown) => void) => Promise.resolve(progress.onDidChange(listener as never)),
        dismiss: (n: number) => progress.dismiss(n),
      },
      subscriptions: { add: (d: { dispose(): void }) => d, size: 0 },
      capabilities,
      io: {
        publish: async () => ({ code: 200 }),
        onInput: async () => ({ dispose() {} }),
        subscribe: async () => ({ dispose() {} }),
        inject: async () => ({ code: 200 }),
      },
      keybindings: {
        register: () => ({ dispose() {} }),
        isTaken: () => false,
        list: () => [],
      },
      log,
      env: {
        pluginId: id,
        app: { version: '0.9.2', platform: 'windows', debug: true, logDir: null },
        platform: { sep: '\\', isWindows: true, isMac: false, isLinux: false },
        dirs: async () => ({ log: 'C:\\logs' }),
      },
      logLevel: 'debug',
    };
    await (module as { activate?: (c: unknown) => Promise<void> }).activate?.(ctx);
    const entry = { id, slots, progress, events, commands, notify: (m: string) => notifications.push(m) };
    loaded.push(entry);
    return entry;
  }

  // Порядок как в IDE: syntax → syntax-rust → editor; затем chrome-плагины.
  const writer = {
    onDidLog: () => ({ dispose() {} }),
  };
  const explorer = await loadPlugin('explorer', {
    'core.fs': fs,
    'fs.tools': {
      watch: async () => ({ dispose() {} }),
    },
    'core.log': writer,
  });
  await explorer.commands.get('explorer.openProject')?.({ path: 'C:\\proj' });
  await loadPlugin('syntax', { 'core.log': writer });
  await loadPlugin('syntax-rust', {});
  const editor = await loadPlugin('editor', { 'core.fs': fs });
  await loadPlugin('history', { 'core.fs': fs, 'core.log': writer });
  const statusbar = await loadPlugin('statusbar');

  // Терминал — настоящий xterm.js, а PTY подменён: витрине нужен не шелл,
  // а правдоподобный вывод в нижней области. Плагин терминала при этом
  // настоящий: он сам создаёт вкладку, хост и применяет тему из CSS-токенов.
  const pty = {
    async spawn() {
      /** @type {Array<(chunk: string) => void>} */
      const data = [];
      const lines = [
        '\x1b[38;2;24;231;255mPS C:\\proj>\x1b[0m cargo test --workspace',
        '\x1b[38;2;107;134;163m   Compiling aroma-core v0.9.3\x1b[0m',
        '\x1b[38;2;107;134;163m   Compiling aroma-plugins v0.9.3\x1b[0m',
        '\x1b[38;2;84;255;176m    Finished\x1b[0m test profile [unoptimized + debuginfo] target(s) in 4.21s',
        '\x1b[38;2;24;231;255m     Running\x1b[0m unittests src\\lib.rs',
        '',
        'running 89 tests',
        'test core::disposable::disposes_once ... \x1b[38;2;84;255;176mok\x1b[0m',
        'test core::plugin::loads_manifest ... \x1b[38;2;84;255;176mok\x1b[0m',
        'test core::services::progress_orders ... \x1b[38;2;84;255;176mok\x1b[0m',
        'test core::layout::docked_slot ... \x1b[38;2;84;255;176mok\x1b[0m',
        '',
        '\x1b[38;2;84;255;176mtest result: ok.\x1b[0m 89 passed; 0 failed; 0 ignored',
        '',
        '\x1b[38;2;24;231;255mPS C:\\proj>\x1b[0m ',
      ];
      const proc = {
        id: 'pty-showcase',
        pid: 4242,
        write: async () => {},
        resize: async () => {},
        kill: async () => {},
        /** @param {(chunk: string) => void} listener */
        onData(listener: (chunk: string) => void) {
          data.push(listener);
          setTimeout(() => {
            for (const fn of data) fn(lines.join('\r\n'));
          }, 30);
          return { dispose() {} };
        },
        onExit: () => ({ dispose() {} }),
        onError: () => ({ dispose() {} }),
        replay: async () => '',
        dispose() {},
      };
      return proc;
    },
    async list() {
      return [];
    },
  };
  await loadPlugin('terminal', {
    pty,
    'vendor.xterm': { Terminal, FitAddon },
  });

  events.emit('explorer:fileOpen', { path: 'C:\\proj\\src\\main.rs', name: 'main.rs' });
  await new Promise((resolve) => setTimeout(resolve, 400));

  // Живые операции в statusbar: одна в прогрессе, одна упавшая.
  const running = progress.begin('plugin:explorer', 'Обновление дерева');
  running.update(0.42);
  const failed = progress.begin('plugin:lsp', 'Запуск LSP: rust');
  failed.fail('не найдена программа "rust-analyzer"');

  // Лента history: события тех же типов, что в реальной работе IDE.
  const now = () => new Date().toTimeString().slice(0, 8);
  events.emit('app:log', { level: 'info', target: 'plugin:editor', message: 'файл открыт: src/main.rs', time: now() });
  events.emit('lsp:transition', { languageId: 'rust', status: 'ready', pid: 12408, message: 'LSP rust: starting → ready (pid 12408)' });
  events.emit('plugin:activated', { id: 'history', version: '1.1.0' });
  events.emit('app:log', { level: 'warn', target: 'plugin:explorer', message: 'каталог node_modules пропущен: нет прав на чтение', time: now() });
  events.emit('app:log', { level: 'error', target: 'plugin:lsp', message: 'LSP rust: сервер завершился с кодом 101', time: now() });
  events.emit('app:log', { level: 'debug', target: 'plugin:editor', message: 'мини-карта обновлена за 8.2 мс', time: now() });
  events.emit('lsp:transition', { languageId: 'rust', status: 'ready', pid: 12408, message: 'LSP rust: ready → ready (pid 12408)' });

  // Показываем страницу полностью: витрина — это скриншот, а не отчёт.
  document.documentElement.style.overflow = 'hidden';
  document.body.style.overflow = 'hidden';
  await new Promise((resolve) => setTimeout(resolve, 150));

  // Сигнал скриншотер-скрипту: всё отрисовано.
  void editor;
  void statusbar;
  void loaded;
  (window as unknown as { __showcaseReady?: boolean }).__showcaseReady = true;
}

main().catch((error) => {
  const pre = document.createElement('pre');
  pre.style.cssText = 'color:#ff6ee0;padding:24px;font:12px Consolas,monospace;white-space:pre-wrap;';
  pre.textContent = `Витрина не собралась: ${String(error?.stack ?? error)}`;
  document.body.appendChild(pre);
  (window as unknown as { __showcaseError?: string }).__showcaseError = String(error);
});
