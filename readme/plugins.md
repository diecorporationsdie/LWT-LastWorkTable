# Справочник по API плагинов

Полное описание контракта между ядром и плагинами LAST WORK TABLE: `PluginContext`, сервисы ОС, возможности, события и встроенные плагины. Короткое введение — в [plugins-quick.md](plugins-quick.md), гарантии движка — в [api-audit.md](api-audit.md).

Версия документа: 1.0.0. При API стабильнее, чем кажется: базовые поля `PluginContext` не менялись с первых версий, новые возможности добавляются отдельными полями и capability с собственными версиями.

---

## 1. Что такое плагин

Плагин — папка с манифестом `plugin.json` и JS-модулем входа (`index.js` по умолчанию). Ядро находит плагины, активирует их в порядке зависимостей и выдаёт каждому `PluginContext`. Через него плагин получает доступ к командам, событиям, слотам интерфейса, хранилищу, IO-портам, capability и сервисам ОС.

Ядро не знает ни одной предметной возможности: редактор, терминал, проводник, подсветка, меню — такие же плагины, как ваш. Ядро владеет только реестрами (команды, события, слоты, capability, сервисы), раскладкой и мостом к ОС.

Всё, что плагин регистрирует, возвращает `Disposable` и должно попасть в `ctx.subscriptions`: при выключении плагина подписки, слоты, команды, capability и процессы освобождаются вместе.

---

## 2. Где лежат плагины

Хост сканирует корни и при совпадении `id` выбирает более поздний:

| Корень | Путь | Когда используется |
|---|---|---|
| `bundled` | каталог ресурсов Tauri: `plugins/` или `resources/plugins/` | поставляется с приложением |
| `exe_sibling` | `<папка .exe>/plugins/<id>/` | портативная сборка |
| `user` | `%APPDATA%\com.aroma.ide\plugins\<id>\` | установленные пользователем |
| `dev` | `./plugins/<id>/` вверх по дереву каталогов | только debug-сборка |

**Имя папки обязано совпадать с `id` в манифесте.** Плагин всегда читается целиком из одного корня: манифест, код и стили не могут прийти из разных мест.

Установка из `.zip` кладёт плагин в пользовательский корень. Отключённые плагины перечислены в `disabled.json` рядом с пользовательскими плагинами и не загружаются, но их файлы остаются на диске.

---

## 3. Структура плагина

```
plugins/my-plugin/
├── plugin.json      манифест, обязателен
├── index.js         вход (имя задаётся полем entry)
├── style.css        стили (поле style, опционально)
└── lib/             другие модули и ассеты
    ├── util.js
    ├── config.json
    └── template.html
```

### 3.1. Многофайловые плагины

`index.js` может импортировать свои файлы относительными путями:

```js
import { debounce } from './lib/debounce.js';
import defaults from './defaults.json';
import template from './tpl.html?raw';
```

Загрузчик строит граф импортов от входа, собирает модули в порядке «зависимости раньше зависимых», подменяет каждый спецификатор на blob-URL и импортирует результат. Что это значит на практике:

- расширение можно не указывать: `./lib/util` найдёт `util.js` и `util/index.js`;
- `.json` отдаётся default-экспортом, `?raw` — строкой без разбора импортов внутри;
- общий модуль исполняется один раз, даже если его импортируют несколько файлов;
- голые импорты (`react`, `lodash`), выход за пределы папки плагина, отсутствующие файлы и циклы отвергаются с сообщением, где именно ошибка;
- динамический `import()` поддерживается только со строковым литералом.

Разбор импортов — однопроходный сканер, который отличает код от строк и комментариев; он проверяется отдельно в `tests/modules.test.mjs`, а настоящая загрузка blob-URL — в браузерных проверках.

---

## 4. Манифест `plugin.json`

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "Короткое описание",
  "entry": "index.js",
  "style": "style.css",
  "trust": "trusted",
  "inputs":  [{ "id": "setValue", "description": "Задать значение" }],
  "outputs": [{ "id": "valueChanged", "description": "Значение изменилось" }],
  "provides": [{ "id": "my.api", "version": "1.0.0", "description": "API плагина" }],
  "requires": [{ "id": "editor.api", "version": "^1.0.0", "optional": false }]
}
```

### Поля

| Поле | Обязательно | Описание |
|---|---|---|
| `id` | да | Уникальный идентификатор. Совпадает с именем папки; без `/`, `\`, `:`, `..` |
| `name` | да | Отображаемое имя |
| `version` | нет, по умолчанию `0.0.0` | SemVer (`1.2.3`); участвует в проверке зависимостей |
| `description` | нет | Произвольный текст |
| `entry` | нет, по умолчанию `index.js` | Файл входа внутри папки плагина |
| `style` | нет, по умолчанию `style.css` | Файл стилей; может отсутствовать |
| `trust` | нет, по умолчанию `trusted` | `trusted` или `sandboxed`; `sandboxed` пока не поддерживается |
| `inputs` | нет | Входные порты IO |
| `outputs` | нет | Выходные порты IO |
| `provides` | нет | Capability, которые плагин публикует |
| `requires` | нет | Capability, которые плагину нужны |

Дополнительные поля манифеста (`description`, `inputs`, `outputs`, `provides`, `requires`, `trust`) читает фронтенд; бэкенд проверяет только `id`, `name`, `version`, `entry`, `style` и `trust`.

### Что проверяет ядро

Манифест проверяется до загрузки кода. Плагин не попадает в список, если:

- `plugin.json` не читается или это не JSON-объект;
- `id` пустой, содержит запрещённые символы или не совпадает с именем папки;
- `name` пустой;
- `entry` или `style` — абсолютный путь или содержит `..`;
- `trust` — не `trusted` и не `sandboxed`;
- файл из `entry` не существует.

Причина отказа возвращается командой `plugins_diagnostics` и видна в менеджере плагинов.

---

## 5. Entry-модуль

`index.js` — ES-модуль, который экспортирует `activate` и, при необходимости, `deactivate`:

```js
export async function activate(ctx) {
  // регистрация команд, слотов, событий, capability
}

