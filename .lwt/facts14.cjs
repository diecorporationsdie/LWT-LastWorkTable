// Временный скрипт: последние детали перед переписыванием документации.
const fs = require('fs');
const cp = require('child_process');
let t = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
t.split(/\r?\n/).forEach((s, i) => {
  if (/start_hot_reload|app\.emit|launch-path|windows|WindowCounter|setup\(/.test(s)) console.log('lib ' + (i + 1) + ': ' + s.trim().slice(0, 150));
});
t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
let i = t.indexOf('fn parse_manifest');
console.log('\n=== parse_manifest tail ===');
console.log(t.slice(i + 2200, i + 4000));
for (const m of t.matchAll(/entry.*exists|файл входа|не найден.*entry|entry.*is_file/g)) {
  const n = t.slice(0, m.index).split('\n').length;
  console.log(n + ': ' + t.split(/\r?\n/)[n - 1].trim().slice(0, 170));
}
console.log('\n=== explorer focus emits? ===');
t = fs.readFileSync('src-tauri/resources/plugins/explorer/index.js', 'utf8');
t.split(/\r?\n/).forEach((s, i) => {
  if (/focus|blur/.test(s) && /emit|addEventListener/.test(s)) console.log((i + 1) + ': ' + s.trim().slice(0, 150));
});
console.log('\n=== explorer container focus handlers ===');
i = t.indexOf("container.addEventListener('focus");
console.log('idx', i);
if (i >= 0) console.log(t.slice(i - 300, i + 600));

console.log('\n=== app:launch-path anywhere ===');
try { console.log(cp.execFileSync('git', ['grep', '-n', 'launch-path', '--', 'src', 'src-tauri/src', 'src-tauri/capabilities'], { encoding: 'utf8' })); } catch { console.log('(none)'); }

console.log('\n=== tauri event listen in main ===');
t = fs.readFileSync('src/main.ts', 'utf8');
t.split(/\r?\n/).forEach((s, i) => { if (/listen</.test(s)) console.log((i + 1) + ': ' + s.trim().slice(0, 150)); });

console.log('\n=== Platform.isInside ===');
t = fs.readFileSync('src/core/env.ts', 'utf8');
i = t.indexOf('isInside(');
console.log(t.slice(i - 400, i + 500));

console.log('\n=== manifest type in capabilities (EditorApi keys) ===');
t = fs.readFileSync('src/core/plugin/capabilities.ts', 'utf8');
i = t.indexOf('export interface EditorApi');
console.log(t.slice(i, i + 1100));
console.log('\n=== explorer.api JSDoc ===');
t = fs.readFileSync('src-tauri/resources/plugins/explorer/index.js', 'utf8');
i = t.indexOf('addMenuItem(spec)');
console.log(t.slice(i - 300, i + 500));
