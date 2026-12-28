// Временный скрипт: сводка команд/событий/выходов встроенных плагинов.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';
for (const id of fs.readdirSync(base).sort()) {
  const dir = path.join(base, id);
  if (!fs.existsSync(path.join(dir, 'plugin.json'))) continue;
  const files = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (n.endsWith('.js')) files.push(p);
    }
  };
  walk(dir);
  let text = '';
  for (const f of files) text += '\n' + fs.readFileSync(f, 'utf8');
  const commands = [...new Set([...text.matchAll(/commands\.register\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]))];
  const emits = [...new Set([...text.matchAll(/events\.emit\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]))];
  const listens = [...new Set([...text.matchAll(/events\.on\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]))];
  console.log(`## ${id}`);
  console.log('commands: ' + commands.join(', '));
  console.log('emits: ' + emits.join(', '));
  console.log('listens: ' + listens.join(', '));
}
