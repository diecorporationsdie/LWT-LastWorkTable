// Временный скрипт: проверка деталей для новой документации.
const fs = require('fs');
const path = require('path');

let t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
let i = t.indexOf('fn validate_manifest');
console.log('=== validate_manifest ===');
console.log(t.slice(i, i + 4500));

console.log('\n=== hot reload start ===');
for (const m of t.matchAll(/watch_roots|start_watch|HOT_RELOAD|plugins:changed|is_debug|debug_assertions/g)) {
  const lineNo = t.slice(0, m.index).split('\n').length;
  const line = t.split(/\r?\n/)[lineNo - 1].trim();
  if (/fn |debug|watch|emit/.test(line)) console.log(lineNo + ': ' + line.slice(0, 160));
}

t = fs.readFileSync('src/core/env.ts', 'utf8');
console.log('\n=== Platform methods ===');
for (const m of t.matchAll(/^  ([a-zA-Z]+)\(/gm)) console.log(m[1]);

t = fs.readFileSync('src/core/plugin/api.ts', 'utf8');
console.log('\n=== api.ts context fields ===');
const ci = t.indexOf('export interface PluginContext');
console.log(t.slice(ci, ci + 1600));

t = fs.readFileSync('src/core/plugin/context.ts', 'utf8');
console.log('\n=== ui notify default timeout / prompt default ===');
const sl = fs.readFileSync('src/core/ui/slot.ts', 'utf8');
for (const name of ['notify(', 'confirm(', 'prompt(']) {
  const idx = sl.indexOf('  ' + name, sl.indexOf('class FeedbackLayer'));
  console.log('--- ' + name + ' ---');
  console.log(sl.slice(idx, idx + 500));
}

console.log('\n=== mountSlot options application ===');
const ms = sl.indexOf('mountSlot(');
console.log(sl.slice(ms, ms + 1500));

t = fs.readFileSync('src-tauri/src/plugins/install.rs', 'utf8');
console.log('\n=== install manifest validation ===');
for (const m of t.matchAll(/validate_manifest|fn validate|id.*не|не совпадает|manifest/i)) {
  const lineNo = t.slice(0, m.index).split('\n').length;
  const line = t.split(/\r?\n/)[lineNo - 1].trim();
  if (line.length < 160) console.log(lineNo + ': ' + line);
}
