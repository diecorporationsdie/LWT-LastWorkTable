/**
 * Видимость скрытых операций (задача 3).
 *
 * Проверяем единый канал обратной связи для трёх операций, которые раньше
 * происходили «в тишине»:
 *
 * - explorer.refresh («Обновить дерево»);
 * - lsp.status / lsp.state («состояние языковых серверов»);
 * - lsp.restart («перезапустить языковой сервер»).
 *
 * Каждая обязана:
 *   (а) появиться в ProgressService (его рисует плагин statusbar);
 *   (б) оставить строку в логе плагина (`ctx.log` → LogService → history);
 *   (в) при ошибке — failed-запись прогресса + тост `ctx.ui.notify`.
 *
 * Плагины тестируются на настоящем `ProgressService` ядра (через harness) и
 * настоящих плагинах `statusbar`/`lsp`/`explorer`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { bundledPluginsDir, FakeCapabilities, loadPlugins } from './harness.mjs';

const plugins = bundledPluginsDir();

/** Файловая система в памяти: достаточно для explorer. */
function fakeFs(files = {}) {
  const store = new Map(Object.entries(files));
  const calls = { readDir: [], readText: [] };
  return {
    store,
    calls,
    async readDir(path) {
      calls.readDir.push(path);
      const prefix = `${path}\\`;
      const seen = new Set();
      const out = [];
      for (const file of store.keys()) {
        if (!file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        const [head] = rest.split(/[\\/]/);
        if (seen.has(head)) continue;
        seen.add(head);
        const isDir = rest.includes('\\') || rest.includes('/');
        out.push({ name: head, path: `${prefix}${head}`, isDir, isFile: !isDir, isHidden: head.startsWith('.') });
      }
      return out;
    },
    async stat(path) {
      if (store.has(path)) return { isFile: true, isDir: false, size: 1, mtime: 1 };
      if ([...store.keys()].some((f) => f.startsWith(`${path}\\`))) {
        return { isFile: false, isDir: true, size: 0, mtime: 1 };
      }
      return null;
    },
    async exists(path) {
      return store.has(path);
    },
    async readText(path) {
      calls.readText.push(path);
      if (!store.has(path)) throw new Error(`NOT_FOUND: ${path}`);
      return { content: store.get(path), size: store.get(path).length, mtime: 1, encoding: 'utf-8', eol: '\n' };
    },
    async writeFile(path, content) {
      store.set(path, content);
      return { isFile: true, isDir: false, size: content.length, mtime: 1 };
    },
    async mkdir() {},
    async remove() {},
    async rename() {},
    async homeDir() {
      return 'C:\\Users\\test';
    },
    async reveal() {},
    async open() {},
  };
}

/** Поддельный `proc` для LSP: управляемый сервер, отвечающий на initialize. */
function fakeProc() {
  const texts = [];
  return {
    texts,
    async which() {
      return '/usr/bin/rust-analyzer';
    },
    async spawn() {
      const dataListeners = [];
      return {
        id: 'fake-lsp',
        pid: 4242,
        async write(data) {
          const text = typeof data === 'string' ? data : String(data);
          texts.push(text);
          // Разбираем все LSP-фреймы: initialize → capabilities,
          // completion → пустой список. Иначе запрос ждал бы таймаута.
          for (const match of text.matchAll(/Content-Length: \d+\r\n\r\n(\{.*?\})(?=Content-Length:|$)/gs)) {
            let message;
            try {
              message = JSON.parse(match[1]);
            } catch {
              continue;
            }
            if (message.id === undefined || message.method === undefined) continue;
            let result;
            if (message.method === 'initialize') result = { capabilities: {} };
            else if (message.method === 'textDocument/completion') result = { items: [] };
            else if (message.method === 'shutdown') result = null;
            else continue;
            const reply = JSON.stringify({ jsonrpc: '2.0', id: message.id, result });
            const payload = `Content-Length: ${Buffer.byteLength(reply, 'utf8')}\r\n\r\n${reply}`;
            queueMicrotask(() => {
              for (const listener of dataListeners) listener(payload);
            });
          }
        },
        async kill() {},
        onData(listener) {
          dataListeners.push(listener);
          return { dispose() {} };
        },
        onExit() {
          return { dispose() {} };
        },
        onError() {
          return { dispose() {} };
        },
        async replay() {
          return '';
        },
        dispose() {},
      };
    },
    async list() {
      return [];
    },
  };
}

/** Минимальный `editor.api` для активации LSP. */
function fakeEditor() {
  return {
    version: '1.1.0',
    async open() {},
    async close() {},
    async save() {
      return true;
    },
    async saveAll() {
      return 0;
    },
    async reload() {
      return true;
    },
    getActive: () => null,
    listTabs: () => [],
    revealLine() {},
    setLanguage: () => false,
    setDiagnostics() {},
    getDiagnostics: () => [],
    setCompletionProvider() {},
  };
}

/** Строки лога плагина, где встречается подстрока. */
function logLines(plugin, pattern) {
  return plugin.log.entries.filter((entry) => pattern.test(entry.message));
}

test('видимость: «Обновить дерево» показывает прогресс, строку лога и тост при ошибке', async () => {
  const fs = fakeFs({ 'C:\\proj\\a.ts': 'x' });
  const tools = { watch: async () => ({ dispose() {} }) };
  const bundle = await loadPlugins([join(plugins, 'explorer'), join(plugins, 'statusbar')], {
    services: { 'core.fs': fs, 'fs.tools': tools },
  });
  try {
    const explorer = bundle.byId('explorer');
    const statusbar = bundle.byId('statusbar');
    const progress = bundle.progress;

    await explorer.commands.call('explorer.openProject', { path: 'C:\\proj' });
    await new Promise((resolve) => setTimeout(resolve, 30));

    // Долгое чтение каталога: операция обязана быть видна, пока идёт.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const original = fs.readDir;
    fs.readDir = async (path) => {
      await gate;
      return original.call(fs, path);
    };
    const refreshing = explorer.commands.call('explorer.refresh');
    await new Promise((resolve) => setTimeout(resolve, 30));
    const active = progress.list().filter((entry) => entry.state === 'running');
    assert.ok(
      active.some((entry) => /Обновление дерева/.test(entry.label) && entry.owner === 'plugin:explorer'),
      `активная операция не видна: ${JSON.stringify(active)}`,
    );
    // statusbar — настоящий плагин — отрисовал операцию из прогресса.
    const statusSlot = statusbar.ui.slots[0]?.element;
    assert.ok(statusSlot?.querySelector?.('.statusbar-op'), 'statusbar обязан отрисовать операцию из прогресса');
    release();
    await refreshing;
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(progress.list().filter((e) => e.state === 'running').length, 0, 'после обновления операция закрыта');
    assert.ok(logLines(explorer, /Обновление дерева.*завершено/).length >= 1, 'завершение обновления — строка лога');

    // Ошибка: readDir бросает → progress failed + error-строка лога + тост.
    fs.readDir = async () => {
      throw new Error('нет доступа к каталогу');
    };
    const notificationsBefore = explorer.ui.notifications.length;
    const ok = await explorer.commands.call('explorer.refresh');
    assert.equal(ok, false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.ok(
      progress.list().some((entry) => entry.state === 'failed' && /Обновление дерева/.test(entry.label)),
      'ошибка обновления должна оставить failed-запись прогресса',
    );
    assert.ok(
      explorer.ui.notifications.length > notificationsBefore,
      'ошибка обязана показать тост',
    );
    assert.ok(logLines(explorer, /Не удалось обновить дерево/).length >= 1, 'ошибка обязана попасть в лог');
  } finally {
    await bundle.deactivate();
  }
});

test('видимость: lsp.status отдаёт доступность, PID и статус; lsp.restart виден в progress и логе', async () => {
  const proc = fakeProc();
  const capabilities = new FakeCapabilities();
  capabilities.provide('editor', 'editor.api', fakeEditor());
  const fs = fakeFs({ 'C:\\proj\\Cargo.toml': '[package]' });

  const bundle = await loadPlugins([join(plugins, 'syntax'), join(plugins, 'lsp'), join(plugins, 'statusbar')], {
    services: { proc, 'core.fs': fs, 'fs.tools': { watch: async () => ({ dispose() {} }) } },
    capabilities,
  });
  try {
    const lsp = bundle.byId('lsp');
    const progress = bundle.progress;

    // До запуска: программа найдена, статус stopped, PID null.
    const before = await lsp.commands.call('lsp.status');
    assert.equal(before.rust.installed, true);
    assert.equal(before.rust.command, 'rust-analyzer');
    assert.equal(before.rust.status, 'stopped');
    assert.equal(before.rust.pid, null);

    // Запуск сервера: starting → ready, PID процесса.
    const api = await bundle.capabilities.find('lsp.api');
    await api.api.completion('rust', 'C:\\proj\\src\\main.rs', 'fn main() {}', 1, 1);
    const state = await lsp.commands.call('lsp.status');
    assert.equal(state.rust.status, 'ready', JSON.stringify(state.rust));
    assert.equal(state.rust.pid, 4242);

    // Переходы состояния пишутся в лог и события: starting и ready.
    assert.ok(logLines(lsp, /LSP rust: .*starting/).length >= 1, 'переход starting — строка лога');
    assert.ok(logLines(lsp, /LSP rust: .*ready/).length >= 1, 'переход ready — строка лога');
    const transitions = lsp.events.log.filter((e) => e.event === 'lsp:transition').map((e) => e.payload);
    assert.ok(transitions.some((t) => t.status === 'starting'), 'событие перехода starting');
    assert.ok(transitions.some((t) => t.status === 'ready'), 'событие перехода ready');

    // lsp.state возвращает статус/PID и тоже оставляет строку в логе.
    const snapshot = await lsp.commands.call('lsp.state');
    assert.equal(snapshot.rust.status, 'ready');
    assert.equal(snapshot.rust.pid, 4242);
    assert.ok(logLines(lsp, /lsp\.state: rust=ready/).length >= 1, 'команда состояния оставляет строку');

    // Перезапуск: progress-запись + строка остановки.
    const restarted = await lsp.commands.call('lsp.restart', { languageId: 'rust' });
    assert.equal(restarted, true);
    assert.equal(progress.list().filter((e) => e.state === 'running').length, 0, 'операция перезапуска закрыта');
    assert.ok(logLines(lsp, /LSP rust: ready → stopped/).length >= 1, 'переход в stopped виден в логе');

    const after = await lsp.commands.call('lsp.status');
    assert.equal(after.rust.status, 'stopped');
    assert.equal(after.rust.pid, null);

    // Ошибка запуска (программа пропала) → failed-запись прогресса + лог + тост.
    const originalWhich = proc.which;
    proc.which = async () => null;
    try {
      await api.api.completion('rust', 'C:\\proj\\src\\main.rs', 'fn main() {}', 1, 1);
      assert.ok(
        progress.list().some((e) => e.state === 'failed' && /Запуск LSP: rust/.test(e.label)),
        'ошибка запуска LSP оставляет failed-операцию',
      );
      assert.ok(logLines(lsp, /LSP rust: .*не найдена программа/).length >= 1, 'ошибка запуска в логе');
      assert.ok(
        lsp.ui.notifications.some((n) => /не найдена программа/.test(n.message ?? '')),
        'ошибка запуска LSP обязана показать тост',
      );
    } finally {
      proc.which = originalWhich;
    }
  } finally {
    await bundle.deactivate();
  }
});
