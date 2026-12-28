// Временный скрипт: события, сервисы и методы API для документации.
const fs = require('fs');
const path = require('path');

function walk(dir, out) {
  for (const n of fs.readdirSync(dir)) {
    if (['node_modules', 'target', 'dist', 'dist-browser-test', '.git'].includes(n)) continue;
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|js|rs)$/.test(n)) out.push(p);
  }
  return out;
}

console.log('=== events (emit in ts/js) ===');
const emitted = new Map();
for (const f of [...walk('src', []), ...walk('src-tauri/resources/plugins', [])]) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/\.emit\(\s*['"]([^'"]+)['"]/g)) {
    if (!emitted.has(m[1])) emitted.set(m[1], []);
    emitted.get(m[1]).push(f.replace(/\\/g, '/').replace('src-tauri/resources/plugins/', ''));
  }
}
for (const [k, v] of [...emitted].sort()) console.log(k, '<-', [...new Set(v)].join(', '));

console.log('=== events (on in ts/js) ===');
const listened = new Map();
for (const f of [...walk('src', []), ...walk('src-tauri/resources/plugins', [])]) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/\.on(?:ce)?\(\s*['"]([^'"]+)['"]/g)) {
    if (!listened.has(m[1])) listened.set(m[1], []);
    listened.get(m[1]).push(f.replace(/\\/g, '/').replace('src-tauri/resources/plugins/', ''));
  }
}
for (const [k, v] of [...listened].sort()) console.log(k, '<-', [...new Set(v)].join(', '));

console.log('=== services registered in main.ts/core ===');
const main = fs.readFileSync('src/main.ts', 'utf8');
for (const m of main.matchAll(/services\.register\(\s*['"]([^'"]+)['"]|register\(\s*['"]([^'"]+)['"]/g)) console.log(m[1] || m[2]);

console.log('=== core commands ===');
for (const m of main.matchAll(/commands\.register\(\s*['"]([^'"]+)['"]/g)) console.log(m[1]);

console.log('=== editor openView? ===');
const editor = fs.readFileSync('src-tauri/resources/plugins/editor/index.js', 'utf8');
console.log('openView mentions:', [...editor.matchAll(/openView/g)].length);
for (const m of editor.matchAll(/^\s{4}(async\s+)?([a-zA-Z]+)\([^)]*\)\s*\{/gm)) console.log('method', m[2]);
const idx = editor.indexOf('editor.api');
console.log(editor.slice(idx - 300, idx + 200));
