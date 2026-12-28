// Временный пробник (не коммитить): воспроизвести баг подсветки после перезапуска IDE.
import { join } from 'node:path';
import { bundledPluginsDir, loadPlugins, FakeStorage, ensureDom } from '../tests/harness.mjs';

const plugins = bundledPluginsDir();
const file = 'C:\\proj\\main.rs';
const source = 'fn main() {\n    let x = 1;\n}\n';

const fs = {
  async readText(path) {
    if (path !== file) throw new Error(`NOT_FOUND: ${path}`);
    return { content: source, size: source.length, mtime: 1, encoding: 'utf-8', eol: '\n' };
  },
  async writeFile() { return { isFile: true, isDir: false, size: source.length, mtime: 1 }; },
  async exists(path) { return path === file; },
  async stat() { return { isFile: true, isDir: false, size: source.length, mtime: 1 }; },
  async readDir() { return []; },
  async mkdir() {}, async remove() {}, async rename() {}, async homeDir() { return 'C:\\proj'; },
  async reveal() {}, async open() {},
};

const storage = new FakeStorage();
await storage.set('openTabs', [file]);
await storage.set('activeTab', file);

ensureDom();
const bundle = await loadPlugins([join(plugins, 'editor'), join(plugins, 'syntax'), join(plugins, 'syntax-rust')], {
  services: { 'core.fs': fs, 'fs.tools': { watch: async () => ({ dispose() {} }) } },
  storage,
});
await new Promise((r) => setTimeout(r, 100));
const editor = bundle.byId('editor');
const slotEl = editor.ui.slots[0].element;
const sizers = slotEl.querySelectorAll('.aroma-highlight-sizer');
console.log('sizers', sizers.length);
const html = sizers[0]?.innerHTML ?? '';
console.log('has tok-keyword:', html.includes('tok-keyword'), 'len', html.length);
console.log(html.slice(0, 400));
console.log('editor log:', editor.log.entries.map((e) => e.message).filter((m) => /подсветк|syntax/.test(m)));
await bundle.deactivate();