export function deactivate() {
  // необязательно: всё, что в ctx.subscriptions, ядро освободит само
}
```

- `activate` может быть асинхронной; если она бросит исключение, ядро откатит активацию целиком — стили, команды, capability, IO-выходы, подписки и запись в реестре.
- `deactivate` вызывается до автоматического освобождения `ctx.subscriptions`.
- `activate` должен завершаться быстро. Ожидание чужого провайдера не должно блокировать запуск: используйте `ctx.capabilities.waitFor` с `timeoutMs: 0` в фоне или `onChange`, а не блокирующий `await` без таймаута.

---

## 6. PluginContext

`ctx` — объект с фиксированным набором полей. Почти все методы асинхронные: плагин общается с ядром и ОС через промисы.

| Поле | Назначение |
|---|---|
| `manifest` | замороженная копия манифеста |
| `commands` | регистрация и вызов команд |
| `events` | шина событий: `on`, `once`, `emit` |
| `ui` | слоты, уведомления, диалоги, тема |
| `services` | доступ к сервисам ОС по имени |
| `storage` | персистентное хранилище namespace `plugin.<id>` |
| `io` | типизированные порты между плагинами |
| `capabilities` | публикация и получение API других плагинов |
| `subscriptions` | всё, что освобождается при выключении |
| `log` | логгер с префиксом `plugin:<id>` |
| `env` | версия, платформа, каталоги приложения |
| `keybindings` | горячие клавиши через единый сервис |
| `progress` | долгие операции, видимые пользователю |

### 6.1. `ctx.log`, `ctx.env`, `ctx.keybindings`

**Логирование.** `trace`, `debug`, `info`, `warn`, `error`, `child(scope)`, `isEnabled(level)`. Запись попадает в кольцевой буфер, в консоль и в файл `%LOCALAPPDATA%\com.aroma.ide\logs\last-work-table.log`. `ctx.log.child('lsp')` даёт источник `plugin:editor/lsp`. `console.log` в релизе не виден — пишите через `ctx.log`.

**Окружение.** `ctx.env.app` — `{ name, version, platform, arch, debug, logDir }`; `ctx.env.platform` — платформа с помощниками:

| Метод `ctx.env.platform` | Что делает |
|---|---|
| `sep` | `\` на Windows, `/` на других платформах |
| `join(...parts)` | склеивает путь без двойных разделителей |
| `basename(path)` / `dirname(path)` / `extname(path)` | имя, каталог, расширение в нижнем регистре |
| `cleanPath(raw)` | снимает парные кавычки вокруг пути |
| `relative(root, path)` | относительный путь или `null`, если путь вне корня |
| `isInside(root, path)` | `true`, если путь внутри корня |
| `dirs()` через `ctx.env.dirs()` | каталоги приложения: `home`, `config`, `data`, `localData`, `cache`, `log`, `resource`, `exe`, `cwd`, `desktop`, `documents`, `temp` |

**Горячие клавиши.**

```js
ctx.subscriptions.add(ctx.keybindings.register('Ctrl+Shift+M', 'my.save', {
  priority: 0,
  description: 'Сохранить из моего плагина',
}));
```

`register` возвращает `Disposable`. `isTaken(keys)` проверяет, свободно ли сочетание. `list()` отдаёт действующие привязки (верхнюю в стопке для каждого сочетания) с владельцем и описанием. Формат: `Ctrl+Shift+P`, `Alt+F5`, `F5`, `Escape`. Буквы и цифры разбираются по физической клавише (`event.code`), поэтому `Ctrl+S` работает и в русской раскладке. Команда должна существовать к моменту нажатия.

При конфликте побеждает привязка с большим `priority`. Она встаёт поверх прежней, а не заменяет её: когда сильная привязка снимается, прежняя снова становится действующей. При равном приоритете побеждает зарегистрированная раньше. Если команда верхней привязки уже не существует, срабатывает следующая в стопке.

### 6.2. `ctx.commands`

| Метод | Контракт |
|---|---|
| `register(id, handler, description?)` | регистрирует команду; возвращает `Disposable`. Повторный `id` бросает `CommandError` |
| `execute(id, args?)` | вызывает и возвращает результат; при ошибке — `undefined` и запись в консоль |
| `invoke(id, args?)` | вызывает и бросает `CommandError`, если команды нет или обработчик упал |
| `tryExecute(id, args?)` | `{ ok: true, value }` или `{ ok: false, error }` |
| `has(id)` / `list()` | наличие и список команд с владельцем и описанием |

Команда — единица вызова из меню, палитры, горячих клавиш и других плагинов. Возвращайте результат через `return`, а ошибки — исключением: тогда `invoke` покажет причину, а `execute` — нет.

### 6.3. `ctx.events`

Шина с именованными событиями: `on(name, handler)` и `once(name, handler)` возвращают `Disposable`, `emit(name, payload)` отправляет событие. `listenerCount(name)` и `list()` нужны для диагностики утечек.

Подписчики изолированы: упавший обработчик не мешает остальным и не превращается в необработанное отклонение промиса. Асинхронный обработчик может вернуть промис — шина его не ждёт, но отслеживает ошибку. События — способ узнать о факте; для состояния (кто сейчас жив, что открыто) используйте capability.

Список штатных событий — в [§18](#18-события-шины).

### 6.4. `ctx.ui` — слоты в регионах

```js
const slot = await ctx.ui.slot('sidebar', { tier: 'normal', scroll: true, grow: true });
const btn = slot.create('button');
btn.textContent = 'Нажми';
slot.element.appendChild(btn);
ctx.subscriptions.add(slot);
```

**Регионы:** `topbar`, `sidebar`, `main`, `bottom`, `statusbar`, `overlay`. Слот получает собственный `div.ide-slot` с `data-plugin-id`, `data-region`, `data-slot-id` и атрибутами опций.

**Тиры z-index:** `background` < `normal` < `raised` < `overlay` < `modal` < `system`. По умолчанию `normal`, для `overlay` — `overlay`.

**Опции слота:**

| Опция | Значения | По умолчанию | Смысл |
|---|---|---|---|
| `position` | `relative` \| `fixed` | `relative` | `fixed` центрирует слот поверх окна (модалка) |
| `tier` | см. выше | `normal` / `overlay` | уровень z-index |
| `scroll` | `boolean` | `true` | `false` ставит `overflow: hidden` |
| `grow` | `boolean` | `false` | занять всё оставшееся место региона |
| `dock` | `'bottom'` | нет | прижать к низу колонки, высота как у `bottom` |

`grow: true` нужен редактору (`main`), терминалу (`bottom`) и дереву проводника (`sidebar`). Без него слоты идут друг за другом со своей высотой.

`dock: 'bottom'` имеет смысл только в `sidebar`, `main` и `bottom`. Слот получает `flex: 0 0 var(--ide-bottom-height)` и `margin-top: auto`: история событий в колонке проводника стоит на одной высоте с терминалом, не деля с ним регион.

**Осторожно с `position: 'fixed'`.** Эта опция делает слот центрированной модалкой: у слота появляется `transform`, он становится содержащим блоком для `position: fixed` потомков и обрезает их по своим границам. Виджету в углу окна (курс BTC) нужен обычный слот `overlay` и собственный `position: fixed`.

**`SlotHandle`:** `id`, `region`, `element`, `tier`, `zIndex`, `create(tag)`, `addSlot(options)` — вложенный слот внутри текущего, `dispose()` — снять слот и его DOM.

### 6.5. `ctx.ui` — обратная связь и тема

Один слой диалогов на всё приложение:

| Метод | Возвращает | Заметки |
|---|---|---|
| `notify(text, { level, timeoutMs })` | `Disposable` | уровень: `info`, `success`, `warn`, `error`; по умолчанию 3500 мс, для `error` — 8000 мс; `timeoutMs: 0` — не закрывать само |
| `confirm(text, { title, confirmLabel, cancelLabel, danger })` | `Promise<boolean>` | Enter подтверждает, Esc отменяет; `danger` делает кнопку красной |
| `prompt(text, { title, value, placeholder, confirmLabel, validate })` | `Promise<string \| null>` | `null` — отмена; `validate(value)` возвращает текст ошибки или `null` |

`ctx.ui.feedback` — тот же слой по общему контракту `UiFeedback` из `src/core/ui/types.ts`; исторические `notify`/`confirm`/`prompt` остаются рабочими.

`ctx.ui.theme` даёт доступ к CSS-переменным: `token(name)`, `setToken(name, value)`, `dark`. Плагин, владеющий регионом, задаёт свои токены через `setToken` и возвращает прежние значения при выгрузке.

Общая палитра — семантические токены в `src/styles/base.css`: `--ide-bg`, `--ide-sidebar-bg`, `--ide-titlebar-bg`, `--ide-surface-raised`, `--ide-overlay-bg`, `--ide-fg`, `--ide-fg-muted`, `--ide-fg-dim`, `--ide-on-accent`, `--ide-border`, `--ide-accent`, `--ide-accent-2`, `--ide-info`, `--ide-success`, `--ide-warn`, `--ide-error`, `--ide-danger`, `--ide-danger-solid`, `--ide-hover`, `--ide-selection`, `--ide-shadow`, `--ide-glow`, `--ide-scroll-thumb`, `--ide-font`, `--ide-font-mono`, `--ide-radius`. Цвета интерфейса меняются правкой этих значений, а не поиском hex по плагинам.

Правила для плагинов:

- поверхности, текст, границы и состояния — через `var(--ide-*)`;
- на ярком акценте текст тёмный: `color: var(--ide-on-accent)`;
- canvas-движкам (xterm, мини-карта, спарклайн) цвет читается из CSS-переменной через `getComputedStyle` с запасным значением;
- токены `--tok-*` принадлежат плагину `syntax`; редактор и мини-карта читают их через `var()`.

### 6.6. `ctx.services`

`ctx.services.get(name)` возвращает `Promise<T | undefined>` для сервиса по имени. Сервисы — доступ к ОС: файлы, процессы, терминал, порты, установка плагинов. Полное описание — в [§7](#7-сервисы-ядра).

```js
const fs = await ctx.services.get('core.fs');
const pty = await ctx.services.get('pty');
const xterm = await ctx.services.get('vendor.xterm'); // { Terminal, FitAddon }
```

### 6.7. `ctx.storage`

Namespace изолирован: `plugin.<id>`. Формат — `ключ → JSON-значение`, файл `storage/plugin.<id>.json` в каталоге настроек приложения.

```js
await ctx.storage.set('lastFile', 'C:\\a.ts');
const last = await ctx.storage.get('lastFile', null);
const keys = await ctx.storage.keys();
const exists = await ctx.storage.has('lastFile');
const snapshot = await ctx.storage.all();
await ctx.storage.delete('lastFile');
await ctx.storage.clear();
```

Записи одного namespace сериализуются и атомарны. Повреждённый JSON откладывается в `.corrupt-<время>.json`, а IDE стартует с пустыми настройками вместо падения. Храните здесь настройки, а не большие данные: это JSON-файл в профиле пользователя.

### 6.8. `ctx.io` — входы и выходы между плагинами

Порты объявляются в манифесте: `inputs` — что плагин принимает, `outputs` — что публикует.

```js
// Публикация: output должен быть в manifest.outputs
const result = await ctx.io.publish('valueChanged', { value: 42 });
// result.code === 200, если доставлено слушателям; 202 — никто не подписан

// Свой вход
ctx.subscriptions.add(
  await ctx.io.onInput('setValue', async (value) => {
    return { code: 200 };
  }),
);

// Подписка на чужой выход
ctx.subscriptions.add(
  await ctx.io.subscribe('other-plugin', 'someOutput', (value) => { /* ... */ }),
);

// Отправка в чужой вход
const status = await ctx.io.inject('other-plugin', 'someInput', { x: 1 });
```

Незадекларированный выход даёт `BAD_REQUEST` при публикации, незадекларированный вход — отклонённый промис `onInput`. `publish` возвращает `deliveredTo` — число доставок; исключение одного слушателя не мешает остальным. `subscribe` и `inject` проверяют, что порт существует, на стороне цели.

### 6.9. `ctx.capabilities`

Capability — именованный контракт с версией. Провайдер публикует объект, потребитель получает handle.

```js
await ctx.capabilities.provide('editor.api', { openFile, getCurrent });
const handle = await ctx.capabilities.find('editor.api');

const byPlugin = await ctx.capabilities.handle('editor', 'editor.api');
const all = await ctx.capabilities.all('lsp.api');
const descriptors = await ctx.capabilities.list();

