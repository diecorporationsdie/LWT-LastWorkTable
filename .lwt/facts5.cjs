// Временный скрипт: сервисы, события ядра, лимиты истории.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function walk(dir, out) {
  for (const n of fs.readdirSync(dir)) {
    if (['node_modules'].includes(n)) continue;
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (n.endsWith('.js')) out.push(p);
  }
  return out;
}

const pk = new Map();
for (const f of walk(base, [])) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/services\.get\(\s*['"]([^'"]+)['"]/g)) {
    if (!pk.has(m[1])) pk.set(m[1], new Set());
    pk.get(m[1]).add(f.replace(/\\/g, '/').replace(base + '/', '').split('/')[0]);
  }
}
console.log('=== services.get usage ===');
for (const [k, v] of [...pk].sort()) console.log(k, '<-', [...v].join(', '));

let t = fs.readFileSync('src/core/plugin/host.ts', 'utf8');
console.log('\n=== core events in host.ts ===');
for (const m of t.matchAll(/events\.emit\(\s*['"]([^'"]+)['"]/g)) {
  const i = m.index;
  console.log(t.slice(i, i + 220).replace(/\s+/g, ' '));
}

t = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
console.log('\n=== history limits ===');
for (const m of t.matchAll(/const [A-Z_]+ = [^;]+;/g)) console.log(m[0].slice(0, 120));

t = fs.readFileSync(path.join(base, 'history/lib/entries.js'), 'utf8');
console.log('\n=== entries.js head ===');
console.log(t.slice(0, 2600));
t = fs.readFileSync(path.join(base, 'history/lib/format.js'), 'utf8');
console.log('\n=== format.js exports ===');
for (const m of t.matchAll(/^export function (\w+)\(/gm)) console.log(m[1]);

t = fs.readFileSync(path.join(base, 'LearnLWT/index.js'), 'utf8');
console.log('\n=== LearnLWT storage keys ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/\.lwt|wiki|storage\.(get|set)|register\('/.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 140));
});

t = fs.readFileSync(path.join(base, 'bitcoin/index.js'), 'utf8');
console.log('\n=== bitcoin ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/api\.coingecko|CACHE|refresh|MINUTE|interval|storage|register\(/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 150));
});

t = fs.readFileSync(path.join(base, 'snowfall/index.js'), 'utf8');
console.log('\n=== snowfall ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/register\(|storage|prefers-reduced-motion|COUNT|FLAKE/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 140));
});

t = fs.readFileSync(path.join(base, 'terminal/index.js'), 'utf8');
console.log('\n=== terminal options ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/spawn\(|shell|envFor|profile|cursorBlink|fontSize|theme/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 150));
});

t = fs.readFileSync(path.join(base, 'editor/lib/workspace.js'), 'utf8');
console.log('\n=== editor storage keys ===');
for (const m of t.matchAll(/const (STORAGE_[A-Z_]+|[A-Z_]*KEY[A-Z_]*) = [^;]+;/g)) console.log(m[0]);
for (const m of t.matchAll(/storage\.(?:get|set)\(\s*['"]([^'"]+)['"]/g)) console.log('storage', m[1]);

t = fs.readFileSync(path.join(base, 'editor/lib/view.js'), 'utf8');
console.log('\n=== editor constants ===');
for (const m of t.matchAll(/const [A-Z_]+ = [^;]+;/g)) console.log(m[0].slice(0, 120));
