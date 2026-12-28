# Сборка, запуск и отладка

Что нужно, чтобы собрать LAST WORK TABLE, как прогнать проверки и что делать, когда что-то не запускается.

## Требования

| Инструмент | Версия | Зачем |
|---|---|---|
| Node.js | 20+ | сборка фронтенда и тесты |
| Rust (rustup) | 1.90+ | бэкенд и `tauri-plugin-single-instance` |
| Visual Studio Build Tools 2022 | workload «Desktop development with C++» | линковка MSVC |
| WebView2 | есть в Windows 10/11 | окно приложения |

Точные версии закреплены в `package.json`:

```json
"@tauri-apps/api": "2.13.0",
"@tauri-apps/cli": "2.13.0",
```

Версия крейта `tauri` (`src-tauri/Cargo.toml`, фактическая — в `Cargo.lock`) должна совпадать с ними по минорной версии. Tauri CLI откажется собирать при расхождении. Проверить:

```bash
node -e "const r=n=>require('./node_modules/@tauri-apps/'+n+'/package.json').version; console.log('api',r('api'),'cli',r('cli'))"
grep -A1 'name = "tauri"' src-tauri/Cargo.lock | head -2
```

Если версии разошлись, выровняйте по крейту:

```bash
npm install --save-exact @tauri-apps/api@2.13.0 @tauri-apps/cli@2.13.0
```

## Установка

```bash
npm install
```

## Команды

| Команда | Что делает |
|---|---|
| `npm run tauri dev` | окно Tauri с горячей перезагрузкой фронта |
| `npm run dev` | фронтенд в браузере: Vite на `:1420`. ФС, PTY, процессы и порты недоступны |
| `npm run build` | `tsc` + production-сборка Vite в `dist/` |
| `npm run preview` | локально посмотреть `dist/` |
| `npm run tauri build` | релизный `.exe` и установщик |
| `npm run build:nsis` | только NSIS-установщик (не требует сети) |
| `npm run build:msi` | только MSI (нужен WiX; CLI скачивает его с GitHub) |
| `npm run lint` | ESLint: ядро, плагины, тесты, конфиги |
| `npm run lint:fix` | ESLint с автоисправлениями |
| `npm run plugins:check` | типы плагинов (`checkJs` + `strict`) |
| `npm run test:plugins` | Node-тесты: плагины, ядро, загрузчик, документация |
| `npm run test:backend` | `cargo test` |
| `npm run test:browser` | собрать и прогнать браузерные проверки |
| `npm run test:browser:build` | только собрать страницы проверок |
| `npm run test:browser:serve` | `vite preview` на `:1422` для ручного просмотра |
| `npm test` | Node-тесты + тесты бэкенда |
| `npm run check` | lint + типы + Node-тесты |

Первый `tauri build` занимает 5–15 минут: компилируются зависимости. Дальше инкрементально.

## Артефакты

```
src-tauri/target/release/last-work-table.exe
src-tauri/target/release/bundle/nsis/*-setup.exe
src-tauri/target/release/bundle/msi/*.msi     # если собирали MSI
dist/                                           # фронтенд
```

## Проверки

| Набор | Команда | Объём |
|---|---|---|
| Плагины, ядро, инварианты, документация | `npm run test:plugins` | 358 тестов |
| Настоящий Chromium: загрузчик, плагины, редактор | `npm run test:browser` | 162 проверки (9 загрузчик + 134 плагины + 19 редактор) |
| Бэкенд Rust | `npm run test:backend` | 89 тестов |
| Линт + типы + Node-тесты | `npm run check` | всё сразу |

### Node-тесты

`npm run test:plugins` запускает `tests/*.test.mjs` через встроенный test runner Node. `tests/harness.mjs` воспроизводит `PluginContext` и минимальный DOM, поэтому плагин активируется без браузера.

Что проверяется:

- токенизаторы Rust, JS/TS/JSX и 22 форматов `syntax-extra`;
- редактор: мини-карта, автодополнение, восстановление вкладок и подсветки после перезапуска;
- проводник, поиск, наблюдение, история проектов, меню, горячие клавиши;
- LSP-клиент с поддельным языковым сервером: фрейминг, перевод позиций, диагностика;
- история: формат строк ленты, кольцевой буфер, подписки; отмена правок;
- инварианты ядра: изоляция подписчиков, владение `Disposable`, откат активации, каскад;
- версии API, окна второго экземпляра (`main-2` покрыт capability), ссылки в документации.

