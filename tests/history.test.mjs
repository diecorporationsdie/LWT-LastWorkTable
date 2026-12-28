/**
 * Тесты плагина history: лента событий (MMO-чат) + чистые функции формата.
 *
 * В Node нет настоящего DOM (его подменяет harness), поэтому здесь:
 *   - чистые нормализаторы (`lib/format.js`, `lib/entries.js`): типы/классы,
 *     время, буфер, преобразование прогресса/LSP/логов;
 *   - контракт плагина через harness: строки появляются и изолированы,
 *     кольцевой буфер ограничен, dispose снимает ВСЕ подписки (шина событий
 *     и ProgressService — проверяется по listenerCount).
 * Отрисовка панели, цвета и автоскролл проверяются в tests/browser/plugins.html.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { bundledPluginsDir, loadPlugin } from './harness.mjs';
import { ProgressService } from '../src/core/services/progress.ts';
import { RingBuffer, formatTime, rowClassFor, sanitizeText, typeForLevel } from '../src-tauri/resources/plugins/history/lib/format.js';
import {
  logLineToRow,
  logToRow,
  lspTransitionToRow,
  pluginEventToRow,
  progressToRow,
  shortPlugin,
} from '../src-tauri/resources/plugins/history/lib/entries.js';

const plugins = bundledPluginsDir();

/** Загрузить history на настоящей шине прогресса и событиях harness. */
async function startHistory() {
  const progress = new ProgressService();
  const plugin = await loadPlugin(join(plugins, 'history'), { progress });
  await plugin.activate();
  return { plugin, progress };
}

test('history-формат: типы и классы строк', () => {
  assert.equal(typeForLevel('info'), 'info');
  assert.equal(typeForLevel('WARN'), 'warn');
  assert.equal(typeForLevel('error'), 'error');
  assert.equal(typeForLevel('trace'), 'debug');
  assert.equal(typeForLevel('success'), 'success');
  assert.equal(typeForLevel('что-то'), 'info');
  assert.equal(rowClassFor('error'), 'history-row--error');
  assert.equal(rowClassFor('info'), 'history-row--info');
  assert.equal(rowClassFor('unknown'), 'history-row--info');
});

test('history-формат: время, очистка текста и escape', () => {
  assert.equal(formatTime('2026-12-28T10:15:30.123Z'), '10:15:30');
  assert.equal(formatTime('10:15:30.123'), '10:15:30');
  assert.equal(formatTime('мусор'), '--:--:--');
  assert.equal(sanitizeText(' a\u0000b\r\nc '), 'ab\nc');
  assert.equal(sanitizeText('x'.repeat(20), 10), `${'x'.repeat(10)}…`);
});

test('history-буфер: RingBuffer ограничен и вытесняет старые строки', () => {
  const ring = new RingBuffer(3);
  for (let i = 1; i <= 5; i++) ring.push({ seq: i });
  assert.equal(ring.size, 3);
  assert.deepEqual(ring.toArray().map((r) => r.seq), [3, 4, 5]);
  assert.equal(ring.removeWhere((r) => r.seq === 4), 1);
  assert.deepEqual(ring.toArray().map((r) => r.seq), [3, 5]);
  ring.clear();
  assert.equal(ring.size, 0);
});

test('history-формат: прогресс → success при done и error при fail', () => {
  const done = progressToRow({
    type: 'done',
    entry: { owner: 'plugin:explorer', label: 'Обновление дерева', elapsedMs: 1234 },
  });
  assert.equal(done.type, 'success');
  assert.equal(done.plugin, 'explorer');
  assert.match(done.text, /Обновление дерева.*завершено/);

  const failed = progressToRow({
    type: 'update',
    entry: { owner: 'plugin:lsp', label: 'Запуск LSP: rust', state: 'failed', error: 'нет программы' },
  });
  assert.equal(failed.type, 'error');
  assert.equal(failed.plugin, 'lsp');
  assert.match(failed.text, /нет программы/);

  // Старт и пульс в ленту не пишутся: иначе чат засоряется секундомером.
  assert.equal(progressToRow({ type: 'start', entry: { owner: 'core', label: 'x' } }), null);
  assert.equal(progressToRow({ type: 'update', entry: { owner: 'core', label: 'x', state: 'running' } }), null);
});

test('history-формат: записи лога и app:log → строки с типами', () => {
  const row = logToRow({ level: 'warn', source: 'plugin:explorer', message: 'каталог недоступен', time: '10:15:30.123' });
  assert.equal(row.type, 'warn');
  assert.equal(row.plugin, 'explorer');
  assert.equal(row.text, 'каталог недоступен');
  assert.equal(row.time, '10:15:30');
  assert.equal(logToRow({ level: 'info', source: 'backend', message: '' }), null);

  const backend = logLineToRow('2026-12-28T10:00:00.123 ERROR [aroma::fs] диск недоступен');
  assert.equal(backend.type, 'error');
  assert.equal(backend.plugin, 'aroma::fs');
  assert.equal(backend.text, 'диск недоступен');
  assert.equal(backend.time, '10:00:00');
  assert.equal(logLineToRow('   '), null);
});

