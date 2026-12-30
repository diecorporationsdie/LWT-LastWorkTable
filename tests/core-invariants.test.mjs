/**
 * Инварианты ядра (задача 5, аудит).
 *
 * Раньше `src/core/*.ts` проверялся только типами и линтом, а поведение —
 * косвенно через плагины. Здесь настоящие классы ядра (не заглушки harness)
 * исполняются в Node: `esbuild` собирает их в один ESM-бандл в памяти, без
 * записи на диск. Это ловит именно те регрессии, которые «зелёные» типы не
 * видят: изоляцию подписчиков, откат активации, владение Disposable.
 *
 * Запуск: `node --test tests/core-invariants.test.mjs` (входит в test:plugins).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

import { ensureDom } from './harness.mjs';
import { ProgressService } from '../src/core/services/progress.ts';

ensureDom();

/**
 * Собрать несколько модулей ядра в один ESM и вернуть пространство имён.
 * `esbuild` уже приходит с Vite; отдельный раннер/транспилятор не нужен.
 */
let bundlePromise = null;
async function core() {
  if (!bundlePromise) {
    bundlePromise = (async () => {
      const entry = [
        "export { EventBus } from './src/core/event-bus.ts';",
        "export { LogService } from './src/core/log.ts';",
        "export { CommandRegistry, CommandError } from './src/core/command-registry.ts';",
        "export { KeybindingService } from './src/core/keybindings.ts';",
        "export { Storage, MemoryStorageBackend } from './src/core/storage.ts';",
        "export { ServiceRegistry } from './src/core/services/registry.ts';",
        "export { CoreEnvironment } from './src/core/env.ts';",
        "export { PluginHost } from './src/core/plugin/host.ts';",
        "export { PluginContextImpl } from './src/core/plugin/context.ts';",
        "export { CapabilityRegistry } from './src/core/plugin/capability-registry.ts';",
        "export { IORegistry } from './src/core/plugin/io-registry.ts';",
        "export { PluginRegistry } from './src/core/plugin/registry.ts';",
        "export { InMemoryPluginSource } from './src/core/plugin/source.ts';",
        "export { NullUiHost } from './src/core/plugin/ui-host.ts';",
      ].join('\n');
      const result = await build({
        stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts', sourcefile: 'core-test-entry.ts' },
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node20',
        write: false,
        logLevel: 'silent',
      });
      const code = result.outputFiles[0].text;
      return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
    })();
  }
  return bundlePromise;
}

/** Мини-ядро для PluginHost: всё настоящее, кроме источника и загрузчика. */
async function makeHost() {
  const coreNs = await core();
  const events = new coreNs.EventBus();
  const commands = new coreNs.CommandRegistry();
  const storage = new coreNs.Storage(new coreNs.MemoryStorageBackend());
  const services = new coreNs.ServiceRegistry();
  const keybindings = new coreNs.KeybindingService(commands, false);
  const log = new coreNs.LogService(500, 'debug');
  const env = new coreNs.CoreEnvironment({
    name: 'test',
    version: '0.0.0',
    platform: 'windows',
    arch: 'x64',
    debug: true,
    logDir: null,
  });
  const capabilities = new coreNs.CapabilityRegistry();
  const io = new coreNs.IORegistry();
  const ui = new coreNs.NullUiHost();
  const progress = new ProgressService();
  const source = new coreNs.InMemoryPluginSource();
  const modules = new Map();
  const loader = {
    async load(entry) {
      const module = modules.get(entry.manifest.id);
      if (!module) throw new Error(`нет модуля для ${entry.manifest.id}`);
      return module;
    },
  };
  const host = new coreNs.PluginHost({
    source,
    loader,
    contextDeps: {
      commands,
      events,
      storage,
      services,
      ui,
      io,
      capabilities,
      log,
      env,
      keybindings,
      progress,
    },
  });
  return {
    coreNs,
    host,
    events,
    commands,
    storage,
    services,
    keybindings,
    log,
    env,
    capabilities,
    io,
    ui,
    progress,
    source,
    modules,
    /** Зарегистрировать плагин с данным модулем. */
    plugin(manifest, module) {
      source.registerFiles({ version: '1.0.0', name: manifest.id, ...manifest }, { 'index.js': '' });
      modules.set(manifest.id, module);
    },
  };
}