const off = handle.api.onSomething(() => {});
const unsub = ctx.capabilities.onChange((change) => {
  // change.type: 'provided' | 'removed'
  // change.pluginId, change.capabilityId, change.version?
});
ctx.subscriptions.add(handle.onRemoved(() => ctx.log.warn('editor.api ушёл')));
```

| Метод | Контракт |
|---|---|
| `provide(id, api)` | публикует API; `id` и версия берутся из `manifest.provides`. Повторная публикация и незадекларированный id дают `CONFLICT` / `BAD_REQUEST` |
| `find(id)` | первый живой провайдер |
| `handle(pluginId, id)` | конкретный провайдер |
| `all(id)` | все живые провайдеры capability |
| `list()` | описатели: `pluginId`, `capabilityId`, `version`, `description` |
| `waitFor(id, { version, timeoutMs })` | ждёт провайдера; по умолчанию 10000 мс, `0` — без ограничения |
| `onChange(listener)` | подписка на появление и исчезновение провайдеров |
| `inject(pluginId, id, mutator)` | передать провайдеру функцию-мутатор; возвращённый `Disposable` освободится при потере capability |

`CapabilityHandle` — `pluginId`, `capabilityId`, `version`, `api`, `alive`, `onRemoved(fn)`, `dispose()`. Обращение к `api` после исчезновения провайдера бросает исключение; проверяйте `alive` или подписывайтесь на `onRemoved`. Подписка на уже мёртвый handle срабатывает сразу. `dispose()` одного handle не задевает подписки других.

**Ожидание провайдера.** Порядок активации строится по `requires`/`provides` и покрывает не всё: опциональные зависимости, плагины, установленные на ходу, горячая перезагрузка. `waitFor` заменяет циклы с `setTimeout`:

```js
const handle = await ctx.capabilities.waitFor('syntax.api', {
  version: '^1.0.0',   // необязательно
  timeoutMs: 5000,
});
if (!handle) {
  ctx.log.warn('syntax.api не появился — работаю без подсветки');
  return;
}
const syntax = handle.api;
```

### 6.10. `ctx.subscriptions`

`ctx.subscriptions.add(disposable)` регистрирует то, что освободится при выгрузке плагина. `size` — количество. Это подписки на события, слоты, команды, процессы, handle прогресса, привязки клавиш — всё, что возвращает `Disposable`. `ctx.progress.begin` кладёт handle в подписки сам.

### 6.11. Результаты операций

`io` и `capabilities.provide` возвращают `PluginStatusResult`:

```ts
{ code: number; message?: string; value?: unknown; deliveredTo?: number }
```

| Код | Константа | Смысл |
|---|---|---|
| 200 | `OK` | успех |
| 202 | `ACCEPTED` | принято, но слушателей нет (IO) |
| 204 | `NO_CONTENT` | пусто |
| 400 | `BAD_REQUEST` | некорректный запрос или не объявлено в манифесте |
| 404 | `NOT_FOUND` | порт или провайдер отсутствует |
| 409 | `CONFLICT` | дубликат (capability уже предоставлена) |
| 424 | `DEPENDENCY_MISSING` | не хватает зависимости |
| 500 | `INTERNAL_ERROR` | обработчик упал |
| 503 | `NOT_AVAILABLE` | временно недоступно |

Константы и помощники `ok()`, `accepted()`, `fail()` экспортируются из `src/core/plugin`.

### 6.12. `ctx.progress` — долгие операции видимы

Операция длиннее мгновения должна быть видна: установка плагина, перезапуск LSP, обновление дерева, поиск по проекту. Плагин сообщает только подпись и исход, рисуют подписчики — `statusbar` и `history`.

```js
const handle = await ctx.progress.begin('Установка плагина');
handle.update(0.5);            // 0…1 или null — «неизвестно»
try {
  await install();
  handle.done();
} catch (error) {
  handle.fail(error);          // запись остаётся красной до dismiss()
}
```

| Метод | Контракт |
|---|---|
| `begin(label)` | возвращает `Promise<ProgressHandle>`; запись `running`, событие `start`, владелец `plugin:<id>` |
| `handle.update(p?)` | `p` зажимается в 0…1, `null` — сбросить, без аргумента — пульс |
| `handle.done()` | успешное завершение, событие `done`, запись исчезает |
| `handle.fail(error)` | `state: 'failed'`, текст ошибки остаётся до `dismiss` или выгрузки владельца |
| `handle.dispose()` | равно `done()`, идемпотентно |
| `list()` | `Promise<ProgressInfo[]>` — активные и не снятые ошибки |
| `onDidChange(listener)` | `Promise<Disposable>`, события `start`, `update`, `done`, `dismiss` |
| `dismiss(id)` | `Promise<void>`, снимает только `failed` |

`ProgressInfo`: `id`, `owner`, `label`, `progress` (0…1 или `null`), `state`, `error?`, `elapsedMs`, `startedAt`. Секундомер обновляется сервисом раз в 500 мс. Подписчики изолированы синхронно и асинхронно. `begin` кладёт handle в `ctx.subscriptions`: выгрузка плагина закрывает его операцию.

---

## 7. Сервисы ядра

Сервис — это доступ плагина к ОС. В отличие от IO и capability, сервисы не «между плагинами», а «между плагином и системой». Получаются через `await ctx.services.get(name)`.

| Имя | Тип | Для чего |
|---|---|---|
| `core.fs` | `FsService` | файлы и каталоги |
| `fs.tools` | `FsToolsService` | поиск по проекту и наблюдение за файлами |
| `pty` | `PtyService` | терминал с псевдоконсолью |
| `proc` | `ProcService` | процессы без PTY: сборка, линтеры, LSP |
| `serial` | `SerialService` | последовательные порты |
| `shell` | `ShellService` | интеграция с проводником Windows, путь запуска |
| `plugins.install` | `PluginInstallService` | установка и включение плагинов |
| `plugins.registry` | `PluginRegistryService` | список плагинов, диагностика, корни |
| `vendor.xterm` | `{ Terminal, FitAddon }` | xterm.js для плагина терминала |
| `core.env` | `EnvironmentService` | `info`, `platform`, `dirs()` |
| `core.log` | `LogService` | записи лога: `onDidLog`, `history`, `stats` |

### 7.1. Ошибки сервисов

Методы сервисов отклоняют промис строкой `КОД: сообщение`, где сообщение обычно содержит путь:

```js
try {
  await fs.readText(path);
} catch (e) {
  if (String(e).startsWith('NOT_UTF8:')) {
    // бинарь: читаем другим каналом
  }
}
```

| Код | Смысл |
|---|---|
| `NOT_FOUND` | файла или плагина нет |
| `PERMISSION_DENIED` | ОС не даёт доступ |
| `ALREADY_EXISTS` | цель уже существует |
| `NOT_A_DIRECTORY` / `IS_A_DIRECTORY` | не тот тип |
| `NOT_UTF8` | файл не текст — используйте бинарный канал |
| `TOO_LARGE` | превышен лимит чтения |
| `INVALID_PATH` | путь отвергнут проверкой (побег, абсолютный, ADS) |
| `INVALID_ARGUMENT` | некорректные данные вызова |
| `CROSS_DEVICE` | операция между разными томами |
| `BUSY` | файл занят другим процессом |
| `UNSUPPORTED` | операция не поддерживается |
| `INTERNAL` | внутренняя ошибка IDE |
| `UNKNOWN` | всё остальное |

### 7.2. `core.fs` — файлы

| Метод | Возвращает |
|---|---|
| `readFile(path)` | `string` |
| `readText(path)` | `{ content, size, mtime, encoding, eol }` |
| `readBinary(path)` | `{ base64, size, mtime }` |
| `writeFile(path, contents)` | `Stat` |
| `writeBinary(path, base64)` | `Stat` |
| `appendFile(path, contents)` | `void` |
| `readDir(path)` | `DirEntry[]`, каталоги первыми |
| `stat(path)` | `Stat \| null` |
| `exists(path)` | `boolean` |
| `mkdir(path, recursive?)` | `void` |
| `remove(path, recursive?)` | `void` |
| `rename(from, to, overwrite?)` | `void` |
| `copy(from, to, overwrite?)` | `void` |
| `canonicalize(path)` | `string` |
| `homeDir()` | `string` |
| `appDirs()` | `AppDirs` |
| `reveal(path)` | показать в проводнике ОС |
| `open(path)` | открыть программой по умолчанию |

```ts
interface DirEntry {
  name: string; path: string;
  isDir: boolean; isFile: boolean; isSymlink: boolean; isHidden: boolean;
  size: number; mtime: number | null;
}

interface Stat {
  isFile: boolean; isDir: boolean; isSymlink: boolean;
  size: number; mtime: number | null; created: number | null;
  readonly: boolean;
}
```

`mtime` и `created` — миллисекунды UNIX epoch. `TextFile.encoding` — `utf-8`, `utf-8-bom` или `utf-8-lossy` (битые байты заменены); `eol` — `\n` или `\r\n`.

Гарантии:

- запись атомарна: временный файл рядом с целью, `fsync`, `rename`; читатель видит либо старую версию целиком, либо новую;
- `stat` отличает «файла нет» (`null`) от «нет прав» (ошибка);
- удаление корня диска, домашнего каталога и каталога настроек IDE отклоняется;
- символическая ссылка удаляется как ссылка, а не как каталог, на который указывает.

Устаревшие snake_case-поля (`is_dir`, `is_file`, `is_symlink`) остаются в `DirEntry` и `Stat` для совместимости.

### 7.3. `fs.tools` — поиск и наблюдение

```js
const tools = await ctx.services.get('fs.tools');
const result = await tools.search({
  query: 'useState',
  roots: [projectPath],
  include: ['*.ts', '*.tsx'],
  exclude: ['*.min.js'],
  caseSensitive: false,
  regex: false,
  wholeWord: false,
  contextLines: 2,
  maxResults: 2000,
});
// result.matches[i] = { path, line, column, text, matchStart, matchEnd, before, after }
// result.truncated, result.filesScanned, result.filesMatched, result.elapsedMs, result.errors
```

`line` и `column` — с 1, счёт в символах. `maxFiles`, `maxFileSize` ограничивают обход. Поиск идёт по Rust-стороне, не читает бинарные файлы и не держит IDE в JS-цикле.

```js
const sub = await tools.watch(projectPath, (changes) => {
  for (const { kind, path } of changes) {
    // kind: 'created' | 'modified' | 'removed' | 'accessed' | 'any' | 'other'
  }
}, { recursive: true, debounceMs: 120 });
ctx.subscriptions.add(sub);
```

События пакетируются по паузе тишины: сохранение файла даёт один вызов, а не четыре. `watchList()` возвращает активные наблюдатели.

### 7.4. `pty` — терминал

```js
const pty = await ctx.services.get('pty');
const proc = await pty.spawn({ cwd: projectPath, cols: 120, rows: 30 });

proc.onData((chunk) => term.write(chunk));
proc.onExit((code) => term.write(`\r\n[exit ${code}]\r\n`));
term.onData((data) => void proc.write(data));
void proc.resize(term.cols, term.rows);

ctx.subscriptions.add(proc);
const history = await proc.replay();   // последние ~512 КБ вывода
```

| Метод | |
|---|---|
| `spawn(options?)` | `{ shell?, args?, cwd?, env?, cols?, rows? }` → `PtyProcess` |
| `list()` | `PtyInfo[]` |

`PtyProcess`: `id`, `pid`, `write(data)`, `resize(cols, rows)`, `kill()`, `replay()`, `onData`, `onExit`, `onError`, `dispose()`.

UTF-8 декодируется в ядре: русский текст и эмодзи не рассыпаются, даже если символ разорван между чанками. `list()` возвращает и завершённые сессии (`alive: false`) — их вывод доступен через `replay()`. Завершённых сессий в памяти не больше 16.

### 7.5. `proc` — процессы без PTY

Для сборки, линтеров, CLI-тулчейнов и языковых серверов. Нет интерактивности, зато есть код возврата.

```js
const proc = await ctx.services.get('proc');
const build = await proc.spawn({
  program: 'cargo',
  args: ['build'],
  cwd: projectPath,
  shell: false,     // true — запустить через cmd /C или sh -c
  stdin: false,
});

build.onData((chunk) => output.append(chunk));
const code = await build.done;

