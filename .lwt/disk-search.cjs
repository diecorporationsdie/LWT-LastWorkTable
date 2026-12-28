// Временный диагностический скрипт (не коммитить): ищем на диске панель LSP с фильтрами сообщений.
const fs = require('fs');
const path = require('path');
const roots = process.argv.slice(2);
const skipDirs = new Set(['node_modules', '.git', 'target', 'dist', 'dist-browser-test', 'EBWebView', 'Cache', 'Code Cache', 'GPUCache', 'logs']);
let scanned = 0;
let hits = 0;
function walk(d, depth) {
  if (depth > 12) return;
  let entries;
  try {
    entries = fs.readdirSync(d, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (skipDirs.has(e.name)) continue;
    const p = path.join(d, e.name);
    try {
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.(js|ts|css|html|json|mjs|cjs)$/.test(e.name) && fs.statSync(p).size < 4000000) {
        scanned++;
        const t = fs.readFileSync(p, 'utf8');
        if (/фильтр\w* сообщени|сообщени\w* фильтр|messageFilters|message-filters|lspPanel|lsp-panel|lsp\.messages/i.test(t)) {
          hits++;
          console.log('HIT', p);
        }
      }
    } catch {}
  }
}
for (const r of roots) walk(r, 0);
console.log('scanned files', scanned, 'hits', hits);