// ---------------------------------------------------------------------------
// EventBus / LogService / CommandRegistry / KeybindingService / ServiceRegistry
// ---------------------------------------------------------------------------

test('invariants: EventBus изолирует упавшего подписчика (sync и async)', async () => {
  const { EventBus } = await core();
  const bus = new EventBus();
  const seen = [];
  bus.on('x', () => {
    throw new Error('boom');
  });
  bus.on('x', () => {
    seen.push('second');
  });
  const rejections = [];
  const onRejection = (e) => rejections.push(e);
  process.on('unhandledRejection', onRejection);
  try {
    assert.doesNotThrow(() => bus.emit('x', 1));
    assert.deepEqual(seen, ['second'], 'следующий подписчик получил событие');
    bus.on('x', async () => {
      throw new Error('async boom');
    });
    bus.emit('x', 2);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejections.length, 0, 'async-подписчик не стал unhandled rejection');
    assert.deepEqual(seen, ['second', 'second']);
  } finally {
    process.off('unhandledRejection', onRejection);
    bus.dispose();
  }
  assert.equal(bus.listenerCount('x'), 0, 'dispose снял подписчиков');
});

test('invariants: LogService не падает от упавшего слушателя и снимает подписку', async () => {
  const { LogService } = await core();
  const log = new LogService(10, 'debug');
  let good = 0;
  log.onDidLog(() => {
    throw new Error('listener boom');
  });
  const sub = log.onDidLog(() => {
    good++;
  });
  assert.doesNotThrow(() => log.record('info', 'core', 'hello'));
  assert.equal(good, 1, 'второй слушатель не пострадал');
  sub.dispose();
  log.record('info', 'core', 'again');
  assert.equal(good, 1, 'после dispose лог не доходит');
});

test('invariants: CommandRegistry — старый dispose не снимает новую команду с тем же id', async () => {
  const { CommandRegistry } = await core();
  const commands = new CommandRegistry();
  const first = commands.register('demo.cmd', () => 'first');
  first.dispose();
  const second = commands.register('demo.cmd', () => 'second');
  first.dispose();
  assert.equal(commands.has('demo.cmd'), true);
  assert.equal(await commands.invoke('demo.cmd'), 'second');
  second.dispose();
  assert.equal(commands.has('demo.cmd'), false);
  await assert.rejects(() => commands.invoke('demo.cmd'), /не найдена/);
});

test('invariants: CommandRegistry.invoke заворачивает ошибку обработчика в CommandError', async () => {
  const { CommandRegistry } = await core();
  const commands = new CommandRegistry();
  commands.register('demo.fail', async () => {
    throw new Error('провал');
  });
  await assert.rejects(() => commands.invoke('demo.fail'), (e) => /demo\.fail/.test(e.message) && /провал/.test(e.message));
  const result = await commands.tryExecute('demo.fail');
  assert.equal(result.ok, false);
});

test('invariants: KeybindingService — старый dispose не снимает новую привязку', async () => {
  const { KeybindingService, CommandRegistry } = await core();
  const commands = new CommandRegistry();
  commands.register('demo.a', () => {});
  commands.register('demo.b', () => {});
  const keys = new KeybindingService(commands, false);
  const first = keys.register('Ctrl+Q', 'demo.a', 'plugin:a');
  first.dispose();
  const second = keys.register('Ctrl+Q', 'demo.b', 'plugin:b');
  first.dispose();
  assert.equal(keys.list().filter((b) => b.command === 'demo.b').length, 1);
  second.dispose();
  assert.equal(keys.list().length, 0);
});

