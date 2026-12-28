// Временный скрипт: куда вставляется стиль плагина и прочие проверки.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
function grep(p) {
  try {
    return cp.execFileSync('git', ['grep', '-n', '-E', p, '--', 'src', 'src-tauri/resources/plugins'], { encoding: 'utf8' });
  } catch {
    return '(none)\n';
  }
}
console.log('=== styleCode usage ===');
console.log(grep('styleCode').slice(0, 4000));
console.log('=== plugin style injection ===');
console.log(grep('plugin-style|data-plugin|adoptedStyleSheets').slice(0, 3000));

console.log('=== env dirs returns ===');
let t = fs.readFileSync('src/core/env.ts', 'utf8');
let i = t.indexOf('async dirs()');
console.log(t.slice(i, i + 1100));

console.log('=== host activation: theme/styles ===');
t = fs.readFileSync('src/core/plugin/host.ts', 'utf8');
i = t.indexOf('styleCode');
console.log(t.slice(Math.max(0, i - 1500), i + 1600));

console.log('=== lsp:events payloads/status ===');
t = fs.readFileSync('src-tauri/resources/plugins/lsp/index.js', 'utf8');
for (const m of t.matchAll(/lsp:status|lsp:state|publishState/g)) {
  const n = t.slice(0, m.index).split('\n').length;
  console.log(n + ': ' + t.split(/\r?\n/)[n - 1].trim().slice(0, 170));
}

console.log('=== menu bar presets items ===');
t = fs.readFileSync('src-tauri/resources/plugins/hotkeys/index.js', 'utf8');
for (const m of t.matchAll(/const PRESETS[^;]*;/g)) console.log(m[0]);

console.log('=== explorer recent / filter ===');
t = fs.readFileSync('src-tauri/resources/plugins/explorer/index.js', 'utf8');
for (const s of ['explorer.recent', 'explorer.clearRecent', 'explorer.newFile', 'explorer.newFolder', 'explorer.closeProject', 'explorer.openProject', 'explorer.refresh', 'explorer.focusFilter']) {
  const k = t.indexOf("'" + s + "'");
  console.log(s, k >= 0 ? t.slice(Math.max(0, k - 40), k + 330).replace(/\s+/g, ' ').slice(0, 340) : 'NOT FOUND');
}

console.log('=== syntax-extra header ===');
t = fs.readFileSync('src-tauri/resources/plugins/syntax-extra/index.js', 'utf8');
console.log(t.slice(0, 2200));
