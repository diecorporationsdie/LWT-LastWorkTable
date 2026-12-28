// Временный скрипт: пути данных, артефакты сборки, проверка манифеста.
const fs = require('fs');
const path = require('path');

console.log('=== bundle contents ===');
function walk(d, depth, max) {
  if (depth > max) return;
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    const st = fs.statSync(p);
    console.log(' '.repeat(depth * 2) + n + (st.isDirectory() ? '/' : '') + (st.isFile() ? ' (' + st.size + ')' : ''));
    if (st.isDirectory()) walk(p, depth + 1, max);
  }
}
if (fs.existsSync('src-tauri/target/release/bundle')) {
  walk('src-tauri/target/release/bundle', 0, 2);
} else console.log('no bundle dir');

console.log('\n=== plugin roots paths ===');
let t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
let i = t.indexOf('fn plugin_roots');
console.log(t.slice(i - 300, i + 2200));
i = t.indexOf('fn user_plugin_dir');
if (i >= 0) console.log(t.slice(i, i + 600));

console.log('\n=== storage backend path (TS) ===');
t = fs.readFileSync('src/core/storage.ts', 'utf8');
i = t.indexOf('TauriStorageBackend');
console.log(t.slice(i, i + 1500));

console.log('\n=== storage Rust paths ===');
t = fs.readFileSync('src-tauri/src/storage.rs', 'utf8');
for (const m of t.matchAll(/storage|\.json|app_data|local_data|dir\(/gi)) {
  const n = t.slice(0, m.index).split('\n').length;
  const line = t.split(/\r?\n/)[n - 1].trim();
  if (/fn |PathBuf|join|dirs|storage_dir|file/.test(line)) console.log(n + ': ' + line.slice(0, 160));
}

console.log('\n=== manifest validation (Rust) ===');
t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
for (const needle of ['fn validate', 'fn parse_manifest', 'fn manifest_error', 'entry', 'MAX_']) {
  const k = t.indexOf(needle);
  if (k >= 0) {
    console.log('---', needle, '---');
    console.log(t.slice(k, k + 1100));
    break;
  }
}
t.split(/\r?\n/).forEach((s, n) => {
  if (/невалид|отклон|не совпадает|нужен|не должен|пуст|entry.*отсут|путь/i.test(s) && /manifest|манифест|id|entry|name|version/i.test(s)) console.log((n + 1) + ': ' + s.trim().slice(0, 170));
});

console.log('\n=== app_info platform strings ===');
const env = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
console.log('identifier', env.identifier);

console.log('\n=== tests backend list? done 89 ===');
