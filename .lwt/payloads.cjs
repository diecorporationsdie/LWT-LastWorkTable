// Временный скрипт: формы payload'ов ключевых событий.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';
const files = [];
const walk = (d) => {
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (n.endsWith('.js')) files.push(p);
  }
};
walk(base);
for (const f of files) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/emit\(\s*['"]([^'"]+)['"]\s*,\s*([^;\n]{0,100})/g)) {
    console.log(f.replace(/\\/g, '/'), '|', m[1], '=>', m[2].trim());
  }
}
console.log('=== syntax.api methods ===');
const syn = fs.readFileSync(path.join(base, 'syntax/index.js'), 'utf8');
const i = syn.indexOf('const api = {');
const j = syn.indexOf('provide(');
console.log(syn.slice(i, j));
console.log('=== explorer api ===');
const ex = fs.readFileSync(path.join(base, 'explorer/index.js'), 'utf8');
console.log('addMenuItem', ex.includes('addMenuItem'));
console.log('=== lsp.api done ===');
const lsp = fs.readFileSync(path.join(base, 'lsp/index.js'), 'utf8');
console.log(lsp.slice(lsp.indexOf('const api = {'), lsp.indexOf('const api = {') + 1500));
console.log('=== menu items requirable ===');
const mu = fs.readFileSync(path.join(base, 'menubar/index.js'), 'utf8');
console.log(mu.slice(mu.indexOf('const MENU'), mu.indexOf('const MENU') + 500));
for (const m of mu.matchAll(/^\s*(\w+): \[/gm)) console.log('menu array', m[1]);
console.log('=== editor events payload lines ===');
const ed = fs.readFileSync(path.join(base, 'editor/lib/workspace.js'), 'utf8');
for (const m of ed.matchAll(/emit\(\s*['"]([^'"]+)['"]\s*,\s*([^;]{0,120})/g)) console.log(m[1], '=>', m[2].replace(/\s+/g, ' ').trim());
console.log('=== history emits ===');
const hi = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
for (const m of hi.matchAll(/emit\(\s*['"]([^'"]+)['"]/g)) console.log(m[1]);
console.log('=== explorer emit payloads ===');
for (const m of ex.matchAll(/emit\(\s*['"]([^'"]+)['"]\s*,\s*([^;]{0,120})/g)) console.log(m[1], '=>', m[2].replace(/\s+/g, ' ').trim());
