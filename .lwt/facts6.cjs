// Временный скрипт: последние уточнения фактов.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function linesOf(file, re, label) {
  console.log('\n=== ' + label + ' ===');
  const t = fs.readFileSync(file, 'utf8');
  t.split(/\r?\n/).forEach((s, i) => {
    if (re.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 170));
  });
}

linesOf(path.join(base, 'explorer/index.js'), /explorer:(focus|blur)|emit\(\s*['"]explorer:/, 'explorer events');
linesOf(path.join(base, 'environments/index.js'), /environment:changed|emit\(/, 'environment events');
linesOf(path.join(base, 'history/index.js'), /register\('history\.|register\('lifecycle\./, 'history commands');
linesOf(path.join(base, 'image_viewer/index.js'), /register\('image\.|workspace\.open|openView|open\(/, 'image commands');
linesOf('src-tauri/src/lib.rs', /app:launch-path|emit\(|open_window|single_instance/, 'rust events');

let t = fs.readFileSync('src-tauri/src/shell.rs', 'utf8');
let i = t.indexOf('fn open_window');
console.log('\n=== open_window ===\n' + t.slice(i, i + 1600));

t = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
i = t.indexOf("register('history.undo'");
console.log('\n=== history.undo ===\n' + t.slice(i, i + 1500));
i = t.indexOf("register('history.undoOperation'");
console.log('\n=== history.undoOperation ===\n' + t.slice(i, i + 700));
i = t.indexOf('function undoFileOperation');
console.log('\n=== undoFileOperation ===\n' + t.slice(i, i + 600));

t = fs.readFileSync(path.join(base, 'plugins-manager/index.js'), 'utf8');
i = t.indexOf("register('plugins.activateGroup'");
console.log('\n=== activateGroup ===\n' + t.slice(i, i + 1500));

t = fs.readFileSync(path.join(base, 'editor/lib/view.js'), 'utf8');
console.log('\n=== editor drop / input? ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/drag|drop|paste|Ctrl\+Space|Tab\b|completion/.test(s) && /addEventListener|case|key ===|if \(/.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 150));
});

t = fs.readFileSync(path.join(base, 'editor/lib/completion.js'), 'utf8');
console.log('\n=== completion limits ===');
for (const m of t.matchAll(/const [A-Z_]+ = [^;]+;/g)) console.log(m[0].slice(0, 110));
console.log('exports:', [...t.matchAll(/^export (?:async )?function (\w+)|^export class (\w+)/gm)].map((m) => m[1] || m[2]).join(', '));
console.log('word completion:', fs.readFileSync(path.join(base, 'editor/lib/word-completion.js'), 'utf8').split(/\r?\n/).filter((s) => /^export|MAX|sort/.test(s)).slice(0, 12).join('\n'));

t = fs.readFileSync(path.join(base, 'syntax-extra/lib/config.js'), 'utf8');
console.log('\n=== syntax-extra languages ===');
console.log([...t.matchAll(/^\s*id:\s*'([^']+)'/gm)].map((m) => m[1]).join(', '));
console.log('has format count:');
console.log((t.match(/extensions:/g) || []).length);

t = fs.readFileSync('src/main.ts', 'utf8');
for (const m of t.matchAll(/logLevel|host\.on|progress\./g)) {
  const n = t.slice(0, m.index).split('\n').length;
  console.log('main ' + n + ': ' + t.split(/\r?\n/)[n - 1].trim().slice(0, 140));
}
