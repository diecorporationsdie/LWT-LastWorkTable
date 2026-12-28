// Временный скрипт: финальные сверки для справочника.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function show(title, file, needle, before, after) {
  const t = fs.readFileSync(file, 'utf8');
  const i = t.indexOf(needle);
  console.log('\n=== ' + title + ' ===');
  if (i < 0) { console.log('NOT FOUND ' + needle); return; }
  console.log(t.slice(Math.max(0, i - (before ?? 0)), i + (after ?? 700)));
}

let t = fs.readFileSync('src-tauri/resources/plugins/editor/index.js', 'utf8');
console.log('editor commands:', [...new Set([...t.matchAll(/'editor\.[a-zA-Z]+'/g)].map((m) => m[0]))].join(', '));

t = fs.readFileSync(path.join(base, 'read_readme/index.js'), 'utf8');
let i = t.indexOf("register(\n      'markdown");
console.log('\nread_readme commands region:\n' + t.slice(t.indexOf("ctx.commands.register("), t.indexOf("ctx.commands.register(") + 2200));

t = fs.readFileSync(path.join(base, 'explorer/index.js'), 'utf8');
i = t.indexOf('addMenuItem(');
console.log('\nexplorer addMenuItem:\n' + t.slice(i - 200, i + 1100));
i = t.indexOf('addMenuItem(spec, owner)');
console.log(t.slice(i, i + 1000));

t = fs.readFileSync(path.join(base, 'image_viewer/index.js'), 'utf8');
console.log('\nimage_viewer menus:\n' + t.slice(t.indexOf('previewItem = api.addMenuItem'), t.indexOf('previewItem = api.addMenuItem') + 1200));

t = fs.readFileSync(path.join(base, 'editor/lib/workspace.js'), 'utf8');
console.log('\neditor reload emit:', /emit\('editor:reloaded'/.test(t));
for (const m of t.matchAll(/emit\('editor:reloaded'/g)) {
  const n = t.slice(0, m.index).split('\n').length;
  console.log(n + ': ' + t.split(/\r?\n/)[n - 1].trim());
}

t = fs.readFileSync('src-tauri/resources/plugins/editor/lib/tab.js', 'utf8');
console.log('tab close title etc ok');

// title of explorer recent test
t = fs.readFileSync(path.join(base, 'LearnLWT/index.js'), 'utf8');
for (const m of t.matchAll(/register\('wiki\./g)) console.log('learn', t.slice(m.index - 30, m.index + 260).replace(/\s+/g, ' '));
