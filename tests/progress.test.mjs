/**
 * Тесты шины прогресса (ProgressService) — тонкого сервиса ядра.
 *
 * Контракт, который проверяем:
 *
 * - `begin(label)` → handle; `update(0…1)` зажимает значение, `done()` убирает
 *   операцию из списка, `fail(err)` оставляет её красной до `dismiss(id)`;
 * - повторные `done()/fail()/dispose()` — no-op: плагин кладёт handle в
 *   `ctx.subscriptions` как страховку, и выгрузка после явного `done()` не
 *   должна превращать успех в ошибку;
 * - падение одного подписчика (синхронного или асинхронного) изолировано:
 *   остальные получают событие, сервис продолжает работать;
 * - `runWithProgress` показывает операцию только после порога `delayMs` и
 *   пробрасывает ошибку задачи, закрывая операцию как failed.
 *
 * Ядро не знает про установку плагинов или LSP — здесь только шина.
 *
 * Запуск: `node --test tests/progress.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ProgressService,
  runWithProgress,
  withSearchProgress,
} from '../src/core/services/progress.ts';

/** Собрать события подписчика. */
function listen(progress) {
  const events = [];
  const sub = progress.onDidChange((event) => events.push(event));
  return { events, sub };
}

test('progress: begin добавляет активную операцию с владельцем и подписью', () => {
  const progress = new ProgressService();
  try {
    const handle = progress.begin('plugin:explorer', 'Обновление дерева');
    const list = progress.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].owner, 'plugin:explorer');
    assert.equal(list[0].label, 'Обновление дерева');
    assert.equal(list[0].state, 'running');
    assert.equal(list[0].progress, null);
    assert.equal(list[0].id, handle.id);
    handle.done();
  } finally {
    progress.dispose();
  }
});

test('progress: begin эмитит start, а done — done и убирает операцию', () => {
  const progress = new ProgressService();
  try {
    const { events } = listen(progress);
    const handle = progress.begin('plugin:lsp', 'Запуск LSP');
    assert.deepEqual(events.map((e) => e.type), ['start']);

    handle.update(0.4);
    assert.equal(events.at(-1).type, 'update');
    assert.equal(events.at(-1).entry.progress, 0.4);
    assert.equal(progress.list()[0].progress, 0.4);

    handle.done();
    assert.equal(events.at(-1).type, 'done');
    assert.equal(events.at(-1).entry.progress, 1);
    assert.equal(progress.list().length, 0, 'успешная операция уходит из списка');
  } finally {
    progress.dispose();
  }
});

test('progress: update зажимает прогресс в 0…1 и принимает null', () => {
  const progress = new ProgressService();
  try {
    const handle = progress.begin('core', 'Долгая задача');
    handle.update(-5);
    assert.equal(progress.list()[0].progress, 0);
    handle.update(42);
    assert.equal(progress.list()[0].progress, 1);
    handle.update(null);
    assert.equal(progress.list()[0].progress, null);
    handle.update(Number.NaN);
    assert.equal(progress.list()[0].progress, null, 'NaN не должен портить шкалу');
    handle.done();
  } finally {
    progress.dispose();
  }
});

test('progress: fail оставляет запись красной с текстом ошибки до dismiss', async () => {
  const progress = new ProgressService();
  try {
    const { events } = listen(progress);
    const handle = progress.begin('plugin:lsp', 'Перезапуск LSP');
    handle.fail(new Error('не найден rust-analyzer'));

    const list = progress.list();
    assert.equal(list.length, 1, 'ошибка остаётся видимой');
    assert.equal(list[0].state, 'failed');
    assert.equal(list[0].error, 'не найден rust-analyzer');
    assert.equal(events.at(-1).type, 'update');
    assert.equal(events.at(-1).entry.state, 'failed');

    // Повторный fail/done после ошибки не должен «потерять» ошибку.
    handle.done();
    assert.equal(progress.list()[0].state, 'failed');

    await progress.dismiss(handle.id);
    assert.equal(progress.list().length, 0);
    assert.equal(events.at(-1).type, 'dismiss');
  } finally {
    progress.dispose();
  }
});

test('progress: dismiss успешной или чужой операции — no-op', async () => {
  const progress = new ProgressService();
  try {
    const handle = progress.begin('core', 'Работа');
    await progress.dismiss(handle.id);
    assert.equal(progress.list().length, 1, 'активную операцию dismiss не трогает');
    await progress.dismiss(99999);
    assert.equal(progress.list().length, 1);
    handle.done();
  } finally {
    progress.dispose();
  }
});

test('progress: dispose handle закрывает операцию успехом (страховка ctx.subscriptions)', () => {
  const progress = new ProgressService();
  try {
    const handle = progress.begin('plugin:x', 'Операция');
    handle.dispose();
    assert.equal(progress.list().length, 0);
    // повторный dispose после выгрузки плагина безопасен
    assert.doesNotThrow(() => handle.dispose());
  } finally {
    progress.dispose();
  }
});