test('invariants: KeybindingService — снятие сильной привязки возвращает перекрытую', async () => {
  const { KeybindingService, CommandRegistry } = await core();
  const commands = new CommandRegistry();
  commands.register('demo.editor', () => {});
  commands.register('demo.history', () => {});
  const keys = new KeybindingService(commands, false);

  const base = keys.register('Ctrl+Z', 'demo.editor', 'editor', { priority: 10 });
  const top = keys.register('Ctrl+Z', 'demo.history', 'history', { priority: 20 });
  assert.equal(keys.list().length, 1, 'одно сочетание — одна действующая привязка');
  assert.equal(keys.list()[0].command, 'demo.history', 'сильная привязка сверху');

  top.dispose();
  assert.equal(keys.list().length, 1, 'перекрытая привязка вернулась');
  assert.equal(keys.list()[0].command, 'demo.editor');

  base.dispose();
  assert.equal(keys.list().length, 0, 'после снятия обеих — пусто');
});

test('invariants: ServiceRegistry — старый dispose не удаляет новый сервис', async () => {
  const { ServiceRegistry } = await core();
  const services = new ServiceRegistry();
  const d1 = services.register('demo', { n: 1 });
  d1.dispose();
  const d2 = services.register('demo', { n: 2 });
  d1.dispose();
  assert.deepEqual(services.get('demo'), { n: 2 });
  d2.dispose();
  assert.equal(services.get('demo'), undefined);
});

// ---------------------------------------------------------------------------
// CapabilityRegistry / IORegistry
// ---------------------------------------------------------------------------

test('invariants: CapabilityRegistry — onRemoved изолирован между handle', async () => {
  const { CapabilityRegistry } = await core();
  const registry = new CapabilityRegistry();
  registry.provide('a', 'x.api', '1.0.0', { ok: 1 });
  const h1 = registry.find('x.api');
  const h2 = registry.find('x.api');
  const calls = [];
  h1.onRemoved(() => calls.push('h1'));
  h2.onRemoved(() => calls.push('h2'));
  // dispose() первого handle НЕ должен глушить подписку второго.
  h1.dispose();
  registry.dropPlugin('a');
  assert.deepEqual(calls, ['h2'], 'живой handle получил onRemoved, чужой dispose не помешал');
  assert.equal(h2.alive, false, 'провайдер мёртв');
});

test('invariants: CapabilityRegistry — onRemoved после смерти провайдера срабатывает сразу', async () => {
  const { CapabilityRegistry } = await core();
  const registry = new CapabilityRegistry();
  registry.provide('a', 'x.api', '1.0.0', {});
  const handle = registry.find('x.api');
  registry.dropPlugin('a');
  let called = 0;
  handle.onRemoved(() => called++);
  assert.equal(called, 1, 'подписка на мёртвый провайдер срабатывает немедленно');
});

test('invariants: CapabilityRegistry — упавший onRemoved не мешает остальным, inject-ресурсы освобождаются', async () => {
  const { CapabilityRegistry } = await core();
  const registry = new CapabilityRegistry();
  registry.provide('a', 'x.api', '1.0.0', {});
  const h = registry.find('x.api');
  const calls = [];
  h.onRemoved(() => {
    throw new Error('listener boom');
  });
  h.onRemoved(() => calls.push('second'));
  assert.doesNotThrow(() => registry.dropPlugin('a'));
  assert.deepEqual(calls, ['second']);

  // inject с Disposable-результатом обязан быть освобождён при dropPlugin.
  registry.provide('b', 'y.api', '1.0.0', {});
  let disposed = false;
  const result = await registry.inject('b', 'y.api', () => ({ dispose: () => { disposed = true; } }));
  assert.equal(result.code, 200);
  registry.dropPlugin('b');
  assert.equal(disposed, true, 'inject-подписка провайдера снята при деактивации');
});

test('invariants: CapabilityRegistry — старый dispose после HMR не снимает нового провайдера', async () => {
  const { CapabilityRegistry } = await core();
  const registry = new CapabilityRegistry();
  const d1 = registry.provide('a', 'x.api', '1.0.0', { v: 1 });
  d1.dispose();
  registry.provide('a', 'x.api', '1.0.0', { v: 2 });
  d1.dispose();
  assert.deepEqual(registry.find('x.api')?.api, { v: 2 });
});

