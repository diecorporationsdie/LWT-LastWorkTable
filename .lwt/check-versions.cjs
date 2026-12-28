// Временный скрипт: версии и куски env-плагина.
const fs = require('fs');
const lock = fs.readFileSync('src-tauri/Cargo.lock', 'utf8').split(/\r?\n/);
for (const n of ['tauri', 'tauri-plugin-single-instance', 'tauri-plugin-dialog', 'notify']) {
  const i = lock.indexOf('name = "' + n + '"');
  console.log(n, lock[i + 1]);
}
const t = fs.readFileSync('src-tauri/resources/plugins/environments/index.js', 'utf8');
for (const n of ['env.create', 'env.addTool', 'env.envFor', 'env.activate']) {
  const i = t.indexOf("register('" + n + "'");
  console.log('\n---', n, '---\n', t.slice(i, i + 1300));
}