test('progress: падение синхронного подписчика не ломает остальных', () => {
  const errors = [];
  const progress = new ProgressService((e) => errors.push(e));
  try {
    const seen = [];
    progress.onDidChange((event) => {
      if (event.type === 'start') throw new Error('подписчик сломан');
    });
    progress.onDidChange((event) => seen.push(event.type));

    const handle = progress.begin('core', 'Тест');
    assert.deepEqual(seen, ['start'], 'второй подписчик получил событие');
    assert.equal(errors.length, 1, 'ошибка первого подписчика изолирована и передана');
    assert.equal(errors[0].message, 'подписчик сломан');
    handle.done();
    assert.equal(seen.at(-1), 'done', 'сервис продолжает работать');
  } finally {
    progress.dispose();
  }
});

test('progress: падение асинхронного подписчика изолировано', async () => {
  const errors = [];
  const progress = new ProgressService((e) => errors.push(e));
  try {
    const seen = [];
    const asyncListener = async () => {
      throw new Error('async подписчик сломан');
    };
    progress.onDidChange((event) => asyncListener(event));
    progress.onDidChange((event) => seen.push(event.type));

    const handle = progress.begin('core', 'Тест');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(seen, ['start']);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, 'async подписчик сломан');
    assert.deepEqual(progress.list().length, 1, 'сервис жив после падения async');
    handle.done();
  } finally {
    progress.dispose();
  }
});

test('progress: отписанный подписчик больше не получает событий', () => {
  const progress = new ProgressService();
  try {
    const seen = [];
    const sub = progress.onDidChange((event) => seen.push(event.type));
    const handle = progress.begin('core', 'Тест');
    sub.dispose();
    handle.done();
    assert.deepEqual(seen, ['start']);
  } finally {
    progress.dispose();
  }
});

test('progress: listenerCount показывает подписчиков, dispose подписки уменьшает', () => {
  const progress = new ProgressService();
  try {
    assert.equal(progress.listenerCount(), 0);
    const sub = progress.onDidChange(() => {});
    assert.equal(progress.listenerCount(), 1);
    sub.dispose();
    assert.equal(progress.listenerCount(), 0);
  } finally {
    progress.dispose();
  }
});

test('progress: dispose сервиса снимает всё и не роняет повторные вызовы', () => {
  const progress = new ProgressService();
  const { events } = listen(progress);
  const handle = progress.begin('core', 'Тест');
  progress.dispose();
  assert.equal(progress.list().length, 0);
  assert.doesNotThrow(() => handle.update(0.5));
  assert.doesNotThrow(() => handle.done());
  assert.deepEqual(events.map((e) => e.type), ['start']);
});

test('runWithProgress: быстрая задача (быстрее порога) не показывает лоадер', async () => {
  const progress = new ProgressService();
  try {
    const result = await runWithProgress(progress, 'core', 'Поиск', async () => 'ok', {
      delayMs: 50,
    });
    assert.equal(result, 'ok');
    assert.equal(progress.list().length, 0);
  } finally {
    progress.dispose();
  }
});

test('runWithProgress: долгая задача показывает операцию и закрывает после done', async () => {
  const progress = new ProgressService();
  try {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const pending = runWithProgress(
      progress,
      'core',
      'Поиск: useState',
      async () => {
        await gate;
        return 42;
      },
      { delayMs: 10 },
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(progress.list().length, 1, 'порог пройден — операция видна');
    assert.equal(progress.list()[0].label, 'Поиск: useState');
    release();
    assert.equal(await pending, 42);
    assert.equal(progress.list().length, 0, 'после done операция исчезла');
  } finally {
    progress.dispose();
  }
});

test('runWithProgress: ошибка задачи пробрасывается и помечает операцию failed', async () => {
  const progress = new ProgressService();
  try {
    await assert.rejects(
      runWithProgress(
        progress,
        'core',
        'Поиск',
        async () => {
          throw new Error('нет доступа');
        },
        { delayMs: 0 },
      ),
      /нет доступа/,
    );
    const list = progress.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].state, 'failed');
    assert.equal(list[0].error, 'нет доступа');
  } finally {
    progress.dispose();
  }
});

test('withSearchProgress: долгий поиск виден в шине, остальные методы делегируются', async () => {
  const progress = new ProgressService();
  try {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const watched = [];
    const tools = {
      async search(options) {
        await gate;
        return { matches: [{ path: 'a', line: 1, text: options.query }] };
      },
      async watch(path) {
        watched.push(path);
        return { dispose() {} };
      },
    };
    const wrapped = withSearchProgress(tools, progress, 10);
    const pending = wrapped.search({ query: 'useState' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(progress.list().length, 1, 'долгий поиск показан');
    assert.equal(progress.list()[0].label, 'Поиск: useState');
    assert.equal(progress.list()[0].owner, 'core');
    release();
    const result = await pending;
    assert.equal(result.matches[0].text, 'useState');
    assert.equal(progress.list().length, 0, 'после поиска операция исчезла');

    // Остальные методы не обёрнуты и работают как раньше.
    await wrapped.watch('C:\\proj');
    assert.deepEqual(watched, ['C:\\proj']);
  } finally {
    progress.dispose();
  }
});

test('withSearchProgress: быстрый поиск не показывает операцию', async () => {
  const progress = new ProgressService();
  try {
    const wrapped = withSearchProgress(
      {
        async search() {
          return { matches: [] };
        },
      },
      progress,
      50,
    );
    await wrapped.search({ query: 'x' });
    assert.equal(progress.list().length, 0);
  } finally {
    progress.dispose();
  }
});
