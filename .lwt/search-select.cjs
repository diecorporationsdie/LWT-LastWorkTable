const fs = require('fs');
const path = require('path');
const skip = new Set(['node_modules', 'target', 'dist', 'dist-browser-test', '.git']);
const found = [];
function walk(d) {
  let entries;
  try {
    entries = fs.readdirSync(d);
  } catch {
    return;
  }
  for (const n of entries) {
    if (skip.has(n)) continue;
    const p = path.join(d, n);
    const s = fs.statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(js|ts|css|html)$/.test(n)) {
      const t = fs.readFileSync(p, 'utf8');
      if (/createElement\('select'|createElement\("select"|<select|<option/.test(t)) found.push(p);
    }
  }
}
for (const r of ['src-tauri/resources/plugins', 'src', 'tests/browser']) walk(r);
console.log(found.join('\n'));
