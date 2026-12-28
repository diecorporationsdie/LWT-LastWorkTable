// Временный диагностический скрипт (не коммитить): ищем панель LSP с фильтрами.
const fs = require('fs');
const path = require('path');
const roots = process.argv.slice(2);
const needles = ['сообщени', 'фильтр', 'message', 'filter', 'panel', 'панел'];
function walk(d, out) {
  let entries;
  try {
    entries = fs.readdirSync(d);
  } catch {
    return;
  }
  for (const n of entries) {
    if (['node_modules', '.git', 'target', 'dist', 'dist-browser-test'].includes(n)) continue;
    const p = path.join(d, n);
    let s;
    try {
      s = fs.statSync(p);
    } catch {
      continue;
    }
    if (s.isDirectory()) walk(p, out);
    else if (/\.(js|ts|css|html|json)$/.test(n)) out.push(p);
  }
}
for (const root of roots) {
  const files = [];
  walk(root, files);
  for (const f of files) {
    let t;
    try {
      t = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    if (!/lsp/i.test(f + t)) continue;
    const lines = t.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/(select|filter|фильтр|сообщени|панел|panel)/i.test(l) && /lsp|сообщени|diagnos|фильтр/i.test(l)) {
        // печатаем только совпадения, где много признаков панели
        if (/(filter|фильтр|сообщени|panel|панел)/i.test(l)) {
          console.log(f + ':' + (i + 1) + ': ' + l.trim().slice(0, 170));
        }
      }
    }
  }
}
