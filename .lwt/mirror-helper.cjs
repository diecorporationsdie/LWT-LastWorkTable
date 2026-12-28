// Временный скрипт (не коммитить): зеркало корневого ReadMe.md в readme/README.md.
// Ссылки в readme/README.md — относительно readme/: без префикса readme/ у
// меток и целей, showcase — ../tests/..., LICENSE — ../LICENSE.
const fs = require('fs');
const cp = require('child_process');

let r = fs.readFileSync('ReadMe.md', 'utf8');
// Метки и цели, начинающиеся с readme/, — от корня; в зеркале они локальные.
r = r.replace(/\]\(readme\//g, '](');
r = r.replace(/\[readme\/([^\]]+)\]\(/g, '[$1](');
// Ссылка на витрину и лицензию лежат выше каталога readme/.
r = r.replace(
  /\[`tests\/browser\/showcase\.ts`\]\(tests\/browser\/showcase\.ts\)/g,
  '[`../tests/browser/showcase.ts`](../tests/browser/showcase.ts)',
);
r = r.replace(/\]\(LICENSE\)/g, '](../LICENSE)');
fs.writeFileSync('readme/README.md', r, 'utf8');

const back = fs.readFileSync('readme/README.md', 'utf8');
console.log('root len', fs.statSync('ReadMe.md').size, 'has 1.0.1', back.includes('1.0.1'));
console.log('mirror len', back.length);

// Сверка структуры: каждая строка зеркала должна совпадать с корневой после
// обратной замены ссылок (кроме оговорённых showcase/LICENSE).
const rootLines = fs.readFileSync('ReadMe.md', 'utf8').split(/\r?\n/);
const mirLines = back.split(/\r?\n/);
let bad = 0;
for (let i = 0; i < Math.max(rootLines.length, mirLines.length); i++) {
  const a = (rootLines[i] ?? '').replace(/\]\(readme\//g, '](').replace(/\[readme\//g, '[');
  const b = (mirLines[i] ?? '')
    .replace(/\]\(\.\.\/tests\/browser\/showcase\.ts\)/g, '](tests/browser/showcase.ts)')
    .replace(/\[`\.\.\/tests\/browser\/showcase\.ts`\]/g, '[`tests/browser/showcase.ts`]')
    .replace(/\]\(\.\.\/LICENSE\)/g, '](LICENSE)');
  if (a !== b) {
    bad++;
    if (bad <= 8) console.log('DIFF', i + 1, '\n  root:', a.slice(0, 150), '\n  mir :', b.slice(0, 150));
  }
}
console.log('structural diffs:', bad);

// Сравнение со старой парой HEAD: правила должны давать ту же разницу.
const oldRoot = cp.execFileSync('git', ['show', 'HEAD:ReadMe.md']).toString();
const oldMirror = cp.execFileSync('git', ['show', 'HEAD:readme/README.md']).toString();
let derived = oldRoot
  .replace(/\]\(readme\//g, '](')
  .replace(/\[readme\/([^\]]+)\]\(/g, '[$1](')
  .replace(
    /\[`tests\/browser\/showcase\.ts`\]\(tests\/browser\/showcase\.ts\)/g,
    '[`../tests/browser/showcase.ts`](../tests/browser/showcase.ts)',
  )
  .replace(/\]\(LICENSE\)/g, '](../LICENSE)');
console.log(
  'rules reproduce old mirror:',
  derived.replace(/\r\n/g, '\n') === oldMirror.replace(/\r\n/g, '\n'),
);
if (derived.replace(/\r\n/g, '\n') !== oldMirror.replace(/\r\n/g, '\n')) {
  const d = derived.split(/\r?\n/);
  const o = oldMirror.split(/\r?\n/);
  let shown = 0;
  for (let i = 0; i < Math.max(d.length, o.length) && shown < 8; i++) {
    if (d[i] !== o[i]) {
      shown++;
      console.log('OLD DIFF', i + 1, '\n  derived:', (d[i] ?? '').slice(0, 150), '\n  old    :', (o[i] ?? '').slice(0, 150));
    }
  }
}
