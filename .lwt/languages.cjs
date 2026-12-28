// Временный скрипт: языки подсветки и токены.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';
const reg = fs.readFileSync(path.join(base, 'syntax/lib/registry.js'), 'utf8');
const i = reg.indexOf('TOKEN_TYPES');
console.log(reg.slice(i, i + 700));
for (const p of ['syntax-rust', 'syntax-js', 'syntax-extra']) {
  const t = fs.readFileSync(path.join(base, p, 'index.js'), 'utf8');
  console.log('\n===', p, '===');
  console.log(t.slice(0, 2600));
  const l = t.split(/\r?\n/);
  for (const s of l) {
    if (/extensions|id:|name:|filenames|aliases/i.test(s) && /[:[]/.test(s)) console.log('  ' + s.trim().slice(0, 160));
  }
}
const extra = fs.readFileSync(path.join(base, 'syntax-extra/lib/config.js'), 'utf8');
console.log('\n=== extra config ===');
console.log(extra.slice(0, 6000));