### Браузерные проверки

`GraphModuleLoader` опирается на `Blob`, `URL.createObjectURL` и динамический `import()` blob-URL — в Node этого нет. Браузерный прогон проверяет настоящую загрузку плагинов и то, что видит пользователь: DOM, canvas, геометрию слотов, цвета.

```bash
npm run test:browser        # сборка + прогон
npm run test:browser:build  # только собрать в dist-browser-test/
npm run test:browser:serve  # preview на :1422 для ручного просмотра
```

`tests/browser/run.mjs` сам собирает страницы, поднимает `vite preview` на `:1422` (лог — `dist-browser-test/preview.log`), открывает три страницы через `playwright-core` в системном Chrome или Edge и падает на любом `console.error`, `pageerror` или ответе HTTP ≥ 400:

| Страница | Что проверяет |
|---|---|
| `index.html` | загрузчик модулей: относительные импорты, `?raw`, `.json`, отказ от голых импортов и циклов |
| `plugins.html` | плагины в настоящем DOM: менеджер плагинов, снег, окружения, меню и его подменю, история, статусбар, проводник, превью, редактор |
| `editor-scroll.html` | редактор на 5000+ строках: прокрутка, выделение, кадр |

Браузер берётся установленный; путь можно задать переменной `LWT_BROWSER`. Если ни Chrome, ни Edge не найдены, прогон падает с объяснением, а не притворяется зелёным. Это Chromium, а не WebView2: замеры кадров редактора сняты с флагами `--disable-gpu-vsync --disable-frame-rate-limit` и не являются замером WebView2.

### Тесты бэкенда

```bash
cd src-tauri
cargo test
cargo clippy --all-targets
```

89 тестов: файловые операции, поиск, наблюдение, PTY, процессы, порты, хранилище, плагины, логи, потоковый UTF-8. Среди них интеграционные — реальный запуск PTY и процессов, коды возврата, запись в stdin, вытеснение истории сессий. Временные каталоги создаются в `src-tauri/target/test-tmp`, а не в `%TEMP%`: на машинах с ограниченным `%TEMP%` иначе падал бы весь набор.

## Линт и типы

ESLint разбит на наборы по типу кода:

| Набор | Правила |
|---|---|
| `src/**/*.ts` | type-aware (`no-floating-promises`, `await-thenable`, `no-misused-promises`), `consistent-type-imports`, `no-explicit-any` запрещён |
| `src-tauri/resources/plugins/**/*.js` | базовые, `eqeqeq`, `prefer-const`, `no-unused-vars`; типы проверяет `tsc` |
| `tests/**/*.mjs` | базовые |
| `tests/**/*.ts` | базовые, без type-aware: их исполняет Vite |

Плагины проверяются `npm run plugins:check` (`checkJs` + `strict`, `tsconfig.plugins.json`). Type-aware правила в ESLint для плагинов не включены намеренно: за типы отвечает `tsc`, ESLint ловит то, что типы не видят.

## Витрина для скриншотов

`tests/browser/showcase.ts` собирает настоящие встроенные плагины (`explorer`, `syntax`, `syntax-rust`, `editor`, `terminal`, `history`, `statusbar`) в раскладке IDE — не мокап. Терминал — настоящий xterm.js из `node_modules`; PTY подменён заглушкой, которая отдаёт вывод `cargo test` через `onData`, но плагин терминала и его CSS те же, что в приложении. История стоит в колонке проводника (`sidebar`, `dock: 'bottom'`) на одной высоте с терминалом в `bottom`.

Скриншоты для README снимаются так (после сборки браузерных страниц):

```bash
node tests/browser/showcase-shot.mjs   # readme/assets/statusbar.png и readme/assets/history.png
```

`statusbar.png` — весь экран 1280×800; `history.png` — нижняя часть: история под проводником и терминал. Скрипт печатает геометрию слотов (`history.y == bottom.y`, `history.bottom == bottom.bottom`) — если раскладка разъедется, это видно сразу. Страница `showcase` не входит в обязательный прогон.

