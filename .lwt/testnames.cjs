// Временный скрипт: список тестовых файлов и число тестов в каждом.
const fs = require('fs');
let total = 0;
for (const f of fs.readdirSync('tests').sort()) {
  if (!f.endsWith('.test.mjs')) continue;
  const t = fs.readFileSync('tests/' + f, 'utf8');
  const names = [...t.matchAll(/^test\(\s*['"`]/gm)];
  total += names.length;
  console.log(f + ' — ' + names.length + ' тестов, ' + t.split(/\r?\n/).length + ' строк');
}
console.log('TOTAL', total);
