// Временный диагностический скрипт: сравнить дерево файлов двух копий проекта.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const a = process.argv[2];
const b = process.argv[3];
function walk(root, out, rel = '') {
  for (const n of fs.readdirSync(path.join(root, rel))) {
    const r = path.join(rel, n);
    const s = fs.statSync(path.join(root, r));
    if (s.isDirectory()) {
      if (['node_modules', '.git', 'target', 'dist', 'dist-browser-test', 'gen'].includes(n)) continue;
      walk(root, out, r);
    } else out.set(r, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, r))).digest('hex'));
  }
}
const A = new Map();
const B = new Map();
walk(a, A);
walk(b, B);
for (const k of new Set([...A.keys(), ...B.keys()])) {
  if (!B.has(k)) console.log('ONLY_A', k);
  else if (!A.has(k)) console.log('ONLY_B', k);
  else if (A.get(k) !== B.get(k)) console.log('DIFF', k);
}
console.log('A files', A.size, 'B files', B.size);