if (!(await proc.which('cargo'))) {
  // компилятор не установлен — покажите это, а не os error 2
}
```

`stdout` и `stderr` сводятся в один поток: для сборки важен общий порядок. `ProcHandle`: `id`, `pid`, `write(data)`, `kill()`, `replay()`, `done`, `onData`, `onExit`, `onError`, `dispose()`. `which(program)` ищет программу в `PATH` и учитывает расширения. Завершённые процессы вытесняются по счётчику, как и сессии PTY.

### 7.6. `serial` — платы и контроллеры

```js
const serial = await ctx.services.get('serial');
const ports = await serial.listPorts();
// [{ name: 'COM3', kind: 'usb', manufacturer, product, serialNumber, vid, pid }]

const port = await serial.open('COM3', {
  baudRate: 115200,
  dataBits: 8,
  parity: 'none',        // 'none' | 'odd' | 'even'
  stopBits: 1,           // 1 | 2
  flowControl: 'none',   // 'none' | 'hardware' | 'software'
  timeoutMs: 20,
});

port.onData((bytes) => { /* Uint8Array */ });
await port.write(new Uint8Array([0x01, 0x02]));
await port.setSignals({ dtr: false, rts: true });   // сброс в загрузчик
ctx.subscriptions.add(port);
```

`SerialHandle`: `id`, `portName`, `write(Uint8Array)`, `setSignals({ dtr?, rts? })`, `close()`, `onData`, `onExit`, `onError`, `dispose()`. `list()` — список имён открытых портов.

### 7.7. `shell` — интеграция с проводником Windows

| Метод | Что делает |
|---|---|
| `integrate()` | прописать пункт «Открыть в LAST WORK TABLE» в реестр |
| `unintegrate()` | убрать пункт |
| `status()` | `{ installed, exe, keys }` |
| `launchPath()` | путь, с которым открыто окно, или `null` |

Запись идёт в `HKEY_CURRENT_USER\Software\Classes` и не требует прав администратора. Установщик добавляет пункт сам, а для портативной сборки есть однократная страховка при первом запуске; маркер `shell-integration.json` не даёт вернуть пункт после ручного выключения.

### 7.8. `plugins.install` и `plugins.registry`

`plugins.install`:

| Метод | Что делает |
|---|---|
| `installFromZip(archivePath)` | `InstallResult`: `{ id, name, version, path, files, replaced }` |
| `uninstall(pluginId)` | удалить пользовательский плагин; встроенные не удаляются |
| `setEnabled(pluginId, enabled)` | включить или отключить; возвращает список отключённых |
| `disabled()` | список отключённых id |
| `userDir()` | каталог пользовательских плагинов |

`plugins.registry`:

| Метод | Что делает |
|---|---|
| `list()` | `PluginInfo[]`: `id`, `name`, `version`, `description?`, `source`, `root`, `valid`, `error?`, `enabled`, `active`, `mtime?` |
| `diagnostics()` | `[{ id, path, error }]` — почему плагины не загрузились |
| `roots()` | `[{ kind, path }]` — какие каталоги просматриваются |
| `rescan()` | перечитать каталоги плагинов |

Установка из архива проверяет пути (без `..` и абсолютных), размер архива до 64 МБ, распакованный объём до 256 МБ, число файлов до 5000, валидность манифеста, совпадение `id` с папкой и наличие файла входа. Замена существующей версии атомарна: старая уходит в резервную папку, новая встаёт на место; при сбое старая возвращается.

### 7.9. `vendor.xterm`

`{ Terminal, FitAddon }` из `@xterm/xterm` — чтобы плагин терминала не тащил свою копию библиотеки. CSS xterm подключает сам плагин.

---

## 8. Capabilities: известные контракты

Capability — рекомендованный способ дать другим плагинам свой API. Ниже — контракты встроенных провайдеров. Типы фронтенд-части лежат в `src/core/plugin/capabilities.ts` и доступны в JSDoc.

| Id | Версия | Кто даёт | Что внутри |
|---|---|---|---|
| `syntax.api` | 1.0.0 | `syntax` | реестр языков и документов подсветки |
| `editor.api` | 1.3.0 | `editor` | вкладки, файлы, диагностика, автодополнение, произвольные вкладки |
| `menu.api` | 1.1.0 | `menubar` | добавление и снятие меню и пунктов |
| `explorer.api` | 1.2.0 | `explorer` | пункты контекстного меню, перехват открытия, история проектов |
| `lsp.api` | 1.1.0 | `lsp` | запрос автодополнения, готовность и состояние серверов |

### 8.1. `syntax.api`

```js
const { api: syntax } = await ctx.capabilities.waitFor('syntax.api');

syntax.register({ id: 'python', name: 'Python', extensions: ['py'], tokenizeLine, startState });
syntax.list();                       // [{ id, name, extensions, filenames }]
syntax.detect('main.rs', 'use std;'); // { id: 'rust', name: 'Rust' } | null
syntax.get('rust');                  // провайдер или null
syntax.unregister('python');         // boolean
syntax.document(path);               // TokenizedDocument | null
syntax.open(path, text, languageId?); // TokenizedDocument (пересоздаёт документ)
syntax.close(path);
syntax.setLanguage(path, languageId); // boolean
syntax.tokens(path, line);           // SyntaxToken[]
syntax.html(path, line);             // HTML с классами tok-*
```

| Поле/метод | Описание |
|---|---|
| `tokenTypes` | список допустимых типов токенов |
| `register(provider)` | `{ ok, error? }`. При отказе причина пишется в лог |
| `list()` | `[{ id, name, extensions, filenames }]` |
| `size` | число зарегистрированных языков |

`SyntaxToken`: `{ start, end, type }`, смещения в символах строки, `end` не включён.
Типы: `comment`, `string`, `template`, `number`, `keyword`, `type`, `namespace`, `function`, `variable`, `property`, `constant`, `operator`, `punctuation`, `tag`, `attribute`, `decorator`, `regexp`, `macro`, `lifetime`, `invalid`. Неизвестный тип токен делает `invalid`.

`LanguageProvider` — объект с полями `id` (обязательно), `name`, `extensions` (без точки), `filenames` (точные имена вроде `Cargo.toml`), `aliases`, `firstLine` (RegExp для shebang), `startState()`, `tokenizeLine(line, state, lineIndex)` → `{ tokens, state }`, `languageConfiguration`. `state` может быть любым значением и передаётся в следующую строку; документ кэширует токены по строкам и пересчитывает только изменившиеся.

`TokenizedDocument`: `provider`, `lineCount`, `setText(text, fromLine?)`, `setProvider(provider)`, `tokensOf(line)`, `textOf(line)`, `htmlOf(line)`. Токены санитизируются: пересечения отбрасываются, выход за границы строки обрезается. Языков в реестре не больше 200.

Событие `syntax:changed` (`{ id }`) уходит при регистрации и снятии языка — редактор перерисовывает открытые документы. При закрытии файла `editor:closed` документ удаляется.

### 8.2. `editor.api`

```js
const editor = (await ctx.capabilities.waitFor('editor.api'))?.api;

await editor.open('C:\\p\\main.rs', { line: 12 });
editor.getActive();          // путь активной вкладки или null
editor.listTabs();           // [{ path, name, dirty, active }]
await editor.save();         // Promise<boolean>
await editor.saveAll();      // Promise<number> — сколько файлов сохранено
await editor.reload(path);   // Promise<boolean> — перечитать с диска
await editor.close(path);    // Promise<void>
editor.revealLine(path, 12);
editor.setLanguage(path, 'rust');             // boolean
editor.setDiagnostics(path, diagnostics);     // void
editor.getDiagnostics(path);                  // diagnostics
editor.setCompletionProvider(provider | null); // void
```

| Метод | Описание |
|---|---|
| `open(path, { name?, line? })` | открыть файл вкладкой; `name` перекрывает подпись, `line` прокручивает к строке |
| `close(path)` / `save()` / `saveAll()` / `reload(path)` | закрыть, сохранить, сохранить всё, перечитать |
| `getActive()` / `listTabs()` | активная вкладка и список `EditorTabInfo` |
| `getDiagnostics(path)` / `setDiagnostics(path, list)` | диагностика в координатах редактора (1-based) |
| `setCompletionProvider(fn)` | внешний источник автодополнения; `null` — вернуться к словам |
| `openView(id, name, spec)` | вкладка с произвольным содержимым: `{ render(), onDispose?, tooltip? }` |
| `isViewOpen(id)` | открыта ли вкладка-превью |

`EditorDiagnostic`: `{ line, column, endLine, endColumn, message, severity }`, где `severity` — `error`, `warning` или `info`. Диагностика показывается подчёркиванием и в счётчике вкладки.

`CompletionContext` для провайдера: `{ path, value, offset, line, column, word }`; `line` и `column` — с 1, `offset` — сдвиг в строке целиком. Провайдер возвращает `CompletionItem[]`: `{ label, detail?, insertText?, kind? }`. `kind` — для иконки: `keyword`, `function`, `method`, `variable`, `field`, `type`, `class`, `interface`, `module`, `property`, `constant`, `snippet`, `text`. Ошибка провайдера не ломает редактор: показываются слова из документа.

Команды редактора: `editor.save`, `editor.saveAll`, `editor.close`, `editor.undo`, `editor.redo`, `editor.tabs`, `editor.active`, `editor.diagnostics`, `editor.setLanguage`, `editor.toggleAutosave`, `editor.autosaveEnabled`, `editor.revealLine`. Горячие клавиши: `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+W`, `Ctrl+Z`, `Ctrl+Y`, `Ctrl+Shift+Z` (приоритет 10).

### 8.3. `menu.api`

```js
const menu = (await ctx.capabilities.waitFor('menu.api'))?.api;

