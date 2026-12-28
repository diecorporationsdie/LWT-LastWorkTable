// Временный скрипт: оставшиеся факты для справочника.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

console.log('=== progress handle ===');
let t = fs.readFileSync('src/core/services/progress.ts', 'utf8');
let i = t.indexOf('export interface ProgressHandle');
console.log(t.slice(i, i + 900));
console.log('=== pty interface ===');
t = fs.readFileSync('src/core/services/pty.ts', 'utf8');
i = t.indexOf('export interface PtyProcess');
console.log(t.slice(i, i + 1500));
console.log('=== proc interface ===');
t = fs.readFileSync('src/core/services/proc.ts', 'utf8');
i = t.indexOf('export interface ProcHandle');
console.log(t.slice(i, i + 900));
console.log('=== serial opts ===');
t = fs.readFileSync('src/core/services/serial.ts', 'utf8');
i = t.indexOf('export interface SerialOptions');
console.log(t.slice(i, i + 300));

console.log('=== explorer keys ===');
t = fs.readFileSync(path.join(base, 'explorer/index.js'), 'utf8');
for (const m of t.matchAll(/^  handle(Key|ClipboardKey)\(e\) \{/gm)) {
  console.log(t.slice(m.index, m.index + 1800));
}

console.log('=== env commands ===');
t = fs.readFileSync(path.join(base, 'environments/index.js'), 'utf8');
for (const m of t.matchAll(/register\(\s*['"](env\.[A-Za-z]+)['"]/g)) {
  console.log('---', m[1]);
  console.log(t.slice(m.index, m.index + 380).replace(/\s+/g, ' ').slice(0, 360));
}
console.log('=== env creates ===');
console.log(t.slice(0, 1500));

console.log('=== terminal keys ===');
t = fs.readFileSync(path.join(base, 'terminal/index.js'), 'utf8');
for (const m of t.matchAll(/register\(/g)) {
  console.log(t.slice(m.index - 40, m.index + 160).replace(/\s+/g, ' '));
}

console.log('=== menu list ===');
t = fs.readFileSync(path.join(base, 'menubar/index.js'), 'utf8');
console.log(t.includes('getMenuLabels'));
i = t.indexOf('getMenuLabels()');
console.log(t.slice(i - 200, i + 300));

console.log('=== history undo ===');
t = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
i = t.indexOf("history.undoSubmission");
console.log('idx', i);
i = t.indexOf("history.undo'");
console.log('idx', i);
for (const m of t.matchAll(/register\(\s*['"]([^'"]+)['"]/g)) console.log(m[1]);
i = t.indexOf('priority');
console.log(t.slice(i - 400, i + 500));

console.log('=== syntax changed by rust ===');
t = fs.readFileSync(path.join(base, 'syntax-rust/index.js'), 'utf8');
console.log(t.slice(0, 1200));
