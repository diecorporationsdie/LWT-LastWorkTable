# Плагины: быстрый старт

Плагин в LAST WORK TABLE — обычная папка с манифестом и JavaScript-модулем. Он подхватывается на лету и получает доступ к файлам, терминалу, UI и другим плагинам. За несколько минут можно сделать команду, панель или собственный язык подсветки.

Полный справочник по API — в [plugins.md](plugins.md).

## Минимальный плагин

```
plugins/hello/
  plugin.json
  index.js
```

```json
{
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0"
}
```

```js
export function activate(ctx) {
  ctx.subscriptions.add(
    ctx.commands.register('hello.greet', () => 'привет', 'Поздороваться'),
  );
}
```

`activate` вызывается при запуске IDE и при включении плагина. Всё, что он вернул в `ctx.subscriptions`, освобождается при выключении. Необязательный экспорт `deactivate()` выполняется до этого освобождения.

## Где плагин ищут

| Источник | Путь |
|---|---|
| Встроенные | `src-tauri/resources/plugins/<id>/` или `plugins/<id>/` рядом с `.exe` |
| Пользовательские | `%APPDATA%\com.aroma.ide\plugins\<id>\` |
| Для разработки | `./plugins/<id>/` (в debug-сборке) |

Если один `id` найден в нескольких местах, побеждает источник, проверенный позже. Имя папки обязано совпадать с `id` из манифеста — иначе плагин не загрузится и попадёт в диагностику.

Пользовательские плагины также ставятся из `.zip` через менеджер плагинов. Включение, отключение и правка файлов применяются без перезапуска IDE.

## Что доступно в `activate(ctx)`

```js
export async function activate(ctx) {
  // Команда
  ctx.subscriptions.add(
    ctx.commands.register('my.save', async () => { /* ... */ }, 'Сохранить'),
  );

  // Событие шины
  ctx.subscriptions.add(
    ctx.events.on('editor:saved', ({ path }) => ctx.log.debug('сохранён', path)),
  );

  // Панель в боковой области
  const slot = await ctx.ui.slot('sidebar', { grow: true });
  const button = slot.create('button');
  button.textContent = 'Готово';
  slot.element.appendChild(button);
  ctx.subscriptions.add(slot);

  // Своё хранилище: namespace plugin.<id>, переживает перезапуск
  await ctx.storage.set('lastFile', 'C:\\project\\main.ts');
  const last = await ctx.storage.get('lastFile');

  // Файлы через сервис ядра
  const fs = await ctx.services.get('core.fs');
  const text = await fs.readText('C:\\project\\main.ts');

  // Терминал: PTY + xterm.js приходит в vendor.xterm
  const pty = await ctx.services.get('pty');
  const proc = await pty.spawn({ cwd: 'C:\\project' });
  ctx.subscriptions.add(proc);

  // Уведомление и диалог
  ctx.ui.notify('Плагин готов', { level: 'success' });
  const ok = await ctx.ui.confirm('Продолжить?');

  // Горячая клавиша
  ctx.subscriptions.add(ctx.keybindings.register('Ctrl+Shift+M', 'my.save'));

  // Долгая операция: видна в статусбаре и в ленте событий
  const progress = await ctx.progress.begin('Обработка');
  try {
    await doWork();
    progress.done();
  } catch (error) {
    progress.fail(error);
  }
}
```

Полный список полей контекста, сигнатур и сервисов — в [§6–7 справочника](plugins.md#6-plugincontext).

## Чужая возможность: дождаться провайдера

Плагины договариваются через **capabilities** — именованные API с версией. Порядок активации строится по зависимостям, но не покрывает опциональные плагины, установленные позже, и горячую перезагрузку. Вместо цикла с `setTimeout` используйте `waitFor`:

```js
export async function activate(ctx) {
  const handle = await ctx.capabilities.waitFor('syntax.api', { timeoutMs: 5000 });
  if (!handle) {
    ctx.log.warn('подсветки нет — работаю без неё');
    return;
  }
  ctx.log.info(`языков доступно: ${handle.api.list().length}`);
}
```

`timeoutMs: 0` ждёт без ограничения, по умолчанию таймаут 10 секунд. На появление и исчезновение провайдеров можно подписаться через `ctx.capabilities.onChange`.

Плагин должен работать и без необязательного соседа. Если сосед обязателен, объявите его в `requires` — хост проверит версию и порядок активации.

## Своя возможность: опубликовать API

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "provides": [{ "id": "my.api", "version": "1.0.0" }]
}
```

```js
export async function activate(ctx) {
  const status = await ctx.capabilities.provide('my.api', {
    ping: () => 'pong',
  });
  if (status.code !== 200) throw new Error(status.message);
}
```

Потребитель объявляет зависимость в манифесте и получает API:

```json
{ "requires": [{ "id": "my.api", "version": "^1.0.0" }] }
```

```js
const handle = await ctx.capabilities.waitFor('my.api');
if (handle?.alive) console.log(handle.api.ping());
```

Если провайдер выгружен, `handle` становится недействительным, а подписчики `requires` каскадно деактивируются. Версия API в коде должна совпадать с версией из `provides` — это проверяет тест.

## Свой язык подсветки

Редактор не знает ни одного языка: он спрашивает `syntax.api`. Язык регистрируется плагином.

```json
{
  "id": "syntax-python",
  "name": "Python Syntax",
  "version": "1.0.0",
  "requires": [{ "id": "syntax.api", "version": "^1.0.0" }]
}
```

