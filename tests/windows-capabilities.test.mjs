/**
 * Регрессия: второе окно IDE (повторный запуск) не должно зависать.
 *
 * `tauri-plugin-single-instance` при повторном запуске не стартует второй
 * процесс, а создаёт в первом процессе НОВОЕ окно с меткой `main-2`
 * (`shell::open_window`, `WindowCounter::next_label`). Права Tauri выдаются
 * по метке окна: в `capabilities/default.json` был список `["main"]`, и новое
 * окно не получало ни одного разрешения. В нём не работали кнопки заголовка,
 * перетаскивание и resize, не поднимались события бэкенда (логи, горячая
 * перезагрузка), а вызовы `invoke` из плагинов отклонялись — окно выглядело
 * зависшим, хотя процесс был жив.
 *
 * Тест проверяет конфигурацию, по которой Tauri раздаёт права: первое окно
 * и окно повторного запуска должны попадать в одну capability.
 *
 * Запуск: `node --test tests/windows-capabilities.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauriDir = join(root, 'src-tauri');

/** Простой glob-матчер для меток окна: `*` — любая последовательность. */
function matchesLabel(pattern, label) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(label);
}

test('окна: capability покрывает и главное окно, и окно повторного запуска (main-2)', () => {
  const config = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8'));
  const capability = JSON.parse(
    readFileSync(join(tauriDir, 'capabilities', 'default.json'), 'utf8'),
  );

  const firstLabel = config.app.windows[0].label;
  // Второе окно создаёт `shell::open_window`: метка из `WindowCounter` —
  // `main-2`, `main-3`… Проверяем именно те метки, которые реально бывают.
  const labels = [firstLabel, 'main-2', 'main-3'];

  assert.ok(
    Array.isArray(capability.windows) && capability.windows.length > 0,
    'у capability должен быть список окон',
  );
  for (const label of labels) {
    assert.ok(
      capability.windows.some((pattern) => matchesLabel(pattern, label)),
      `окно «${label}» не попадает ни под одну маску capability: ${JSON.stringify(capability.windows)}`,
    );
  }
});

test('окна: у capability есть права кнопок заголовка и перетаскивания', () => {
  const capability = JSON.parse(
    readFileSync(join(tauriDir, 'capabilities', 'default.json'), 'utf8'),
  );
  const needed = [
    'core:window:allow-minimize',
    'core:window:allow-toggle-maximize',
    'core:window:allow-close',
    'core:window:allow-start-dragging',
  ];
  for (const permission of needed) {
    assert.ok(
      capability.permissions.includes(permission),
      `нет разрешения ${permission}`,
    );
  }
  // Без `core:default` не работают invoke-команды и события бэкенда:
  // именно из-за их отказа второе окно выглядело мёртвым.
  assert.ok(capability.permissions.includes('core:default'), 'нет core:default');
});