## Где что лежит

| Что | Путь |
|---|---|
| Лог приложения | `%LOCALAPPDATA%\com.aroma.ide\logs\last-work-table.log` |
| Настройки, история, состояние плагинов | `%APPDATA%\com.aroma.ide\storage\*.json` |
| Пользовательские плагины | `%APPDATA%\com.aroma.ide\plugins\<id>\` |
| Отключённые плагины | `%APPDATA%\com.aroma.ide\plugins\disabled.json` |
| Учебник проекта | `<проект>\.lwt\wiki\` |
| Встроенные плагины в сборке | `plugins\` в ресурсах приложения или рядом с `.exe` |

Лог ротируется: 2 МБ на файл, хранятся 2 файла. Ошибки и предупреждения дублируются событием `app:log`.

## Отладка плагина

Плагин не появился в списке — причина не в тишине:

```js
await window.__TAURI__.core.invoke('plugins_diagnostics');
// [{ id, path, error }]
```

Частые причины:

- имя папки не совпадает с `id` в манифесте;
- битый `plugin.json`;
- файла из `entry` нет;
- `trust: "sandboxed"` — не поддерживается.

Ещё полезно: команда `core.logs` (последние записи лога с источником), `plugins_registry.list()` (все плагины: валиден, включён, активен), менеджер плагинов в интерфейсе.

Правка `index.js`, `style.css` и модулей подхватывается горячей перезагрузкой — перезапуск не нужен. В debug-сборке дополнительно ищется `./plugins/` рядом с `src-tauri/`.

## Типовые проблемы

**Сборка падает на линковке.** Нужны VS Build Tools 2022 с workload «Desktop development with C++».

**`npm run dev` в браузере.** Файлы, терминал, процессы и порты недоступны — вне Tauri нет моста к ОС. Это ожидаемо; интерфейс плагинов при этом работает.

**`tauri build` падает на упаковке MSI.** Нужен WiX, который CLI тянет с GitHub. Собирайте NSIS: `npm run build:nsis`.

**WebView2 падает с `ERROR_BUSY`.** При переносе проекта на другую машину удалите сгенерированное (`target`, `dist`, `node_modules`) и соберите заново: старый профиль WebView2 не освободился.

**Плагин не грузится после добавления модулей.** Сообщение называет файл и причину: «не найден модуль», «циклический импорт», «голой импорт». Пакеты (`react`, `lodash`) не поддерживаются.

**Второй запуск не открывает окно.** Проверьте лог: строка «открыто новое окно» должна появиться. Если окно открылось, но кнопки заголовка и события не работают — это отсутствие прав у метки окна; `capabilities/default.json` обязан покрывать `main` и `main-*`.

**Пункт в меню не работает после установки плагина.** Команда появляется асинхронно; пункты без команды меню не показывает, а при появлении команды меню обновляется при следующем открытии.

**Терминал пустой.** Проверьте лог: `pty '<id>': запущен`. Если процесс завершился мгновенно, вывод доступен через `replay()` — сессия хранит последние ~512 КБ.

**Языковой сервер не отвечает.** `lsp.available` покажет, найдена ли программа в `PATH`. Если нет, автодополнение продолжает работать по словам документа.

**Долгая операция «висит» без признаков жизни.** Плагин должен начинать её через `ctx.progress.begin(label)` и закрывать `done()` или `fail(error)`. `statusbar` покажет операцию с лоадером, `history` — строку в ленте. Handle из `ctx.subscriptions` закроет операцию при выгрузке плагина.

## Интеграция с проводником Windows

Установщик (макрос `NSIS_HOOK_POSTINSTALL` в `src-tauri/windows/hooks.nsh`) прописывает пункт «Открыть в LAST WORK TABLE» в `Directory\shell`, `Directory\Background\shell` и `*\shell`, используя `%1` и `%V`. При удалении ключи снимаются. Для портативной сборки есть однократная страховка `auto_integrate` при первом запуске; маркер `shell-integration.json` не даёт вернуть пункт после ручного выключения. Переключатель в меню — «Помощь → Добавить IDE в ПКМ…».

Записи идут в `HKEY_CURRENT_USER\Software\Classes` и не требуют администратора.
