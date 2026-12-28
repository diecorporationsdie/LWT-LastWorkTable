// Временный скрипт: сбор фактов для документации.
const fs = require('fs');
const path = require('path');

function files(dir, ext, out) {
  for (const n of fs.readdirSync(dir)) {
    if (['node_modules', 'target', 'dist', 'dist-browser-test', '.git'].includes(n)) continue;
    const p = path.join(dir, n);
    const s = fs.statSync(p);
    if (s.isDirectory()) files(p, ext, out);
    else if (ext.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

const pluginFiles = files('src-tauri/resources/plugins', ['.js'], []);
console.log('=== keybindings ===');
for (const f of pluginFiles) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/keybindings\.register\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/g)) {
    console.log(f.replace(/\\/g, '/'), '|', m[1], '->', m[2]);
  }
}
// keybinding in src
for (const f of files('src', ['.ts'], [])) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/keybindings\.register\(\s*['"]([^'"]+)['"]/g)) console.log(f, m[1]);
}
console.log('=== plugin json fields used ===');
const ids = fs.readdirSync('src-tauri/resources/plugins').sort();
console.log(ids.join(', '), ' total', ids.length);
console.log('=== files in plugin dirs ===');
for (const id of ids) {
  const p = path.join('src-tauri/resources/plugins', id);
  if (!fs.existsSync(path.join(p, 'plugin.json'))) continue;
  console.log(id + ': ' + files(p, ['.js', '.css', '.json', '.md'], []).map((x) => path.relative(p, x).replace(/\\/g, '/')).join(', '));
}
