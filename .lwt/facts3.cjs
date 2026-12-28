// Временный скрипт: последние проверки фактов перед переписыванием документации.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';

function show(title, t, needle, before, after) {
  console.log('\n=== ' + title + ' ===');
  const i = t.indexOf(needle);
  if (i < 0) {
    console.log('NOT FOUND:', needle);
    return;
  }
  console.log(t.slice(Math.max(0, i - (before ?? 0)), i + (after ?? 800)));
}

let t = fs.readFileSync('src/core/plugin/capability-registry.ts', 'utf8');
show('waitFor', t, 'waitFor<T', 300, 2600);
t = fs.readFileSync('src/core/plugin/capability.ts', 'utf8');
console.log('\n=== capability.ts ===\n' + t);

t = fs.readFileSync(path.join(base, 'syntax/lib/tokens.js'), 'utf8');
show('syntax TOKEN_TYPES', t, 'TOKEN_TYPES', 200, 700);

t = fs.readFileSync(path.join(base, 'editor/lib/workspace.js'), 'utf8');
console.log('\n=== autosave ===');
for (const m of t.matchAll(/autosave/g)) {
  // only lines
  break;
}
t.split(/\r?\n/).forEach((s, i) => {
  if (/autosave/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 140));
});

t = fs.readFileSync(path.join(base, 'image_viewer/index.js'), 'utf8');
show('image formats', t, 'FORMATS', 200, 800);
for (const m of t.matchAll(/MAX_[A-Z_]+|32 \* 1024|image\.(open|openAsText|formats)/g)) {
  console.log('image token:', m[0]);
}
t.split(/\r?\n/).forEach((s, i) => {
  if (/MAX|МБ|Js|Svg|formats|const EXT/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 140));
});

console.log('\n=== env usage by other plugins ===');
for (const f of fs.readdirSync(base)) {
  const dir = path.join(base, f);
  if (!fs.statSync(dir).isDirectory()) continue;
  const files = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (n.endsWith('.js')) files.push(p);
    }
  };
  walk(dir);
  for (const file of files) {
    const s = fs.readFileSync(file, 'utf8');
    for (const m of s.matchAll(/env\.(?:envFor|activate|create|open)|environment:changed|env\.list|env\.tools/g)) {
      const lineNo = s.slice(0, m.index).split('\n').length;
      const line = s.split(/\r?\n/)[lineNo - 1].trim().slice(0, 150);
      if (!file.includes('environments')) console.log(file, lineNo + ': ' + line);
    }
  }
}

t = fs.readFileSync(path.join(base, 'history/index.js'), 'utf8');
console.log('\n=== history app:log / log ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/app:log|onDidLog|core\.log|MAX_ROWS|lifecycle\.|history\.undo/.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 160));
});

t = fs.readFileSync('src-tauri/src/plugins/install.rs', 'utf8');
console.log('\n=== zip limits ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/const .*: (u64|usize)|MAX_|МБ|5000|64|256|manifest/i.test(s) && /const|МБ|макс/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 170));
});

t = fs.readFileSync(path.join(base, 'lsp/index.js'), 'utf8');
show('lsp:transition payload', t, "emit('lsp:transition'", 800, 500);

console.log('\n=== src-tauri/src tree ===');
const walkTree = (d, depth) => {
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    if (fs.statSync(p).isDirectory()) {
      console.log(' '.repeat(depth) + n + '/');
      walkTree(p, depth + 2);
    } else console.log(' '.repeat(depth) + n);
  }
};
walkTree('src-tauri/src', 0);

t = fs.readFileSync(path.join(base, 'editor/lib/code-map.js'), 'utf8');
console.log('\n=== code-map ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/4000|width|52|thin|skip|WIDTH|step/i.test(s) && /const|=/.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 140));
});
const edcss = fs.readFileSync(path.join(base, 'editor/style.css'), 'utf8');
edcss.split(/\r?\n/).forEach((s, i) => {
  if (/code-map|52px|minimap/i.test(s)) console.log('css ' + (i + 1) + ': ' + s.trim().slice(0, 160));
});

t = fs.readFileSync('src/core/ui/slot.ts', 'utf8');
console.log('\n=== notify default ===');
show('notify', t, 'notify(', 800, 900);
console.log('\n=== mount scroll default ===');
show('mountSlot', t, 'mountSlot(', 200, 1500);

const inst = fs.readFileSync(path.join(base, 'terminal/index.js'), 'utf8');
console.log('\n=== terminal shell/env ===');
for (const m of inst.matchAll(/envFor|env\b|setShell|cwd/g)) {
  const pos = m.index;
  const lineNo = inst.slice(0, pos).split('\n').length;
  if (/envFor|setShell|cwd:/.test(inst.split(/\r?\n/)[lineNo - 1])) console.log(lineNo + ': ' + inst.split(/\r?\n/)[lineNo - 1].trim().slice(0, 150));
}

t = fs.readFileSync(path.join(base, 'plugins-manager/index.js'), 'utf8');
console.log('\n=== plugins-manager commands/help ===');
t.split(/\r?\n/).forEach((s, i) => {
  if (/register\(|manifest|group-|plugins\.rescan|activeTab|STORAGE/i.test(s)) console.log(i + 1 + ': ' + s.trim().slice(0, 150));
});
