// Временный скрипт: последние проверки фактов для честной документации.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

console.log('=== error.rs ===');
let t = fs.readFileSync('src-tauri/src/error.rs', 'utf8');
console.log(t.slice(0, 4200));

console.log('\n=== pty replay limit ===');
t = fs.readFileSync('src-tauri/src/pty.rs', 'utf8');
for (const line of t.split(/\r?\n/)) {
  if (/REPLAY|MAX_|512|history|scrollback/i.test(line) && /const|capacity|VecDeque|truncate/.test(line)) console.log(line.trim().slice(0, 160));
}
t = fs.readFileSync('src-tauri/src/proc.rs', 'utf8');
for (const line of t.split(/\r?\n/)) {
  if (/REPLAY|MAX_|512/i.test(line) && /const/.test(line)) console.log('proc:', line.trim().slice(0, 160));
}

console.log('\n=== history subscriptions tail ===');
t = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
let i = t.indexOf("for (const name of ['plugin:activated'");
console.log(t.slice(i, i + 800));
console.log('excludes own logs?');
t.split(/\r?\n/).forEach((s) => { if (/plugin:history|skip|свои|cycle|цикл/i.test(s)) console.log('  ' + s.trim().slice(0, 160)); });

console.log('\n=== explorer deprecated events ===');
let cp = require('child_process');
try { console.log(cp.execFileSync('git', ['grep', '-n', '-E', 'explorer:(deleted|created|renamed)', '--', 'src', 'src-tauri/resources/plugins', 'tests'], { encoding: 'utf8' }).slice(0, 3000)); } catch { console.log('(none)'); }

console.log('\n=== hotkeys storage/API ===');
t = fs.readFileSync(path.join(base, 'hotkeys/index.js'), 'utf8');
t.split(/\r?\n/).forEach((s, n) => { if (/storage|OVERRIDE|override|register\('hotkeys\./.test(s)) console.log((n + 1) + ': ' + s.trim().slice(0, 150)); });
i = t.indexOf("register('hotkeys.set'");
console.log(t.slice(i, i + 1200));
i = t.indexOf("register('hotkeys.reset'");
console.log(t.slice(i, i + 900));

console.log('\n=== LearnLWT root tracking ===');
t = fs.readFileSync(path.join(base, 'LearnLWT/index.js'), 'utf8');
i = t.indexOf('rootChanged');
console.log(t.slice(i - 500, i + 500));

console.log('\n=== lsp defaults ===');
t = fs.readFileSync(path.join(base, 'lsp/index.js'), 'utf8');
for (const kw of ['DEFAULT_SERVERS', 'rust-analyzer', 'typescript-language-server', 'rootMarkers']) {
  let k = t.indexOf(kw);
  console.log('---', kw, k);
  if (k >= 0) console.log(t.slice(Math.max(0, k - 300), k + 600));
  break;
}
console.log(t.slice(t.indexOf('DEFAULT_SERVERS'), t.indexOf('DEFAULT_SERVERS') + 1800));

console.log('\n=== logLevel usage ===');
try { console.log(cp.execFileSync('git', ['grep', '-n', 'logLevel', '--', 'src', 'src-tauri/resources/plugins'], { encoding: 'utf8' })); } catch { console.log('(none)'); }

console.log('\n=== target release exe ===');
const rel = 'src-tauri/target/release';
if (fs.existsSync(rel)) console.log(fs.readdirSync(rel).filter((n) => /\.exe$|bundle/.test(n)).join(', '));
else console.log('no release dir');
console.log('debug exe names:', fs.existsSync('src-tauri/target/debug') ? fs.readdirSync('src-tauri/target/debug').filter((n) => /\.exe$/.test(n)).join(', ') : 'no debug dir');
