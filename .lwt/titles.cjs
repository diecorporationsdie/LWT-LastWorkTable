// Временный скрипт: названия тестов для описания гарантий.
const fs = require('fs');
for (const f of ['core-invariants', 'keybindings', 'progress', 'history', 'loader', 'modules', 'api-versions', 'windows-capabilities', 'editor-restore', 'startup']) {
  const t = fs.readFileSync('tests/' + f + '.test.mjs', 'utf8');
  console.log('\n## ' + f);
  for (const line of t.split(/\r?\n/)) {
    const m = /^\s*(?:test|it)\(\s*(['"`])(.*?)\1/.exec(line);
    if (m) console.log(' - ' + m[2]);
  }
}