```js
const KEYWORDS = new Set(['def', 'class', 'import', 'return', 'if', 'else']);

export async function activate(ctx) {
  const handle = await ctx.capabilities.waitFor('syntax.api');
  if (!handle) throw new Error('syntax.api недоступен');

  handle.api.register({
    id: 'python',
    name: 'Python',
    extensions: ['py'],
    startState: () => ({ block: false }),
    tokenizeLine(line, state) {
      const tokens = [];
      const re = /\b[A-Za-z_]\w*\b/g;
      let m;
      while ((m = re.exec(line)) !== null) {
        if (KEYWORDS.has(m[0])) {
          tokens.push({ start: m.index, end: m.index + m[0].length, type: 'keyword' });
        }
      }
      return { tokens, state };
    },
  });
}
```

Правила токенизатора:

- токены — `{ start, end, type }`, смещения в символах строки, `end` не включён;
- `type` берётся из `syntax.api.tokenTypes` (`keyword`, `string`, `comment`, `function`, `type`, …), иначе токен станет `invalid`;
- `state` передаётся в следующую строку, поэтому многострочные строки и комментарии работают;
- `startState()` вызывается один раз на документ;
- файлы можно определять по `extensions`, точному `filenames` и `firstLine` (shebang).

Регистрация языка не требует правок редактора: он перерисует открытые документы сам.

## Главное правило

**Всё, что возвращает `Disposable`, кладите в `ctx.subscriptions`.**

```js
ctx.subscriptions.add(ctx.events.on('x', handler));
ctx.subscriptions.add(slot);
ctx.subscriptions.add(proc);
ctx.subscriptions.add(ctx.keybindings.register('Ctrl+S', 'my.save'));
```

`Disposable` возвращают команды, события, слоты, IO, capabilities, процессы, порты, подписки на прогресс. `ctx.progress.begin()` кладёт handle в подписки сам. Пропущенная подписка — утечка после выключения плагина.

## Что можно, а что нельзя

Поддерживаются относительные импорты внутри папки плагина: `./lib/x.js`, `./config.json`, `./tpl.html?raw`. Загрузчик собирает граф модулей, отдаёт `.json` как default-export, `?raw` — строкой. Циклы и импорты за пределы папки отвергаются с понятной ошибкой.

Пакеты из npm недоступны: `import x from 'react'` не работает — плагины чистый ESM без сборки и `node_modules`. Это сознательная граница: плагин должен оставаться папкой с текстом, которую можно прочитать и поправить.

`trust: "sandboxed"` в манифесте не поддерживается: плагин работает с правами IDE и может всё, что разрешено сервисам. Ставьте только те плагины, которым доверяете.

## Отладка

Почему плагин не появился:

```js
await window.__TAURI__.core.invoke('plugins_diagnostics');
// [{ id: 'my-plugin', path: '…', error: 'файл входа не найден: index.js' }]
```

Типичные причины: имя папки не совпало с `id`, битый `plugin.json`, нет файла из `entry`, неизвестное значение `trust`. Лог приложения лежит в `%LOCALAPPDATA%\com.aroma.ide\logs\last-work-table.log`; внутри плагина пишите через `ctx.log.*`, а не `console.log` — в релизе консоль не видна.

Правка `index.js`, `style.css` и модулей подхватывается горячей перезагрузкой: бэкенд следит за папками плагинов и после 300 мс тишины перезагружает изменившиеся плагины в порядке зависимостей.

## Проверка перед коммитом

```bash
npm run plugins:check   # типы плагинов: checkJs + strict
npm run test:plugins    # Node-тесты плагинов и ядра
npm run test:browser    # настоящий Chromium: загрузчик модулей и UI
```

В Node плагин активируется через `tests/harness.mjs`: он воспроизводит `PluginContext` и минимальный DOM.

```js
import { loadPlugins, bundledPluginsDir } from './tests/harness.mjs';
import { join } from 'node:path';

const plugins = bundledPluginsDir();
const bundle = await loadPlugins([join(plugins, 'syntax'), join(plugins, 'syntax-rust')]);
const { api } = await bundle.capabilities.find('syntax.api');
console.log(api.open('main.rs', 'let x: u32 = 0xFF;').tokensOf(0));
await bundle.deactivate();
```

Браузерный прогон нужен для того, чего нет в Node: `Blob`, динамический `import()` и настоящий DOM. Подробнее — в [plugins.md §16](plugins.md#15-отладка-и-тесты).

## Автодополнение и диагностика

Редактор всегда предлагает слова из документа, даже без языкового сервера. Если в `PATH` есть `rust-analyzer` или `typescript-language-server`, плагин `lsp` добавит варианты сверху.

Свои варианты можно дать через `editor.api.setCompletionProvider`, а ошибки и предупреждения — через `setDiagnostics`:

```js
const editor = await ctx.capabilities.waitFor('editor.api');
if (editor) {
  editor.api.setCompletionProvider(async ({ word }) => [
    { label: 'mySymbol', detail: 'мой индекс', kind: 'variable' },
  ]);
  editor.api.setDiagnostics(path, [
    { line: 3, column: 5, endLine: 3, endColumn: 12, message: '…', severity: 'warning' },
  ]);
}
```

Подробнее — в [plugins.md §17](plugins.md#16-автодополнение-и-диагностика).

## Дальше

- [plugins.md](plugins.md) — полный справочник: контекст, сервисы, capabilities, события, встроенные плагины.
- [architecture.md](architecture.md) — как устроено ядро и бэкенд.
- [api-audit.md](api-audit.md) — гарантии движка и контракты API.