const off = menu.addMenu({
  label: 'Инструменты',
  items: [
    { label: 'Собрать', command: 'my.build', keys: 'Ctrl+B' },
    { label: 'Флажок', command: 'my.toggle', state: 'my.toggleState' },
    { label: 'Вложенное', submenu: [{ label: 'Пункт', command: 'my.item' }] },
  ],
});
menu.addItem('Помощь', { label: 'Мой раздел', command: 'my.help' });
menu.list();       // [{ label: 'Файл', itemCount: 8 }, …]
menu.open('Файл'); // boolean
menu.closeAll();
menu.removeOwner('my-plugin');
```

`MenuItemSpec`: `label`, `command?`, `keys?` (только подпись), `checked?`, `enabled?`, `state?` (id команды, возвращающей boolean для галочки; читается при каждом открытии), `submenu?`, `separator?`. `MenuSpec` — `{ label, items }`. Пункт без зарегистрированной команды не показывается: команда соседнего плагина может появиться позже. `removeOwner(owner)` снимает все пункты владельца.

`menubar` дополнительно понимает в `MenuItemSpec`:

- `data` — аргумент команды (`commands.execute(command, data)`): один пункт-шаблон обслуживает список путей;
- `dynamicSubmenu: () => Promise<MenuItemSpec[]>` — список запрашивается при каждом открытии подменю; если функция вернула пустой массив, подменю не появляется.

Пункт с `submenu` или `dynamicSubmenu` получает стрелку `▸` и подменю по наведению, как в нативном меню. Вложенное подменю живёт в `document.body` и позиционируется так, чтобы не уйти за край окна. Меню закрывается по клику вне, по Esc и при открытии другого меню; в открытом меню работают стрелки вверх/вниз.

### 8.4. `explorer.api`

```js
const explorer = (await ctx.capabilities.waitFor('explorer.api'))?.api;

ctx.subscriptions.add(
  explorer.addMenuItem({
    label: 'Открыть превью',
    when: ({ isDir, name }) => !isDir && name.endsWith('.md'),
    run: ({ path }) => void openPreview(path),
  }),
);

ctx.subscriptions.add(
  explorer.addOpenHandler(({ path, isDir }) => {
    if (isDir || !isImage(path)) return false;
    void openImage(path);
    return true;
  }),
);

explorer.rootPath();        // корень открытого проекта или null (синхронно)
explorer.recentProjects();  // Promise<string[]> — свежие первыми, до 10
```

`addMenuItem(spec)` возвращает `Disposable` и добавляет пункт в контекстное меню файла или папки. `when` вызывается при каждом открытии меню; по умолчанию — всегда. `run` получает `{ path, isDir, name }`.

`addOpenHandler(handle)` перехватывает открытие файла **до** события `explorer:fileOpen`: `true` означает «файл открыт мной», редактор его не получит. Обработчик, бросивший исключение, считается отказавшимся — файл откроется обычным путём.

### 8.5. `lsp.api`

```js
const lsp = (await ctx.capabilities.waitFor('lsp.api'))?.api;
lsp.isReady('rust');        // boolean
lsp.state();                // { [languageId]: { ready, status, pid, error?, command? } }
await lsp.completion('rust', path, text, line, column); // CompletionItem[]
await lsp.restart('rust');  // перезапуск по languageId
```

Команды плагина `lsp`: `lsp.state`, `lsp.status`, `lsp.restart`, `lsp.setServers`, `lsp.available`.

| Команда | Что делает |
|---|---|
| `lsp.state` | снимок состояний `{ ready, status, pid, error? }` по языкам; пишет строку в лог |
| `lsp.status` | доступность программы: `{ configured, installed, command, found, status, pid, error? }` |
| `lsp.available` | какие программы найдены в `PATH` |
| `lsp.setServers` | `{ servers: { rust: { command, args, rootMarkers } } }` — сохранить и перезапустить |
| `lsp.restart` | перезапустить сервер (все или по `languageId`); идёт через `ctx.progress`, при ошибке — тост |

По умолчанию настроены `rust-analyzer` для Rust и `typescript-language-server --stdio` для TypeScript/JavaScript и их JSX-вариантов. Статусы сервера: `starting` → `ready` → `stopped` / `error`, одновременно не больше 4 серверов. Если программы нет в `PATH`, это не ошибка: автодополнение продолжает работать по словам.

---

## 9. Зависимости и порядок активации

Порядок задаёт граф `requires` → `provides` с проверкой версий.

- Провайдеры активируются раньше потребителей — топологическая сортировка.
- Цикл зависимостей — ошибка для участников цикла; остальные плагины активируются.
- Неразрешённая обязательная зависимость (нет провайдера или не подходит версия) — плагин пропускается, причина пишется в лог.
- `optional: true` не участвует в сортировке и не блокирует активацию; такой провайдер ждут через `waitFor` или `onChange`.
- Упавшие на первом проходе плагины пробуются ещё раз после остальных: провайдер мог просто появиться позже.

При деактивации провайдера его capability фиксируются до выгрузки, затем:

1. шина получает `plugin:dependencyLost` с `{ provider, dependents }`;
2. зависимые плагины, потерявшие обязательную capability, каскадно деактивируются.

`activateAll` возвращает управление, когда активация прошла или провалилась у всех; `reload(id)` и `reloadMany(ids)` перезагружают плагины в порядке зависимостей, показывая прогресс.

---

## 10. Версионирование в `requires`

```json
"requires": [{ "id": "editor.api", "version": "^1.2.0" }]
```

| Запись | Смысл |
|---|---|
| без `version` | любая доступная версия |
| `^1.2.3` | major совпадает и версия не меньше |
| `~1.2.3` | major и minor совпадают и версия не меньше |
| `>=1.0.0`, `>1.0.0`, `<=2.0.0`, `<2.0.0` | сравнения |
| `*`, `x`, `""` | любая версия |
| `1.2.3` | точно эта версия |

Версия из `provides[].version` должна совпадать с `api.version`, которую возвращает провайдер, и не быть старше версии самого плагина. Это проверяет `tests/api-versions.test.mjs`.

---

## 11. Стили и тема

Файл стилей из манифеста (по умолчанию `style.css`) подключается к документу как `<style data-plugin-id="my-plugin">` при активации плагина и удаляется при деактивации. Если стиль объявлен, но не прочитан, причина пишется в лог — плагин работает, но выглядит без оформления.

Префиксуйте селекторы, чтобы не задеть соседей:

```css
[data-plugin-id="my-plugin"] .my-button {
  color: var(--ide-fg);
}
```

Слот плагина получает класс `plugin-<id>`, так что `.plugin-my-plugin .my-button` тоже работает. Цвета — из токенов `--ide-*`; не хардкодьте hex.

---

## 12. Ограничения

- **Пакетов нет.** `import x from 'react'` отвергается: плагины грузятся без сборки и без `node_modules`. Свои файлы — можно (относительные пути).
- **Циклы импортов запрещены.** Общий код выносится в третий файл.
- **`trust: "sandboxed"` не поддерживается.** Плагин работает с правами IDE: может читать и писать файлы, запускать процессы, открывать порты.
- **`manifest` заморожен.** Не мутируйте его; нужны значения по умолчанию — копируйте.
- **Ошибки команд и событий не всплывают наружу.** `execute` и шина логируют исключение; используйте `invoke` или `tryExecute`, если нужна причина.
- **Ошибка активации откатывает всё.** Стиль, команды, слоты, capability, IO-выходы, подписки и запись в реестре снимаются; плагин остаётся неактивным с текстом причины.
- **Доступ к файлам не ограничен каталогом проекта.** Всё, что разрешено сервисам, плагин может сделать с файловой системой.

---

## 13. Полный пример

`plugins/counter/plugin.json`:

```json
{
  "id": "counter",
  "name": "Counter",
  "version": "1.0.0",
  "entry": "index.js",
  "inputs":  [{ "id": "increment" }],
  "outputs": [{ "id": "changed" }],
  "provides": [{ "id": "counter.api", "version": "1.0.0" }]
}
```

`plugins/counter/index.js`:

```js
export async function activate(ctx) {
  let value = (await ctx.storage.get('value', 0)) ?? 0;

  const publish = () => {
    void ctx.io.publish('changed', { value });
    ctx.events.emit('counter:changed', value);
  };

  // Кнопка в боковой панели
  const slot = await ctx.ui.slot('sidebar');
  const btn = slot.create('button');
  btn.textContent = `Counter: ${value}`;
  btn.addEventListener('click', () => bump(1));
  slot.element.appendChild(btn);
  ctx.subscriptions.add(slot);

  // Команда
  ctx.subscriptions.add(
    ctx.commands.register('counter.get', () => value, 'Текущее значение'),
  );

  // Входящий IO
  ctx.subscriptions.add(
    await ctx.io.onInput('increment', async (delta) => {
      await bump(Number(delta) || 1);
      return { code: 200 };
    }),
  );

  // Публичный API
  await ctx.capabilities.provide('counter.api', {
    get: () => value,
    onChanged: (fn) => ctx.events.on('counter:changed', fn),
  });

  async function bump(delta) {
    value += delta;
    btn.textContent = `Counter: ${value}`;
    await ctx.storage.set('value', value);
    publish();
  }

  ctx.log.info('счётчик готов');
}
```

---

## 14. Чек-лист автора плагина

- [ ] Имя папки равно `id` в манифесте.
- [ ] Все порты IO (`inputs`/`outputs`) объявлены.
- [ ] Все публикуемые capability (`provides`) объявлены с версией.
- [ ] Все обязательные зависимости (`requires`) объявлены, а необязательные обрабатываются через `waitFor`.
- [ ] `activate` не блокирует запуск и не бросает необработанных ошибок.
- [ ] Каждый `Disposable` отправлен в `ctx.subscriptions.add(...)`.
- [ ] Стили префиксованы `[data-plugin-id="<id>"]` или `.plugin-<id>`.
- [ ] Ошибки сервисов разбираются по коду (`NOT_UTF8`, `NOT_FOUND`, …).
- [ ] Горячие клавиши — через `ctx.keybindings`, а не свой `keydown` на `document`.
- [ ] Диалоги — через `ctx.ui.confirm/prompt`, а не свой модальный слой.
- [ ] Логи — через `ctx.log`, а не `console.log`.
- [ ] Пути — через `ctx.env.platform`, а не склейка строк.
- [ ] Долгие операции — через `ctx.progress.begin` с `done()`/`fail()`.
- [ ] Цвета — через токены темы; свои токены, заданные через `setToken`, возвращены при выгрузке.
- [ ] `npm run plugins:check` и `npm run test:plugins` проходят.

---

## 15. Отладка и тесты

### 15.1. Где смотреть причину

| Инструмент | Что показывает |
|---|---|
| `plugins_diagnostics` (invoke) | почему плагин не попал в список |
| `plugins_registry.list()` | все плагины: валидность, источник, включён, активен |
| `core.logs` (команда) | последние записи лога с источником |
| `core.commands` | все команды с описанием и владельцем |
| `core.keybindings` | все сочетания |
| `%LOCALAPPDATA%\com.aroma.ide\logs\last-work-table.log` | лог бэкенда с ротацией |

```js
// В DevTools или из другого плагина
await window.__TAURI__.core.invoke('plugins_diagnostics');
// [{ id: 'my-plugin', path: '…', error: 'файл входа не найден: index.js' }]
```

Лог ротируется: 2 МБ на файл, хранятся 2 файла. Предупреждения и ошибки бэкенда дублируются в JS-логгер и потому видны в ленте событий.

### 15.2. Типы в плагинах

Плагины проверяются в режиме `checkJs` + `strict`:

```bash
npm run plugins:check
```

Для известных контрактов есть типы:

```js
/** @typedef {import('../../../../src/core/plugin/capabilities').SyntaxApi} SyntaxApi */
/** @typedef {import('../../../../src/core/plugin/capabilities').EditorApi} EditorApi */