test('invariants: IORegistry.publish изолирует упавшего подписчика', async () => {
  const { IORegistry } = await core();
  const io = new IORegistry();
  io.declareOutput('a', 'out');
  const got = [];
  io.subscribe('a', 'out', () => {
    throw new Error('listener boom');
  });
  io.subscribe('a', 'out', (v) => got.push(v));
  const result = io.publish('a', 'out', 42);
  assert.equal(result.code, 200, 'успешная доставка второму подписчику');
  assert.deepEqual(got, [42]);
  io.dropPlugin('a');
  assert.equal(io.hasOutput('a', 'out'), false);
});

test('invariants: IORegistry — старый dispose не снимает новое объявление', async () => {
  const { IORegistry } = await core();
  const io = new IORegistry();
  const d1 = io.declareOutput('a', 'out');
  d1.dispose();
  const d2 = io.declareOutput('a', 'out');
  d1.dispose();
  assert.equal(io.hasOutput('a', 'out'), true, 'новый output жив после старого dispose');
  d2.dispose();
  assert.equal(io.hasOutput('a', 'out'), false);
});

test('invariants: PluginRegistry — старый dispose не выгружает новый плагин', async () => {
  const { PluginRegistry } = await core();
  const registry = new PluginRegistry();
  const d1 = registry.register('p', () => {});
  d1.dispose();
  const d2 = registry.register('p', () => {});
  d1.dispose();
  assert.equal(registry.has('p'), true);
  d2.dispose();
  assert.equal(registry.has('p'), false);
});

// ---------------------------------------------------------------------------
// PluginHost: откат, каскад, перезагрузка и прогресс
// ---------------------------------------------------------------------------

test('invariants: откат провала activate убирает стиль, команды, capability и подписки', async () => {
  const h = await makeHost();
  let received = null;
  h.plugin(
    {
      id: 'broken',
      provides: [{ id: 'broken.api', version: '1.0.0' }],
      outputs: [{ id: 'out' }],
    },
    {
      async activate(ctx) {
        received = ctx;
        ctx.subscriptions.add(ctx.commands.register('broken.cmd', () => true));
        const status = await ctx.capabilities.provide('broken.api', { bad: true });
        assert.equal(status.code, 200);
        await ctx.io.publish('out', 1);
        ctx.subscriptions.add(ctx.events.on('broken:event', () => {}));
        ctx.subscriptions.add({ dispose: () => {} });
        throw new Error('активация сорвалась');
      },
    },
  );
  await assert.rejects(() => h.host.activate('broken'), /activate failed/);
  assert.equal(h.host.isActive('broken'), false);
  assert.equal(h.commands.has('broken.cmd'), false, 'команда снята');
  assert.equal(h.capabilities.find('broken.api'), null, 'capability снята');
  assert.equal(h.io.hasOutput('broken', 'out'), false, 'output снят');
  assert.equal(h.events.listenerCount('broken:event'), 0, 'подписка на событие снята');
  assert.equal(received.subscriptions.size, 0, 'DisposableStore контекста очищен');
  assert.ok(h.host.failureReason('broken'), 'причина сохранена');
  assert.equal(h.host.listActive().length, 0);
});

test('invariants: успешная деактивация снимает сервисы плагина и каскадно зависимых', async () => {
  const h = await makeHost();
  const stopped = [];
  h.plugin(
    { id: 'base', provides: [{ id: 'base.api', version: '1.0.0' }] },
    {
      async activate(ctx) {
        await ctx.capabilities.provide('base.api', { ok: true });
        await ctx.io.publish('unused', null);
      },
      deactivate() {
        stopped.push('base');
      },
    },
  );
  h.plugin(
    { id: 'user', requires: [{ id: 'base.api', version: '^1.0.0' }] },
    {
      async activate(ctx) {
        const handle = await ctx.capabilities.find('base.api');
        assert.ok(handle);
      },
      deactivate() {
        stopped.push('user');
      },
    },
  );
  await h.host.activate('base');
  await h.host.activate('user');
  assert.deepEqual(h.host.listActive().sort(), ['base', 'user']);
  await h.host.deactivate('base');
  assert.equal(h.host.isActive('base'), false);
  assert.equal(h.host.isActive('user'), false, 'зависимый от потерянной capability выгружен каскадом');
  assert.ok(stopped.includes('base') && stopped.includes('user'));
  assert.equal(h.capabilities.find('base.api'), null);
  assert.equal(h.host.failureReason('user'), 'зависимость от base потеряна');
});

