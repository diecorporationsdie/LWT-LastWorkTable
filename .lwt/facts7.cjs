// Временный скрипт: проверка спорных утверждений для документации.
const fs = require('fs');
const cp = require('child_process');
function grep(pattern) {
  try {
    return cp.execFileSync('git', ['grep', '-n', '-E', pattern, '--', 'src', 'src-tauri/src', 'src-tauri/resources/plugins', 'tests'], { encoding: 'utf8' });
  } catch {
    return '(нет совпадений)\n';
  }
}
console.log('=== explorer:focus / explorer:blur ===');
console.log(grep('explorer:(focus|blur)').slice(0, 2400));
console.log('=== app:log (JS) ===');
console.log(grep("app:log").slice(0, 2600));
console.log('=== app:launch-path ===');
console.log(grep("app:launch-path").slice(0, 2200));
console.log('=== logging.rs ===');
const l = fs.readFileSync('src-tauri/src/logging.rs', 'utf8');
for (const line of l.split(/\r?\n/)) {
  if (/MAX|rotate|MB|const |LevelFilter|NOISY/.test(line)) console.log(line.trim().slice(0, 150));
}
console.log('=== envFor use in terminal? ===');
console.log(grep('envFor|environment:changed').slice(0, 1800));
console.log('=== editor fonts/autosave ===');
const ws = fs.readFileSync('src-tauri/resources/plugins/editor/lib/workspace.js', 'utf8');
for (const m of ws.matchAll(/const (NO_AUTOSAVE_EXT|AUTOSAVE_DELAY_MS)[^;]+;/g)) console.log(m[0]);
console.log('=== CSP ===');
const tc = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
console.log(tc.app.security.csp);
console.log('=== style element attr ===');
const host = fs.readFileSync('src/core/plugin/host.ts', 'utf8');
for (const m of host.matchAll(/data-plugin-id|setAttribute\('data/g)) {
  const n = host.slice(0, m.index).split('\n').length;
  console.log(n + ': ' + host.split(/\r?\n/)[n - 1].trim().slice(0, 150));
}
console.log('=== window counter ===');
const sh = fs.readFileSync('src-tauri/src/shell.rs', 'utf8');
const i = sh.indexOf('impl WindowCounter');
console.log(sh.slice(i, i + 900));
