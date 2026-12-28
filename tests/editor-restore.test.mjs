/**
 * Регрессия: подсветка пропадала у файла, открытого после перезапуска IDE.
 *
 * Сценарий пользователя: открыть файл с кодом → закрыть IDE → открыть снова.
 * Редактор активируется раньше `syntax` и восстанавливает вкладку из
 * `plugin.editor.json`, создавая вид без `syntaxDoc` (`null`). Когда
 * `syntax.api` появляется, плагин `syntax` переоткрывает документы движка,
 * но вид, уже смонтированный с `syntaxDoc = null`, об этом не узнавал и
 * оставался простым текстом до повторного открытия вкладки. Раньше это не
 * ловилось тестами: активация не падала, документы движка были правильные.
 *
 * Запуск: `node --test tests/editor-restore.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { bundledPluginsDir, FakeStorage, loadPlugins } from './harness.mjs';

const plugins = bundledPluginsDir();
const file = 'C:\\proj\\main.rs';
const source = 'fn main() {\n    let x = 1;\n}\n';

/** Минимальный `core.fs` с одним Rust-файлом. */
function fakeFs() {
  return {
    async readText(path) {
      if (path !== file) throw new Error(`NOT_FOUND: ${path}`);
      return { content: source, size: source.length, mtime: 1, encoding: 'utf-8', eol: '\n' };
    },
    async writeFile() {
      return { isFile: true, isDir: false, size: source.length, mtime: 1 };
    },
    async exists(path) {
      return path === file;
    },
    async stat() {
      return { isFile: true, isDir: false, size: source.length, mtime: 1 };
    },
    async readDir() {
      return [];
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
}

/** Разметка подсветки, которую вид отрисовал в DOM. */
function highlightHtml(editor) {
  const slot = editor.ui.slots[0]?.element;
  return slot?.querySelector('.aroma-highlight-sizer')?.innerHTML ?? '';
}

test('editor: восстановленная вкладка получает подсветку, когда syntax появляется позже', async () => {
  const storage = new FakeStorage();
  // Как после перезапуска IDE: файл был открыт в прошлой сессии.
  await storage.set('openTabs', [file]);
  await storage.set('activeTab', file);

  const services = {
    'core.fs': fakeFs(),
    'fs.tools': { watch: async () => ({ dispose() {} }) },
  };

  // Порядок как в IDE: редактор активируется раньше syntax.
  const bundle = await loadPlugins(
    [join(plugins, 'editor'), join(plugins, 'syntax'), join(plugins, 'syntax-rust')],
    { storage, services },
  );
  try {
    // Дать отработать фоновому `waitFor('syntax.api')` и `syntax:changed`.
    await new Promise((resolve) => setTimeout(resolve, 80));

    const { api } = await bundle.capabilities.find('editor.api');
    assert.ok(api, 'editor.api опубликован');
    assert.deepEqual(
      api.listTabs().map((/** @type {any} */ t) => t.path),
      [file],
      'вкладка восстановлена из storage',
    );
    assert.equal(api.getActive(), file, 'активной восстановлена та же вкладка');

    const html = highlightHtml(bundle.byId('editor'));
    assert.ok(html.includes('tok-keyword'), `ключевое слово подсвечено: ${html.slice(0, 120)}`);
    assert.ok(html.includes('tok-function'), 'имя функции подсвечено');
  } finally {
    await bundle.deactivate();
  }
});

test('editor: вид получает документ подсветки через setSyntaxDoc и перерисовывает полотно', async () => {
  const storage = new FakeStorage();
  await storage.set('openTabs', [file]);
  await storage.set('activeTab', file);

  const bundle = await loadPlugins([join(plugins, 'editor')], {
    storage,
    services: {
      'core.fs': fakeFs(),
      'fs.tools': { watch: async () => ({ dispose() {} }) },
    },
  });
  try {
    const editor = bundle.byId('editor');
    const before = highlightHtml(editor);
    assert.ok(!before.includes('tok-'), 'без syntax разметка — простой текст');

    // Публикуем syntax.api уже после того, как вид смонтирован. Шину событий
    // и capabilities берём общие с редактором — как в одном ядре IDE.
    const syntax = await loadPlugins([join(plugins, 'syntax'), join(plugins, 'syntax-rust')], {
      capabilities: bundle.capabilities,
      events: bundle.events,
      io: bundle.io,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 80));
      const after = highlightHtml(editor);
      assert.ok(after.includes('tok-keyword'), `после появления syntax есть токены: ${after.slice(0, 120)}`);
    } finally {
      await syntax.deactivate();
    }
  } finally {
    await bundle.deactivate();
  }
});
