// Временный скрипт (не коммитить): A/B для бага меню «Недавние проекты».
//   node .lwt/ab-menubar.cjs save      — сохранить исправленный файл
//   node .lwt/ab-menubar.cjs broken    — временно вернуть старые условия
//   node .lwt/ab-menubar.cjs restore   — вернуть исправленный файл
const fs = require('fs');
const target = 'src-tauri/resources/plugins/menubar/index.js';
const backup = '.lwt/menubar.fixed.js';
const mode = process.argv[2];
if (mode === 'save') {
  fs.copyFileSync(target, backup);
  console.log('saved', fs.statSync(backup).size);
} else if (mode === 'broken') {
  let t = fs.readFileSync(backup, 'utf8');
  const before = t;
  t = t.replace('const hasSubmenu = Boolean(this.#spec.submenu || this.#spec.dynamicSubmenu);\n    if (hasSubmenu) btn.setAttribute', "if (this.#spec.submenu) btn.setAttribute");
  t = t.replace('if (hasSubmenu) {\n      const arrow', 'if (this.#spec.submenu) {\n      const arrow');
  if (t === before) throw new Error('не удалось вернуть старые условия');
  fs.writeFileSync(target, t, 'utf8');
  console.log('broken applied, has dynamic check:', /hasSubmenu/.test(t));
} else if (mode === 'restore') {
  fs.copyFileSync(backup, target);
  const t = fs.readFileSync(target, 'utf8');
  console.log('restored, hasSubmenu present:', t.includes('hasSubmenu'), 'len', t.length);
} else {
  throw new Error('нужен режим save | broken | restore');
}