const handle = await ctx.capabilities.waitFor('syntax.api');
if (!handle) return;
/** @type {SyntaxApi} */
const syntax = handle.api;
```

Доступны `SyntaxApi`, `EditorApi`, `MenuApi`, `LanguageProvider`, `SyntaxToken`, `SyntaxTokenType`, `CapabilityIds`. `CapabilityIds` содержит имена-константы (`syntax`, `editor`, `menu`), чтобы не печатать их вручную.

### 15.3. Тесты плагина

`tests/harness.mjs` воспроизводит `PluginContext` и минимальный DOM — плагин активируется в Node без браузера.

```js
import { loadPlugins, bundledPluginsDir } from './harness.mjs';
import { join } from 'node:path';

const plugins = bundledPluginsDir();
const bundle = await loadPlugins([join(plugins, 'syntax'), join(plugins, 'syntax-rust')]);
const { api } = await bundle.capabilities.find('syntax.api');

const doc = api.open('main.rs', 'let x: u32 = 0xFF;');
console.log(doc.tokensOf(0));   // [{ start, end, type }, …]

await bundle.deactivate();
```

```bash
npm run test:plugins   # 364 Node-теста: синтаксис, редактор, проводник, LSP, история, инварианты
npm run test:browser   # 162 проверки в Chromium: загрузчик, плагины, редактор
npm run check          # lint + типы + тесты Node
```

Чего Node не умеет — `Blob`, динамический `import()` и настоящий DOM (разбор `innerHTML`, canvas, геометрия). Это проверяет `npm run test:browser` на страницах `tests/browser/`.

### 15.4. Встроенные плагины как примеры

| Плагин | Чему учит |
|---|---|
| `syntax` | capability-провайдер, реестр, документы токенов, многофайловость |
| `syntax-rust` | построчный токенизатор с состоянием: вложенные комментарии, сырые строки |
| `syntax-js` | контекстная токенизация (`/` — деление или регулярка), JSX-режимы |
| `syntax-extra` | фабрика токенизаторов на 22 формата |
| `editor` | фоновая привязка к чужой capability, `textarea`-редактор, измерение каретки, `openView` |
| `lsp` | JSON-RPC поверх stdio, фрейминг, позиции UTF-16, состояния сервера |
| `plugins-manager` | установка из `.zip`, горячее включение, группы, прогресс |
| `environments` | наборы инструментов на проект |
| `snowfall` | canvas-анимация с `pointer-events: none` и `prefers-reduced-motion` |
| `hotkeys` | переопределение сочетаний через `ctx.keybindings` |
| `history` | лента событий из прогресса, логов, LSP и жизненного цикла; снимки файлов |
| `bitcoin` | виджет курса: canvas-спарклайн, кэш, пометка устаревших данных |
| `explorer` | работа с ФС, контекстное меню, наблюдение за файлами |
| `terminal` | PTY, вкладки, перезапуск, `FitAddon` |
| `menubar` | `menu.api` и меню как данные |
| `statusbar` | `ctx.ui.theme.setToken`, подписка на прогресс и `lsp:state` |

---

## 16. Автодополнение и диагностика

### 16.1. Автодополнение без сервера

Без установленного языкового сервера редактор дополняет по словам документа: собирает идентификаторы, сортирует по частоте и предлагает по префиксу. Это работает всегда. LSP добавляет сверху типы, поля, методы и параметры.

### 16.2. Свой провайдер

```js
const editor = await ctx.capabilities.waitFor('editor.api');
if (editor) {
  editor.api.setCompletionProvider(async (context) => {
    // context: { path, value, offset, line, column, word }
    return [{ label: 'mySymbol', detail: 'из моего индекса', kind: 'variable' }];
  });
}
```

Провайдер вызывается при наборе; `Tab` и `Ctrl+Space` открывают список вручную. При ошибке провайдера редактор возвращается к словам документа. `setCompletionProvider(null)` снимает провайдер.

### 16.3. Диагностика

```js
const editor = await ctx.capabilities.waitFor('editor.api');
editor?.api.setDiagnostics('C:\\project\\main.ts', [
  {
    line: 3, column: 5, endLine: 3, endColumn: 12,
    message: 'Переменная не используется',
    severity: 'warning',
  },
]);
```

Или событием, не зная про редактор:

```js
ctx.events.emit('editor:diagnostics', { path, diagnostics });
```

LSP-плагин присылает диагностику именно так; редактор показывает её подчёркиванием и в счётчике вкладки.

### 16.4. Вкладка со своим содержимым

`editor.api.openView(id, name, spec)` открывает вкладку в общей ленте редактора:

```js
editor?.api.openView(`preview:${path}`, `${name} · превью`, {
  tooltip: path,
  render: () => {
    const root = document.createElement('div');
    root.textContent = 'моё содержимое';
    return root;
  },
  onDispose: () => { /* снять подписки, таймеры */ },
});
```

| Параметр | Что значит |
|---|---|
| `id` | ключ вкладки; не обязан быть путём |
| `name` | подпись на вкладке |
| `render()` | создаёт DOM; вызывается один раз и кэшируется |
| `onDispose()` | убрать за собой |
| `tooltip` | подсказка при наведении |

`id` держите отдельным от пути файла: `preview:C:\p\README.md` и сам файл — две разные вкладки. Вкладка-превью не участвует в сохранении и не восстанавливается после перезапуска IDE.

### 16.5. Мини-карта файла

Слева от нумерации, шириной с неё (52 px), на всю высоту окна. Плотные блоки кода видны, пустые участки — нет, отступы сдвигают полоску вправо. Клик и перетаскивание прокручивают редактор.

Карта — canvas: получает текст и токены, отдаёт долю файла (0…1) для прокрутки. При длине больше 4000 строк прореживается с шагом, сохраняя узор «где плотно, где пусто». Цвета — по самому заметному токену через `--tok-*`. Контракт карты проверяется отдельно в `tests/code-map.test.mjs`, без редактора и DOM.

### 16.6. LSP-серверы

Плагин `lsp` запускает сервер по требованию при первом запросе для языка. Настройка — командой `lsp.setServers`:

```js
await ctx.commands.execute('lsp.setServers', {
  servers: {
    rust: { command: 'rust-analyzer', args: [], rootMarkers: ['Cargo.toml'] },
  },
});
```

Корень проекта определяется по `rootMarkers`. При смене проекта серверы перезапускаются. `lsp.status` показывает, найдена ли программа; если нет — автодополнение по словам продолжает работать. Переходы состояния видны в статусбаре (`lsp:state`) и в ленте (`lsp:transition`).

---

## 17. События шины

Штатные события и их полезная нагрузка. Поля, не указанные здесь, считайте внутренними.

| Событие | Кто отправляет | Нагрузка |
|---|---|---|
| `editor:opened` | editor | `{ path, name }` |
| `editor:closed` | editor | `{ path }` |
| `editor:reloaded` | editor, history | `{ path }` |
| `editor:saved` | editor | `{ path }` |
| `editor:activeChanged` | editor | `{ path }` |
| `editor:changed` | editor | `{ path, line, value }` |
| `editor:diagnostics` | lsp | `{ path, diagnostics }` |
| `explorer:rootChanged` | explorer | `{ path }` или `{ path: null }` |
| `explorer:fileOpen` | explorer | `{ path, name }` |
| `explorer:changed` | explorer | `{ path, kind: 'created' \| 'renamed' \| 'removed', from?, isDir }` |
| `explorer:focus` | explorer | `{}` — фокус пришёл в дерево |
| `explorer:blur` | explorer | `{}` — фокус ушёл из дерева |
| `explorer:fsChanged` | explorer | `{ changes }` |
| `explorer:openProject` | menubar | `{ path }` |
| `explorer:closeProject` | menubar | `{}` |
| `syntax:changed` | syntax | `{ id }` |
| `lsp:transition` | lsp | `{ languageId, from, to, status, pid, error?, message, at }` |
| `lsp:state` | lsp | снимок состояний по языкам |
| `lsp:status` | lsp | снимок с доступностью программ |
| `lsp:diagnostics` | lsp | `{ path, diagnostics }` |
| `lsp:restarted` | lsp | `{ languageId?, ok, error? }` |
| `environment:changed` | environments | `{ id, name, env, tools }` |
| `plugins:changed` | plugins-manager | `{ ids }` — перезагрузить плагины |
| `plugin:activated` | ядро | `{ id, version }` |
| `plugin:deactivated` | ядро | `{ id }` |
| `plugin:failed` | ядро | `{ id, error }` |
| `plugin:dependencyLost` | ядро | `{ provider, dependents }` |
| `wiki:changed` | LearnLWT | `{ path }` |

`plugins:changed` из фронтенда (его отправляет менеджер плагинов) и из бэкенда (наблюдатель за файлами) приводит к перезагрузке перечисленных плагинов в порядке зависимостей. Менять плагины можно в любой момент: хост ставит операции в очередь.

---

## 18. Встроенные плагины

### 18.1. `editor` — редактор

- **Файлы** открываются вкладками; `editor.api.open` и событие `explorer:fileOpen` — равноправные входы.
- **Вкладки**: имя с индикатором несохранённого, закрытие с подтверждением для грязной вкладки, колесо/перетаскивание не нужны — вкладки линейные.
- **Подсветка** приходит от `syntax.api`; редактор не знает ни одного языка. Документ открывается для `syntax` по пути и обновляется на каждое изменение. Пока `syntax` не активирован, файл показывается обычным текстом и раскрашивается, когда провайдер появляется.
- **Виртуализация**: в DOM живёт окно строк вокруг вьюпорта (запас 8 строк), нумерация, подсветка и диагностика строятся только для него; выделение вне экрана материализуется в пределах 400 строк. Мини-карта обновляется отложенно (80 мс). Перерисовка идёт через `requestAnimationFrame`.
- **Автодополнение**: словарное всегда, внешнее — от `setCompletionProvider`. `Tab`/`Ctrl+Space` — открыть список.
- **Диагностика**: подчёркивание и счётчик; приходит через `setDiagnostics` или событие.
- **Отмена/повтор** — нативная история `textarea` через команды `editor.undo`/`editor.redo`.
- **Автосохранение** включено по умолчанию, задержка 700 мс; файлы `md`, `txt`, `log`, `csv` не автосохраняются. Состояние хранится в `autosave`; переключается командой `editor.toggleAutosave` и галочкой в меню «Правка».
- **Восстановление**: при старте открываются вкладки из `openTabs`, активной становится `activeTab`; удалённые файлы пропускаются. Карта миниатюры строится заново.
- **Мини-карта и диагностика** описаны в §16.4–16.5.

### 18.2. `explorer` — проводник

- **Дерево** с раскрытием папок, фильтром по имени (подстрока, без учёта регистра; при активном фильтре показываются и скрытые файлы), иконками по типу. Игнорируются `node_modules`, `.git`, `.hg`, `.svn`, `target`, `dist`, `build`, если фильтр пуст.
- **Операции**: новый файл/папка (кнопка «+», контекстное меню, `Ctrl+N`, команды `explorer.newFile`/`explorer.newFolder`), переименование (`F2`), удаление (`Delete`) с подтверждением, копирование пути, «Показать в проводнике», «Открыть в системе».
- **Буфер обмена приложения**: `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, `Ctrl+D` — дубликат. Копирование и перенос работают по выбранному узлу; меню пустого места даёт создание файла и папки в корне проекта.
- **Навигация с клавиатуры**: стрелки вверх/вниз, вправо/влево раскрывают и сворачивают, `Enter` открывает файл или папку.
- **История проектов** — до 10 путей, свежие первыми, без дубликатов (сравнение без учёта регистра). Пишется при каждом открытии проекта. Читается командой `explorer.recent`; меню «Файл → Недавние проекты» берёт её оттуда же.
- **Наблюдение** за корнем проекта через `fs.tools.watch`: изменение файлов во внешнем редакторе обновляет дерево с задержкой и шлёт `explorer:fsChanged`. Событие `explorer:changed` приходит только от операций самого проводника (создание, переименование, удаление).
- **Фокус**: при получении и потере фокуса дерево шлёт `explorer:focus`/`explorer:blur`; `history` по ним включает отмену файловых операций на `Ctrl+Z`.
- **Расширения**: `explorer.api.addMenuItem`, `addOpenHandler`, `rootPath`, `recentProjects`.
- Команды: `explorer.openProject`, `explorer.closeProject`, `explorer.refresh`, `explorer.focusFilter`, `explorer.recent`, `explorer.clearRecent`, `explorer.newFile`, `explorer.newFolder`.

