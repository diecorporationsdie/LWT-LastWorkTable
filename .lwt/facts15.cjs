// Временный скрипт: проверки контрактов для новых документов.
const fs = require('fs');
const path = require('path');

function show(title, file, needle, before, after) {
  console.log('\n=== ' + title + ' ===');
  const t = fs.readFileSync(file, 'utf8');
  const i = t.indexOf(needle);
  if (i < 0) { console.log('NOT FOUND ' + needle); return; }
  console.log(t.slice(Math.max(0, i - (before ?? 0)), i + (after ?? 800)));
}

show('assertRequirements', 'src/core/plugin/host.ts', 'assertRequirements', 100, 1800);
show('activateAll', 'src/core/plugin/host.ts', 'async activateAll', 0, 1600);
show('cascadeDependents', 'src/core/plugin/host.ts', 'cascadeDependents', 0, 1400);
show('reload', 'src/core/plugin/host.ts', 'async reload(', 0, 1200);

console.log('\n=== manifest fields (Rust RawManifest) ===');
let t = fs.readFileSync('src-tauri/src/plugins/mod.rs', 'utf8');
let i = t.indexOf('struct RawManifest');
console.log(t.slice(i, i + 2200));

console.log('\n=== manifest validation errors ===');
t.split(/\r?\n/).forEach((s, n) => {
  if (/Err\(format!\(/.test(s) || /return Err\(/.test(s)) console.log((n + 1) + ': ' + s.trim().slice(0, 170));
});

console.log('\n=== plugins-manager activateGroup ===');
t = fs.readFileSync('src-tauri/resources/plugins/plugins-manager/index.js', 'utf8');
i = t.indexOf('async function activateGroup');
console.log(t.slice(i - 200, i + 2400));