test('history-формат: переход LSP и событие плагина', () => {
  const ready = lspTransitionToRow({ languageId: 'rust', status: 'ready', pid: 4242 });
  assert.equal(ready.type, 'info');
  assert.match(ready.text, /rust.*ready.*pid 4242/);
  const error = lspTransitionToRow({ languageId: 'rust', status: 'error', error: 'упал' });
  assert.equal(error.type, 'error');
  assert.ok(logLineToRow('2026-12-28T10:00:00.123 INFO [x] y'));

  const started = pluginEventToRow('plugin:activated', { id: 'lsp', version: '1.1.0' });
  assert.equal(started.type, 'success');
  assert.match(started.text, /lsp.*1\.1\.0/);
  assert.equal(pluginEventToRow('plugin:failed', { id: 'x', error: 'boom' }).type, 'error');
  assert.equal(pluginEventToRow('plugin:deactivated', { id: 'x' }).type, 'info');
  assert.equal(shortPlugin('plugin:explorer'), 'explorer');
  assert.equal(shortPlugin('core'), 'core');
});

test('history: progress.begin/done добавляет строку, fail — error', async () => {
  const { plugin, progress } = await startHistory();
  try {
    const handle = progress.begin('plugin:explorer', 'Обновление дерева');
    handle.done();
    const failed = progress.begin('plugin:lsp', 'Запуск LSP: rust');
    failed.fail(new Error('не найдена программа'));

    const rows = await plugin.ctx.commands.execute('lifecycle.rows');
    assert.ok(rows.some((r) => r.type === 'success' && /Обновление дерева/.test(r.text)));
    assert.ok(rows.some((r) => r.type === 'error' && /Запуск LSP: rust/.test(r.text) && /не найдена программа/.test(r.text)));
  } finally {
    await plugin.deactivate();
    progress.dispose();
  }
});

test('history: события app:log и lsp:transition попадают в ленту', async () => {
  const { plugin, progress } = await startHistory();
  try {
    plugin.ctx.events.emit('app:log', { level: 'error', target: 'backend', message: 'диск недоступен' });
    plugin.ctx.events.emit('app:log', { level: 'warn', target: 'backend', message: 'медленно' });
    plugin.ctx.events.emit('lsp:transition', { languageId: 'rust', status: 'ready', pid: 77 });
    const rows = await plugin.ctx.commands.execute('lifecycle.rows');
    assert.ok(rows.some((r) => r.type === 'error' && r.text === 'диск недоступен'));
    assert.ok(rows.some((r) => r.type === 'warn' && r.text === 'медленно'));
    assert.ok(rows.some((r) => r.plugin === 'lsp' && /rust.*ready/.test(r.text)));
  } finally {
    await plugin.deactivate();
    progress.dispose();
  }
});

test('history: кольцевой буфер ограничен (2000 строк)', async () => {
  const { plugin, progress } = await startHistory();
  try {
    for (let i = 0; i < 2100; i++) {
      plugin.ctx.events.emit('app:log', { level: 'debug', target: 'stress', message: `строка ${i}` });
    }
    const stats = await plugin.ctx.commands.execute('lifecycle.stats');
    assert.equal(stats.capacity, 2000);
    assert.equal(stats.rows, 2000);
    const rows = await plugin.ctx.commands.execute('lifecycle.rows');
    assert.ok(rows.some((r) => r.text === 'строка 2099'), 'последняя строка осталась');
    assert.ok(!rows.some((r) => r.text === 'строка 0'), 'первые строки вытеснены');
  } finally {
    await plugin.deactivate();
    progress.dispose();
  }
});

test('history: пауза — команда, очистка — команда', async () => {
  const { plugin, progress } = await startHistory();
  try {
    plugin.ctx.events.emit('app:log', { level: 'info', target: 't', message: 'a' });
    assert.equal(await plugin.ctx.commands.execute('lifecycle.pause', true), true);
    await plugin.ctx.commands.execute('lifecycle.clear');
    const stats = await plugin.ctx.commands.execute('lifecycle.stats');
    assert.equal(stats.rows, 0);
    assert.equal(stats.paused, true);
  } finally {
    await plugin.deactivate();
    progress.dispose();
  }
});

test('history: dispose снимает ВСЕ подписки (шина событий и ProgressService)', async () => {
  const progress = new ProgressService();
  const events = new (await import('./harness.mjs')).FakeEvents();
  const plugin = await loadPlugin(join(plugins, 'history'), { progress, events });
  await plugin.activate();
  assert.equal(progress.listenerCount(), 1, 'history подписан на прогресс');
  const watched = ['app:log', 'lsp:transition', 'plugin:activated', 'plugin:failed', 'plugin:deactivated'];
  for (const name of watched) {
    assert.ok(events.listenerCount(name) >= 1, `history подписан на ${name}`);
  }

  await plugin.deactivate();
  assert.equal(progress.listenerCount(), 0, 'после dispose подписка на прогресс снята');
  for (const name of watched) {
    assert.equal(events.listenerCount(name), 0, `после dispose подписка на ${name} снята`);
  }
  progress.dispose();
});

test('history: падение подписчика (битый payload) не роняет шину и ленту', async () => {
  const { plugin, progress } = await startHistory();
  try {
    // Битые данные на входе событий не должны бросать из обработчика.
    assert.doesNotThrow(() => {
      plugin.ctx.events.emit('app:log', null);
      plugin.ctx.events.emit('lsp:transition', { nonsense: true });
      plugin.ctx.events.emit('plugin:activated', {});
    });
    // Шина продолжает работать: следующее событие доходит.
    plugin.ctx.events.emit('app:log', { level: 'info', target: 't', message: 'после битых' });
    const rows = await plugin.ctx.commands.execute('lifecycle.rows');
    assert.ok(rows.some((r) => r.text === 'после битых'));
  } finally {
    await plugin.deactivate();
    progress.dispose();
  }
});
