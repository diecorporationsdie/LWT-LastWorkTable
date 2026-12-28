// Временный скрипт: проверка утверждений для переписанных документов.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function show(title, t, needle, before, after) {
  const i = t.indexOf(needle);
  console.log('\n=== ' + title + ' ===');
  if (i < 0) { console.log('NOT FOUND: ' + needle); return; }
  console.log(t.slice(Math.max(0, i - (before ?? 0)), i + (after ?? 800)));
}

let t = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
show('history push limits', t, 'const MAX_BYTES', 300, 1900);
show('undoFile', t, 'async function undoFile(', 0, 1500);
show('undoFileOperation full', t, 'async function undoFileOperation', 0, 2200);

t = fs.readFileSync('src-tauri/src/shell.rs', 'utf8');
show('launch_path', t, 'pub fn shell_launch_path', 0, 700);
show('LaunchState', t, 'struct LaunchState', 0, 1300);

t = fs.readFileSync(path.join(base, 'environments/index.js'), 'utf8');
show('persist', t, 'async function persist', 0, 500);
show('active restore', t, 'activeId', 0, 700);

t = fs.readFileSync(path.join(base, 'read_readme/lib/markdown.js'), 'utf8');
show('markdown head', t, '', 0, 2400);

t = fs.readFileSync(path.join(base, 'editor/lib/workspace.js'), 'utf8');
show('workspace restore', t, 'async restore(', 0, 1500);
show('reopenSyntax', t, '#reopenSyntaxDocuments', 200, 1800);
show('autosave impl', t, 'scheduleAutosave', 200, 900);

t = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
show('single instance', t, 'single_instance', 400, 1200);
show('window builder main', t, 'tauri::Builder::default', 0, 1600);

console.log('\n=== eslint config groups ===');
t = fs.readFileSync('eslint.config.js', 'utf8');
console.log(t.slice(0, 2300));
