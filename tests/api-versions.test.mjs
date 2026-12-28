/**
 * Инвариант версионирования (аудит, задача 5).
 *
 * Манифест `provides[].version` — это то, по чему ЯДРО проверяет `requires`
 * соседей. А `api.version` внутри плагина — то, что видит потребитель.
 * Раньше они расходились: манифест обещал `editor.api@1.3.0`, а объект
 * отдавал `version: '1.1.0'`. Потребитель, проверивший `api.version`,
 * принимал неверное решение.
 *
 * Тест простой и намеренно текстовый: для каждого плагина с `provides`
 * в `plugin.json` в его entry-файле должен быть литерал
 * `version: '<версия из манифеста>'`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { bundledPluginsDir } from './harness.mjs';

const pluginsDir = bundledPluginsDir();

/** @returns {Promise<Array<{ id: string; version: string; entry: string; files: string[]; manifests: any[] }>>} */
async function providedCapabilities() {
  const dirs = await readdir(pluginsDir, { withFileTypes: true });
  const out = [];
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const root = join(pluginsDir, dir.name);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(root, 'plugin.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!Array.isArray(manifest.provides) || manifest.provides.length === 0) continue;
    const entry = await readFile(join(root, manifest.entry ?? 'index.js'), 'utf8');
    out.push({ id: manifest.id, version: manifest.version, entry, provides: manifest.provides });
  }
  return out;
}

test('api-версии: api.version в коде совпадает с provides[].version манифеста', async () => {
  const list = await providedCapabilities();
  assert.ok(list.length >= 5, `нашлось только ${list.length} плагинов с provides`);
  for (const plugin of list) {
    for (const decl of plugin.provides) {
      const literal = new RegExp(`version:\\s*['"]${decl.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`);
      assert.ok(
        literal.test(plugin.entry),
        `плагин ${plugin.id} обещает ${decl.id}@${decl.version}, но в коде нет version: '${decl.version}'`,
      );
    }
  }
});

test('api-версии: манифест плагина не старше своего API (SemVer)', async () => {
  const list = await providedCapabilities();
  for (const plugin of list) {
    for (const decl of plugin.provides) {
      const [maj, min, pat] = plugin.version.split('.').map(Number);
      const [dmaj, dmin, dpat] = decl.version.split('.').map(Number);
      const pluginCmp = maj * 1_000_000 + min * 1_000 + (pat || 0);
      const apiCmp = dmaj * 1_000_000 + dmin * 1_000 + (dpat || 0);
      assert.ok(
        pluginCmp >= apiCmp,
        `плагин ${plugin.id}@${plugin.version} публикует ${decl.id}@${decl.version} — API новее плагина`,
      );
    }
  }
});
