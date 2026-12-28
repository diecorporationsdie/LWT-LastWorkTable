// Временный скрипт (не коммитить): обновить счётчики тестов в документации.
const fs = require('fs');
const files = ['ReadMe.md', 'readme/README.md', 'readme/build.md', 'readme/api-audit.md'];
for (const f of files) {
  let t = fs.readFileSync(f, 'utf8');
  const before = t;
  t = t.replace(/354 теста/g, '358 тестов');
  t = t.replace(/\(354 тест/g, '(358 тест');
  if (t !== before) {
    fs.writeFileSync(f, t, 'utf8');
    console.log('updated', f);
  }
}
