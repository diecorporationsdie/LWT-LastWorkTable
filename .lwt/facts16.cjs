// Временный скрипт: проверка деталей для новых справочников.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function show(title, file, needle, before, after) {
  console.log('\n=== ' + title + ' ===');
  const t = fs.readFileSync(file, 'utf8');
  const i = t.indexOf(needle);
  if (i < 0) { console.log('NOT FOUND ' + needle); return; }
  console.log(t.slice(Math.max(0, i - (before ?? 0)), i + (after ?? 800)));
}

show('capability handle api', 'src/core/plugin/capability-registry.ts', 'class CapabilityHandleImpl', 0, 2200);
show('hotkeys applyAll', path.join(base, 'hotkeys/index.js'), 'function applyAll', 200, 1300);
show('plugins-manager Ctrl+Shift+P', path.join(base, 'plugins-manager/index.js'), "register('Ctrl+Shift+P'", 100, 500);
show('group cleanup', path.join(base, 'plugins-manager/index.js'), 'function loadGroups', 0, 1400);
show('install backup', 'src-tauri/src/plugins/install.rs', 'backup', 500, 1200);

const hist = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
console.log('\n=== history session read ===');
for (const kw of ['история сессии', '300', 'readText', 'dismiss', 'lifecycle.info', 'lifecycle.stats']) {
  let idx = hist.indexOf(kw);
  console.log('---', kw, idx);
  if (idx >= 0) console.log(hist.slice(Math.max(0, idx - 200), idx + 500));
  break;
}
show('history session log', hist ? path.join(base, 'history/index.js') : '', 'async function loadSessionLog', 0, 1500);
show('lifecycle commands', path.join(base, 'history/index.js'), "register('lifecycle.rows'", 0, 1300);

const lsp = fs.readFileSync(path.join(base, 'lsp/index.js'), 'utf8');
console.log('\n=== lsp setCompletionProvider ===');
console.log(lsp.split(/\r?\n/).filter((s) => /setCompletionProvider|completion\(/.test(s)).join('\n').slice(0, 800));
show('lsp editor wiring', path.join(base, 'lsp/index.js'), "events.on('editor:changed'", 200, 900);
show('lsp setServers', path.join(base, 'lsp/index.js'), "register('lsp.setServers'", 0, 1500);

console.log('\n=== keybinding mod ===');
const kb = fs.readFileSync('src/core/keybinding-keys.ts', 'utf8');
console.log(kb.slice(0, 2400));
