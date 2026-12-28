// Временный скрипт (не коммитить): поднять версию приложения до 1.0.1.
const fs = require('fs');
function replaceOnce(file, re, to) {
  const t = fs.readFileSync(file, 'utf8');
  const n = t.replace(re, to);
  if (n === t) throw new Error('no change: ' + file);
  fs.writeFileSync(file, n, 'utf8');
  console.log('bumped', file);
}
replaceOnce('package.json', /"version": "0\.9\.3"/, '"version": "1.0.1"');
replaceOnce('src-tauri/tauri.conf.json', /"version": "0\.9\.3"/, '"version": "1.0.1"');
replaceOnce('src-tauri/Cargo.toml', /^version = "0\.9\.3"/m, 'version = "1.0.1"');
let lock = fs.readFileSync('src-tauri/Cargo.lock', 'utf8');
const marker = 'name = "last-work-table"';
const i = lock.indexOf(marker);
if (i < 0) throw new Error('no app entry in Cargo.lock');
const head = lock.slice(0, i);
const tail = lock.slice(i);
if (!tail.startsWith(marker + '\nversion = "0.9.3"') && !tail.startsWith(marker + '\r\nversion = "0.9.3"')) {
  throw new Error('unexpected Cargo.lock app entry: ' + JSON.stringify(tail.slice(0, 80)));
}
fs.writeFileSync('src-tauri/Cargo.lock', head + tail.replace('version = "0.9.3"', 'version = "1.0.1"'), 'utf8');
console.log('bumped src-tauri/Cargo.lock');

let pl = fs.readFileSync('package-lock.json', 'utf8');
const before = pl;
pl = pl.replace(/("name": "last-work-table",\r?\n\s*"version": )"0\.9\.2"/, '$1"1.0.1"');
pl = pl.replace(/(\n\s{6}"version": )"0\.9\.2"/, '$1"1.0.1"');
if (pl === before) throw new Error('no change: package-lock.json');
fs.writeFileSync('package-lock.json', pl, 'utf8');
console.log('bumped package-lock.json');

for (const f of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'package-lock.json']) {
  const t = fs.readFileSync(f, 'utf8');
  const lines = t.split(/\r?\n/).filter((l) => /"version": "|^version = /.test(l)).slice(0, 2);
  console.log(f, '->', lines.join(' | ').trim());
}
const cl = fs.readFileSync('src-tauri/Cargo.lock', 'utf8');
const ci = cl.indexOf(marker);
console.log('Cargo.lock app entry:', JSON.stringify(cl.slice(ci, ci + 60)));
