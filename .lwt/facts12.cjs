// Временный скрипт: корни плагинов и проверка манифеста.
const fs = require('fs');
let t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
let i = t.indexOf('pub fn plugins_roots');
console.log(t.slice(i, i + 900));
i = t.indexOf('fn roots(');
if (i >= 0) console.log(t.slice(i, i + 1500));
i = t.indexOf('fn roots<R');
if (i >= 0) console.log(t.slice(i, i + 1800));
for (const needle of ['bundled', 'exe_sibling', 'fn candidate', 'app.path().resource_dir']) {
  const k = t.indexOf(needle);
  if (k >= 0) {
    console.log('\n---', needle, '---');
    console.log(t.slice(Math.max(0, k - 400), k + 700));
  }
}
console.log('\n=== install.rs validate ===');
t = fs.readFileSync('src-tauri/src/plugins/install.rs', 'utf8');
for (const needle of ['fn validate', 'fn install', 'plugin.json', 'id ']) {
  const k = t.indexOf(needle);
  if (k >= 0) {
    console.log('\n---', needle, '---');
    console.log(t.slice(Math.max(0, k - 200), k + 800));
    break;
  }
}
console.log('\n=== version requirement in scan ===');
t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
for (const m of t.matchAll(/version/g)) {
  const n = t.slice(0, m.index).split('\n').length;
  const line = t.split(/\r?\n/)[n - 1].trim();
  if (/version/.test(line) && /манифест|required|обязател|default|semver|пуст/i.test(line)) console.log(n + ': ' + line.slice(0, 170));
}
