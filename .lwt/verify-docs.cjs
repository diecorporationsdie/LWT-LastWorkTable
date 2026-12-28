// Временный скрипт: сверить утверждения только что переписанных документов с кодом.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function grepFile(file, re) {
  const t = fs.readFileSync(file, 'utf8');
  return t
    .split(/\r?\n/)
    .map((s, i) => [i + 1, s])
    .filter(([, s]) => re.test(s))
    .map(([n, s]) => n + ': ' + s.trim().slice(0, 170));
}

console.log('=== install limits ===');
let t = fs.readFileSync('src-tauri/src/plugins/install.rs', 'utf8');
for (const line of t.split(/\r?\n/)) {
  if (/MAX_|64 \* 1024|256 \* 1024|5000|const .*: (u64|usize)/.test(line)) console.log(line.trim().slice(0, 160));
}

console.log('\n=== progress elapsed timer ===');
t = fs.readFileSync('src/core/services/progress.ts', 'utf8');
for (const line of t.split(/\r?\n/)) {
  if (/500|elapsedMs|setInterval/.test(line)) console.log(line.trim().slice(0, 160));
}

console.log('\n=== bitcoin specifics ===');
console.log(grepFile(path.join(base, 'bitcoin/index.js'), /COINGECKO|bitcoin-widget|60_000|60000|24|HOURS|storage|CACHE/).slice(0, 25).join('\n'));

console.log('\n=== snowfall specifics ===');
console.log(grepFile(path.join(base, 'snowfall/index.js'), /MAX|180|COUNT|storage|reduced-motion|FLAKE|register\(/).slice(0, 30).join('\n'));

console.log('\n=== completed sessions limit ===');
for (const f of ['src-tauri/src/pty.rs', 'src-tauri/src/proc.rs']) {
  console.log('--', f);
  console.log(grepFile(f, /MAX_|16|512|VecDeque|replay|capacity/).slice(0, 25).join('\n'));
}

console.log('\n=== code-map constants ===');
console.log(grepFile(path.join(base, 'editor/lib/code-map.js'), /const |= 52|4000|width|WIDTH|MAP/).slice(0, 25).join('\n'));
const edcss = fs.readFileSync(path.join(base, 'editor/style.css'), 'utf8');
console.log(grepFile(path.join(base, 'editor/style.css'), /52px|aroma-map|width/).slice(0, 20).join('\n'));

console.log('\n=== environment:changed payload ===');
console.log(grepFile(path.join(base, 'environments/index.js'), /emit\('environment:changed'|id:|name:|env,|tools:/).slice(80, 110).join('\n'));
t = fs.readFileSync(path.join(base, 'environments/index.js'), 'utf8');
let i = t.indexOf("emit('environment:changed'");
console.log(t.slice(i - 20, i + 200));

console.log('\n=== explorer:changed from watcher? ===');
console.log(grepFile(path.join(base, 'explorer/index.js'), /explorer:changed|explorer:fsChanged|startWatching|changed\(/).slice(0, 25).join('\n'));
t = fs.readFileSync(path.join(base, 'explorer/index.js'), 'utf8');
i = t.indexOf('async #startWatching');
console.log(t.slice(i, i + 1200));

console.log('\n=== editor tab defaults and Tab key ===');
console.log(grepFile(path.join(base, 'editor/lib/view.js'), /e\.key === 'Tab'|'Tab'|Ctrl\+Space|\bTab\b/).slice(0, 15).join('\n'));

console.log('\n=== history 300 lines ===');
console.log(grepFile(path.join(base, 'history/index.js'), /300|slice\(-|readText|logDir|dirs\(/).slice(0, 25).join('\n'));

console.log('\n=== editor api version and provides ===');
console.log(JSON.parse(fs.readFileSync(path.join(base, 'editor/plugin.json'), 'utf8')).provides);
console.log(JSON.parse(fs.readFileSync(path.join(base, 'editor/plugin.json'), 'utf8')).version);
