// Временный скрипт (не коммитить): сводка по манифестам плагинов.
const fs = require('fs');
const path = require('path');
const base = 'src-tauri/resources/plugins';
for (const id of fs.readdirSync(base).sort()) {
  const f = path.join(base, id, 'plugin.json');
  if (!fs.existsSync(f)) continue;
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  console.log(
    [
      m.id,
      'v' + m.version,
      'name=' + m.name,
      'provides=' + (m.provides || []).map((p) => p.id + '@' + p.version).join(','),
      'requires=' + (m.requires || []).map((r) => r.id).join(','),
      'outputs=' + (m.outputs || []).map((o) => o.id).join(','),
      'desc=' + m.description,
    ].join(' | '),
  );
}
