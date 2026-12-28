// Временный скрипт: injectStyle и последние проверки.
const fs = require('fs');
let t = fs.readFileSync('src/core/plugin/host.ts', 'utf8');
let i = t.indexOf('injectStyle');
console.log(t.slice(i - 500, i + 1700));

t = fs.readFileSync('src-tauri/resources/plugins/syntax-extra/index.js', 'utf8');
for (const m of t.matchAll(/^\s{4}id: '([^']+)'/gm)) console.log('extra language:', m[1]);

t = fs.readFileSync('src-tauri/resources/plugins/environments/index.js', 'utf8');
i = t.indexOf("emit('environment:changed'");
console.log('\n=== environment:changed ===\n' + t.slice(i - 900, i + 500));

t = fs.readFileSync('src-tauri/resources/plugins/explorer/index.js', 'utf8');
i = t.indexOf("on('app:launch-path'");
console.log('\n=== app:launch-path ===\n' + t.slice(i - 600, i + 500));

console.log('\n=== app:launch-path emit in rust ===');
for (const f of ['src-tauri/src/lib.rs', 'src-tauri/src/shell.rs']) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/app:launch-path|launch-path/g)) console.log(f, s.slice(m.index - 50, m.index + 90).replace(/\s+/g, ' '));
}

t = fs.readFileSync('src-tauri/resources/plugins/history/index.js', 'utf8');
i = t.indexOf("events.on('app:log'");
console.log('\n=== history app:log ===\n' + t.slice(i - 300, i + 500));

i = t.indexOf('function rebuildOptions');
console.log('\n=== rebuildOptions ===\n' + t.slice(i, i + 1300));
i = t.indexOf('function syncTypeState');
console.log('\n=== syncTypeState ===\n' + t.slice(i, i + 360));