test('invariants: reload плагина даёт прогресс start→done и оставляет причину при провале', async () => {
  const h = await makeHost();
  let version = 1;
  let fail = false;
  h.plugin({ id: 'x' }, {
    async activate(ctx) {
      ctx.events.emit('x:activated', { version });
      if (fail) throw new Error('сломанная версия');
      ctx.subscriptions.add(ctx.commands.register('x.cmd', () => version));
    },
  });
  const starts = [];
  const sub = h.progress.onDidChange((event) => {
    if (event.type === 'start') starts.push(event.entry);
  });
  await h.host.activate('x');
  assert.equal(await h.commands.invoke('x.cmd'), 1);

  version = 2;
  await h.host.reload('x');
  assert.equal(await h.commands.invoke('x.cmd'), 2);
  assert.ok(
    starts.some((entry) => entry.owner === 'core' && /Перезагрузка плагина: x/.test(entry.label)),
    'перезагрузка видна в прогрессе',
  );
  assert.equal(h.progress.list().filter((e) => e.state === 'running').length, 0, 'прогресс закрыт');

  // Провал новой версии: плагин неактивен, причина сохранена.
  fail = true;
  version = 3;
  await assert.rejects(() => h.host.reload('x'));
  assert.equal(h.host.isActive('x'), false);
  assert.match(h.host.failureReason('x') ?? '', /активация сорвалась|сломанная версия|activate failed/);
  const failed = h.progress.list().filter((e) => e.state === 'failed');
  assert.ok(failed.some((e) => /Перезагрузка плагина: x/.test(e.label)), 'провал оставил failed-запись');
  sub.dispose();
});

test('invariants: activateAll соблюдает порядок зависимостей и не «отравляется» циклом', async () => {
  const h = await makeHost();
  const order = [];
  const mod = (id, provides) => ({
    async activate(ctx) {
      order.push(id);
      if (provides) await ctx.capabilities.provide(provides[0], { ok: true });
      ctx.subscriptions.add(ctx.commands.register(`${id}.cmd`, () => 1));
    },
  });
  h.plugin({ id: 'user', requires: [{ id: 'base.api', version: '^1.0.0' }] }, mod('user'));
  h.plugin({ id: 'base', provides: [{ id: 'base.api', version: '1.0.0' }] }, mod('base', ['base.api']));
  h.plugin({ id: 'cyc1', requires: [{ id: 'cyc2.api' }], provides: [{ id: 'cyc1.api', version: '1.0.0' }] }, mod('cyc1', ['cyc1.api']));
  h.plugin({ id: 'cyc2', requires: [{ id: 'cyc1.api' }], provides: [{ id: 'cyc2.api', version: '1.0.0' }] }, mod('cyc2', ['cyc2.api']));
  h.plugin({ id: 'free' }, mod('free'));
  await h.host.activateAll();
  assert.ok(order.indexOf('base') < order.indexOf('user'), 'провайдер активирован раньше потребителя');
  assert.equal(h.host.isActive('user'), true);
  assert.equal(h.host.isActive('free'), true, 'соседний плагин не пострадал от цикла');
  assert.equal(h.host.isActive('cyc1'), false);
  assert.equal(h.host.isActive('cyc2'), false);
  assert.ok(/цикл|пропущен/.test(h.host.failureReason('cyc1') ?? ''));
});

test('invariants: повторная activate активного плагина идемпотентна и не плодит подписки', async () => {
  const h = await makeHost();
  let activations = 0;
  h.plugin({ id: 'a' }, {
    async activate(ctx) {
      activations++;
      ctx.subscriptions.add(ctx.events.on('tick', () => {}));
    },
  });
  await h.host.activate('a');
  await h.host.activate('a');
  assert.equal(activations, 1);
  assert.equal(h.events.listenerCount('tick'), 1);
  await h.host.deactivate('a');
  assert.equal(h.events.listenerCount('tick'), 0);
});