### 18.3. `terminal` — терминал

- Регион `bottom`, `grow: true`; на xterm.js из `vendor.xterm`, с `FitAddon` и `ResizeObserver`.
- Вкладки: «Терминал 1» создаётся при активации, `terminal.new` добавляет ещё; закрытие вкладки завершает её процесс, `terminal.restart` перезапускает процесс, сохраняя историю.
- Тема xterm читается из тех же `--ide-*` и `--tok-*`.
- Настройка оболочки — `terminal.setShell` (`{ shell }`), хранится в `shell`.
- Горячие клавиши: `Ctrl+\`` — новый терминал, `Ctrl+Shift+\`` — фокус в терминал.
- При ошибке запуска PTY сообщение пишется в терминал и в лог, вкладка помечается `error`.

### 18.4. `history` — лента событий и отмена правок

**Лента событий.** Панель в `sidebar` с `dock: 'bottom'`: та же высота, что у терминала, под деревом проводника. Строки идут снизу вверх, с временем, источником и цветом по типу: `info` — циан, `success` — зелёный, `warn` — жёлтый, `error` — магента, `debug` — приглушённый. Источники строк: `ctx.progress` (`done` и `failed`; `start`/`update` не показываются), `ctx.log` и лог бэкенда, `lsp:transition`, события жизненного цикла плагинов. Свои служебные записи `plugin:history` в ленту не попадают.

Кольцевой буфер — 2000 строк; старые вытесняются из памяти и из DOM. Счётчик строк и слоты буфера видны в шапке панели. Управление в шапке:

| Элемент | Команда | Что делает |
|---|---|---|
| `select` типа: `все типы`, `info`, `success`, `warn`, `error`, `debug` | `lifecycle.rows`, `lifecycle.stats` | фильтр по типу; выбранный тип подсвечивает `<select>` |
| `select` источника: `все источники`, плагины | — | фильтр по источнику; варианты появляются по мере событий |
| `⏸` / `▶` | `lifecycle.pause` | автоскролл: остановить или вернуть хвост |
| `⌫` | `lifecycle.clear` | очистить буфер и DOM |
| `📄` | — | прочитать хвост лог-файла сессии (последние 300 строк) через `core.fs` по нажатию |

Фильтры — нативные `<select>`: список рисует браузер поверх окна, и он не обрезается узкой панелью. Строки ленты переносятся целиком (`flex-wrap`), а не рвутся у времени.

Автоскролл держит хвост, пока пользователь не отмотал вверх. Пауза снимает автоскролл; кнопка «продолжить» возвращает хвост и включает его снова. «История сессии» берёт `%LOCALAPPDATA%\<id>\logs\last-work-table.log` через `ctx.env.dirs().log` и `core.fs.readText`; без сервиса или файла показывает предупреждение.

**Снимки файлов.** Параллельно `history` хранит снимки текста для отмены правок: SHA-256 содержимого (отсекает правки, не изменившие текст) плюс сам текст, до 100 шагов на файл, до 200 файлов, файлы больше 2 МБ не историзуются. Снимок берётся после 700 мс тишины или при открытии файла. Команды: `history.undo` — отменить последний шаг активного файла, `history.undoOperation` — отменить последнюю файловую операцию, `history.stats` — размер истории, `history.clear` — очистить.

Файловые операции приходят событием `explorer:changed` с `kind` (`created` → `create`, `renamed` → `rename`, `removed` → `delete`). Отмена удаления возвращает файл с прежним содержимым, отмена переименования — прежний путь, отмена создания — удаляет созданный файл. Каталоги не историзуются (`isDir`).

Пока фокус в дереве проводника, `Ctrl+Z` (приоритет выше редакторского) вызывает `history.undoOperation`; с уходом фокуса регистрация снимается, и действующей снова становится редакторская отмена. В редакторе `Ctrl+Z` остаётся нативным посимвольным.

### 18.5. `statusbar` — статусбар

Регион `statusbar` (`scroll: false`). Показывает:

- активные операции из `ctx.progress`: подпись, процент (если задан), секундомер (обновляется сервисом раз в 500 мс) и SVG-лоадер-нянкет с CSS-анимацией; при `prefers-reduced-motion` анимация отключается;
- ошибки `state: 'failed'` — красным акцентом, с текстом в тултипе и кнопкой «×`, которая вызывает `ctx.progress.dismiss(id)`;
- индикатор LSP по `lsp:state`: приоритет `error` > `starting` > `ready` > `stopped`, в тултипе язык, статус, PID и ошибка.

Цвета — через токены `--ide-statusbar-*`, заданные `ctx.ui.theme.setToken` и возвращённые при выгрузке. Бренд — `◢ LAST WORK TABLE`.

### 18.6. `menubar` — верхнее меню

Регион `topbar`. Меню «Файл», «Правка», «Вид», «Помощь», добавленные через `menu.api`. Пункты приходят из данных: пункт без существующей команды не рисуется, галочки читаются из команд состояния при каждом открытии.

- **Файл**: открыть проект (нативный диалог в Tauri, ручной ввод пути в браузере), недавние проекты, закрыть проект, сохранить/сохранить всё, закрыть файл.
- **«Недавние проекты»** — подменю, список строится при каждом открытии командой `explorer.recent` проводника. Путь показывается целиком (длинный обрезается многоточием, полный — в подсказке). Пункт получает стрелку и открывается по наведению; пустой список честно показывает «Пусто». В конце — «Очистить историю».
- **Правка**: отменить, повторить, автосохранение.
- **Вид**: плагины, окружения, горячие клавиши, курс биткоина, терминал, проводник, LSP.
- **Помощь**: о программе (версия, автор, платформа, путь логов), плагины, установка из `.zip`, добавление IDE в контекстное меню Windows, открыть папку логов.

Горячие клавиши в пунктах — только подпись: саму привязку держит команда. `menubar.file.openRecent` принимает путь строкой или `{ path }`; перед открытием проверяет, что папка ещё существует, и иначе объясняет, почему проект недоступен.

### 18.7. `bitcoin` и `snowfall`

`bitcoin` — виджет в правом нижнем углу через слот `overlay`: canvas-спарклайн за 24 часа, курс и изменение за сутки с CoinGecko (не чаще раза в 60 секунд), кэш последнего ответа в `bitcoin-widget` и пометка устаревших данных. Команды: `bitcoin.toggle`, `bitcoin.refresh`, `bitcoin.state`.

`snowfall` — фон из светящихся снежинок (не больше 180): слой `fixed` с `pointer-events: none`, `prefers-reduced-motion` полностью выключает анимацию. Настройки хранятся в `snowfall`, команды `snowfall.toggle`, `snowfall.configure`, `snowfall.state`.

### 18.8. Иконки файлов

Проводник рисует иконку по типу: `main.rs` — 🦀, `style.css` — `#`, `package.json` — 📦, `README.md` — 📖. Точное имя важнее расширения (`package.json` — манифест npm, а не просто json), папка отличается от открытой папки. Цвет задаётся в `explorer/lib/icons.js`.

---

## 19. Установка и управление плагинами

### 19.1. Менеджер плагинов

Панель «Плагины» в боковой области (`plugins.open`, `Ctrl+Shift+P`, «Вид → Плагины…»): список всех плагинов с версией, источником и состоянием. Отсюда можно:

