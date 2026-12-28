// Временный скрипт: точечные проверки перед справочником.
const fs = require('fs');
let t = fs.readFileSync('src/core/keybinding-keys.ts', 'utf8');
console.log('mod support in keybinding-keys:', /'mod'|\bmod\b/.test(t));
console.log(t.slice(t.indexOf('export function eventKeys'), t.indexOf('export function eventKeys') + 1400));

t = fs.readFileSync('src/core/plugin/capabilities.ts', 'utf8');
console.log('\nEditorApi has openView:', t.includes('openView'));
console.log('EditorApi has isViewOpen:', t.includes('isViewOpen'));
const mi = t.indexOf('export interface MenuItemSpec');
console.log(t.slice(mi, mi + 900));

console.log('\nMenuItemSpec JSDoc in menubar (data/dynamicSubmenu):', /data\?: unknown/.test(fs.readFileSync('src-tauri/resources/plugins/menubar/index.js', 'utf8')));

t = fs.readFileSync('src-tauri/resources/plugins/menubar/index.js', 'utf8');
console.log('\nappend menu item uses data:', /spec\.data/.test(t));
console.log('formatKeys platform isMac:', /isMac/.test(t));

t = fs.readFileSync('src/core/ui/slot.ts', 'utf8');
const ci = t.indexOf('slot(pluginId');
console.log('\nslot signature:', t.slice(ci, ci + 500));
console.log('slot classes:', /plugin-\$\{pluginId\}/.test(t), /dataset\.pluginId = pluginId/.test(t));
console.log('Mount options:', t.slice(t.indexOf('mountSlot(pluginId'), t.indexOf('mountSlot(pluginId') + 1700));

t = fs.readFileSync('src/core/plugin/io.ts', 'utf8');
console.log('\nio.ts:\n' + t);

t = fs.readFileSync('src/core/plugin/api.ts', 'utf8');
const ki = t.indexOf('PluginKeybindingsApi');
console.log(t.slice(ki, ki + 400));

console.log('\nDefault keybindings explorer focus?');
console.log(/explorer:focus/.test(fs.readFileSync('src-tauri/resources/plugins/explorer/index.js', 'utf8')));

t = fs.readFileSync('src-tauri/resources/plugins/editor/index.js', 'utf8');
console.log('editor capsule commands: ', (t.match(/'editor\.[a-z]+'/g) || []).join(', '));