| Действие | Как |
|---|---|
| установить из архива | «Установить из .zip» или команда `plugins.installZip` |
| включить/отключить | переключатель — применяется сразу, без перезапуска |
| удалить | только для установленных пользователем |
| обновить список | «Обновить» или команда `rescan` |

Отключение не удаляет файлы. Менеджер не выключает сам себя при активации группы и держит собственную горячую клавишу — так выход остаётся всегда.

### 19.2. Формат архива

```
my-plugin/
├── plugin.json     # обязателен
├── index.js        # обязателен
├── lib/…           # модули
└── style.css
```

Манифест может лежать в корне архива или в единственной папке плагина. Если `plugin.json` несколько — установка отвергается.

### 19.3. Что проверяется при установке

| Проверка | Зачем |
|---|---|
| путь без `..` и абсолютных путей | иначе архив запишет файл вне каталога плагина |
| размер до 64 МБ, распакованный до 256 МБ | защита от «zip-бомбы» |
| не больше 5000 файлов | то же |
| `plugin.json` валиден | иначе плагин установится и не загрузится |
| `id` совпадает с именем папки | этого требует сканер |
| файл `entry` существует | то же |

Ошибка называет конкретную причину.

### 19.4. Группы плагинов

Группа — именованный список id, хранится в `ctx.storage` плагина `plugins-manager` под ключом `plugin-groups`:

```json
{
  "groups": [
    { "id": "group-1700000000000", "name": "Работа", "plugins": ["editor", "explorer"] }
  ],
  "activeTab": "group-1700000000000"
}
```

Активация группы выключает всё, чего в ней нет, и включает её состав: в каждый момент работает ровно один набор. Плагины, которых больше нет, при первом чтении списка вычищаются из групп. Команды: `plugins.activateGroup({ id })`, `plugins.groups()`. Менеджер плагинов остаётся включённым всегда и сообщает об этом в статусе.

---

## 20. Окружения проекта

Один проект требует Node 18, другой Node 22, третий Python 3.11. Окружение — это набор инструментов с путями; при активации его пути идут первыми в `PATH`, а системный путь сохраняется.

```js
await ctx.commands.execute('env.create', {
  name: 'Node 22',
  tools: [{ id: 'node', version: '22.1.0', path: 'D:\\envs\\node22', bin: '' }],
});

await ctx.commands.execute('env.addTool', {
  envId: 'node-22', id: 'node', version: '22.1.0', path: 'D:\\envs\\node22',
});

await ctx.commands.execute('env.activate', 'node-22');
const env = await ctx.commands.execute('env.envFor');  // { PATH: '…;$PATH' }
```

| Команда | Что делает |
|---|---|
| `env.list` | окружения и активное |
| `env.create` | создать окружение |
| `env.addTool` | добавить инструмент (заменяет прежний с тем же `id`) |
| `env.removeTool` | убрать инструмент |
| `env.activate` / `env.deactivate` | переключить |
| `env.remove` | удалить описание (файлы на диске остаются) |
| `env.envFor` | переменные окружения для активного набора (или по id) |
| `env.collapse`, `env.tools`, `env.open` | UI панели и каталог инструментов |

Переменные собираются из `PATH`-инструментов и собственных `env` окружения; активное окружение сохраняется между запусками. Плагин не скачивает инструменты: он управляет тем, что уже лежит на диске. Активация и смена состава отправляют событие `environment:changed` с готовым `env`.

---

## 21. Интеграция с проводником Windows

Пункт «Открыть в LAST WORK TABLE» в контекстном меню папок и файлов появляется после установки (макрос NSIS) или однократно при первом запуске портативной сборки. В меню «Помощь → Добавить IDE в ПКМ…» это переключатель.

| Команда | Что делает |
|---|---|
| `menubar.shell.integrate` | прописать пункт в реестр |
| `menubar.shell.remove` | убрать пункт |
| `menubar.shell.toggle` | добавить или убрать, возвращает новое состояние |
| `menubar.shell.enabled` | установлен ли пункт (для галочки) |

Ключи пишутся в `HKEY_CURRENT_USER\Software\Classes`. Путь передаётся аргументом приложения: папка открывается как проект, файл — вместе с проектом родителя и самим файлом (в новом окне, если IDE уже запущена).

---

## 22. Горячие клавиши

### 22.1. Где живут сочетания

`KeybindingService` в ядре — единственная точка перехвата `keydown`. Плагин регистрирует привязку и получает `Disposable`; сочетание срабатывает, только если зарегистрирована его команда.

### 22.2. Как назначается

Плагин `hotkeys` показывает список привязок и даёт переназначить любую: щёлкните поле, введите сочетание, `Backspace` или `Delete` снимает переопределение, `Escape` закрывает окно. Переопределение — новая привязка с описанием «переопределено» и приоритетом выше встроенных (100), поэтому переназначить можно и занятые редактором `Ctrl+S`/`Ctrl+Z`. При снятии переопределения прежнее сочетание снова действует. Перед назначением проверяется, что сочетание не занято другой командой. Переопределения хранятся в `overrides`.

| Команда | Что делает |
|---|---|
| `hotkeys.open` | открыть окно настройки |
| `hotkeys.list` | все сочетания с владельцем, описанием, флагом `overridden` и `preset` |
| `hotkeys.set` | назначить: `{ command, keys }` или `{ command, keys: '' }` — снять |
| `hotkeys.reset` | снять одно (`{ command }`) или все |
| `hotkeys.presets` | список популярных сочетаний |

### 22.3. Стандартные сочетания

| Клавиши | Действие |
|---|---|
| `Ctrl+S` | сохранить текущий файл |
| `Ctrl+Shift+S` | сохранить всё |
| `Ctrl+Z` | отменить: в редакторе — посимвольно, при фокусе в проводнике — файловую операцию |
| `Ctrl+Y`, `Ctrl+Shift+Z` | повторить |
| `Ctrl+W` | закрыть вкладку |
| `Ctrl+N` | новый файл |
| `Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `Ctrl+D` | копировать, вырезать, вставить, дублировать в проводнике |
| `Ctrl+\``, `Ctrl+Shift+\`` | новый терминал, фокус в терминал |
| `Ctrl+Shift+P` | менеджер плагинов |

В проводнике с клавиатуры: `F2` — переименовать, `Delete` — удалить, `Enter` — открыть, стрелки — навигация и раскрытие.

---

## 23. Превью Markdown (`read_readme`)

ПКМ по `.md` в проводнике → «Открыть превью». Пункт добавляется через `explorer.api.addMenuItem`; сама вкладка открывается через `editor.api.openView`.

**Рендерер свой** (`lib/markdown.js`): плагины грузятся без сборки и без пакетов, поэтому зависимости вроде `marked` недоступны. Поддерживаются заголовки `#`…`######`, абзацы, жирный, курсив, зачёркнутый, `код`, блоки кода с языком, списки с вложенностью, цитаты, горизонтальные линии, ссылки, картинки, таблицы, чек-листы и экранирование.

**Безопасность.** Весь текст экранируется, потом в него вставляется разметка; HTML из файла не проходит. Ссылки проверяются на схему: `javascript:` и `data:` (кроме `data:image/…` в картинках) отвергаются, внешние ссылки получают `target="_blank" rel="noreferrer"`.

У вкладки-превью есть оглавление, если заголовков больше одного. Команды: `markdown.preview({ path })` или строкой, `markdown.render(source)` — HTML без окна.

---

## 24. Учебник проекта (`LearnLWT`)

Локальная вики: страницы Markdown в `.lwt/wiki/` внутри проекта. Открывается из «Помощь → Учебник», читается и правится прямо в IDE.

- При первом открытии создаётся `index.md` с шаблоном; существующие страницы не перезаписываются.
- Список — только `.md`, `index.md` первым.
- Смена проекта (`explorer:rootChanged`) сбрасывает список и перерисовывает открытую панель.
- Новая страница создаётся командой `wiki.newPage`, текущая правится встроенным редактором, `Ctrl+S` сохраняет, `Esc` выходит из правки.

Команды: `wiki.open`, `wiki.newPage`, `wiki.pages` (список `{ name, path }`). Событие `wiki:changed` — `{ path }`. Папка названа `.lwt`, чтобы не занимать распространённое имя `docs` и не мешать в дереве (скрытые каталоги проводник показывает только при активном фильтре).

---

## 25. Просмотр картинок (`image_viewer`)

PNG, JPG/JPEG, GIF, BMP, WebP, ICO, AVIF и SVG открываются вкладкой как изображение: вписывание в окно, масштаб ±, размер в пикселях. ПКМ по картинке даёт «Открыть как картинку» и «Открыть как текст» — второе для SVG и файлов с неверным расширением.

Клик по картинке в дереве не уходит в редактор: `explorer.api.addOpenHandler` спрашивает обработчики до события `explorer:fileOpen`, и `true` означает «открыто мной». Подписка на `explorer:fileOpen` для перехвата не годится — событие уже отправлено.

Файл читается `core.fs.readBinary` и показывается как `data:`-URL с MIME по расширению: CSP запрещает `file://` и разрешает `data:`/`blob:`. Ограничения: файл больше 32 МБ не открывается; ошибка декодирования показывается текстом с предложением открыть как текст; прозрачность видна на клетчатом фоне.

Команды: `image.open`, `image.openAsText`, `image.formats`.

---

## 26. Отладка вида: «плагин работает, но не выглядит»

Подсветка отдаёт классы `tok-*`, а цвета для них живут в `style.css` плагина `syntax`. Если стиль не подключён, разметка верная, а текст одного цвета. Что проверять по порядку:

1. Плагин включён: нет в `disabled.json`, в логе нет «плагин отключён».
2. В манифесте есть `"style": "style.css"` и файл существует.
3. В `document.head` есть `<style data-plugin-id="syntax">`.
4. Вычисленный цвет `.tok-keyword` отличается от цвета обычного текста.

Первые три пункта проверяются в `tests/plugins.test.mjs`, четвёртый — браузерной проверкой «токен окрашен».

Свой стиль может конфликтовать с чужим: префиксуйте селекторы и не задавайте глобальные правила для `body`, `*`, `.ide-*`. Псевдонимы темы `--ide-*` читайте через `var()`, а не копируйте значения.

Отладочный вывод крейтов `tao` и `wry` (строка на каждый кадр) отфильтрован в логе — предупреждения и ошибки остаются. Логи фронтенда пишутся в файл через `app_log`.
