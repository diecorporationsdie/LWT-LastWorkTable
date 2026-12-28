/**
 * Status bar — неоновый кибер-панк регион статуса.
 *
 * ## Что показывает
 *
 * - активные долгие операции из `ctx.progress` (установка плагина, перезапуск
 *   LSP, обновление дерева, поиск по проекту): подпись, прошедшее время и
 *   лоадер-нянкет (анимированная SVG-кошачья мордочка);
 * - ошибку операции: красный/магентовый акцент, тултип с текстом ошибки и
 *   кнопку «снять» (или `ctx.progress.dismiss(id)`);
 * - состояние языковых серверов LSP из события `lsp:state`: точка-статус
 *   (starting/ready/stopped/error) с тултипом — без захода в меню.
 *
 * ## Почему стили здесь, а не в ядре
 *
 * Плагин владеет регионом `statusbar`: ядро лишь раскладывает регионы. Цвета
 * задаются токенами `UiTheme` (`ctx.ui.theme.setToken`) — это тот же слот и
 * та же тема, что у остальных плагинов; при выгрузке прежние значения
 * возвращаются. Ядро про «кибер-панк» не знает.
 *
 * ## Изоляция
 *
 * Все подписки возвращают `Disposable` и складываются в `ctx.subscriptions`.
 * Обработчики событий не бросают наружу: падение отрисовки не должно ронять
 * шину прогресса или ядро.
 */

/** @typedef {import('../../../../src/core/plugin').PluginContext} PluginContext */
/** @typedef {import('../../../../src/core/services/progress').ProgressInfo} ProgressInfo */

/** Токены темы, которые задаёт плагин (имя → значение). */
const THEME_TOKENS = {
  '--ide-statusbar-bg': '#070b16',
  '--ide-statusbar-fg': '#d8f8ff',
  '--ide-statusbar-accent': '#18e7ff',
  '--ide-statusbar-accent-2': '#ff3bd4',
  '--ide-statusbar-error': '#ff4d6d',
  '--ide-statusbar-success': '#54ffb0',
  '--ide-statusbar-warn': '#ffc857',
  '--ide-statusbar-glow': 'rgba(24, 231, 255, 0.45)',
  '--ide-statusbar-glow-2': 'rgba(255, 59, 212, 0.4)',
};

/** Нянкет-лоадер: маленькая кошачья мордочка (SVG, без внешних картинок). */
const NEKO_SVG = `
<svg class="statusbar-neko" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
  <path d="M3 10 L4.5 2.5 L10 6.5 H14 L19.5 2.5 L21 10 V15.5 C21 19.6 16.9 22 12 22 C7.1 22 3 19.6 3 15.5 Z"
        fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
  <path class="statusbar-neko__eye" d="M7 11.5 L9.5 12.6 L7 13.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="statusbar-neko__eye" d="M17 11.5 L14.5 12.6 L17 13.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M11 15.5 H13 L12 16.6 Z" fill="currentColor"/>
  <path d="M2.5 14.5 H6.5 M17.5 14.5 H21.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
</svg>`;

/** @param {string} owner */
function shortSource(owner) {
  const text = String(owner ?? 'core');
  const withoutPrefix = text.startsWith('plugin:') ? text.slice('plugin:'.length) : text;
  return withoutPrefix.split('/')[0] || 'core';
}

/** @param {number} ms */
function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (seconds < 60) return `${seconds}с`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}м ${String(seconds % 60).padStart(2, '0')}с`;
}

/** @param {ProgressInfo} entry */
function describeError(entry) {
  return entry.error ? `${entry.label}: ${entry.error}` : entry.label;
}

/** @param {any} snapshot */
function summarizeLsp(snapshot) {
  const entries = Object.entries(/** @type {Record<string, any>} */ (snapshot ?? {}));
  if (entries.length === 0) {
    return { status: 'idle', text: 'LSP', title: 'Языковые серверы: нет активных' };
  }
  /** @type {'error'|'starting'|'ready'|'stopped'} */
  let status = 'stopped';
  const lines = [];
  for (const [languageId, state] of entries) {
    const value = /** @type {any} */ (state) ?? {};
    const raw = value.status ?? (value.ready ? 'ready' : value.error ? 'error' : 'stopped');
    lines.push(`${languageId}: ${raw}${value.pid ? ` (pid ${value.pid})` : ''}${value.error ? ` — ${value.error}` : ''}`);
    if (raw === 'error') status = 'error';
    else if (raw === 'starting' && status !== 'error') status = 'starting';
    else if (raw === 'ready' && status === 'stopped') status = 'ready';
  }
  return {
    status,
    text: `LSP ${entries.length}`,
    title: `Языковые серверы:\n${lines.join('\n')}`,
  };
}

/** @param {PluginContext} ctx */
export async function activate(ctx) {
  const theme = ctx.ui?.theme;
  /** @type {Array<[string, string]>} */
  const previousTokens = [];
  if (theme) {
    for (const [name, value] of Object.entries(THEME_TOKENS)) {
      try {
        previousTokens.push([name, theme.token(name)]);
        theme.setToken(name, value);
      } catch (error) {
        ctx.log?.warn?.(`statusbar: не удалось задать токен ${name}`, error);
      }
    }
  }

  let disposed = false;
  const slot = await ctx.ui.slot('statusbar', { scroll: false });
  ctx.subscriptions.add(slot);
  slot.element.replaceChildren();

  const root = document.createElement('div');
  root.className = 'statusbar-cyber';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-label', 'Состояние IDE');

  const brand = document.createElement('div');
  brand.className = 'statusbar-cyber__brand';
  brand.textContent = '◢ LAST WORK TABLE';
  root.appendChild(brand);

  const operations = document.createElement('div');
  operations.className = 'statusbar-cyber__ops';
  operations.dataset.role = 'ops';
  root.appendChild(operations);

  const spacer = document.createElement('div');
  spacer.className = 'statusbar-cyber__spacer';
  root.appendChild(spacer);

  // Индикатор LSP: точка + подпись. До первого события — приглушённый «idle».
  const lsp = document.createElement('div');
  lsp.className = 'statusbar-lsp';
  lsp.dataset.role = 'lsp';
  lsp.dataset.status = 'idle';
  lsp.title = 'Языковые серверы: нет данных';
  const lspDot = document.createElement('span');
  lspDot.className = 'statusbar-lsp__dot';
  lspDot.setAttribute('aria-hidden', 'true');
  const lspText = document.createElement('span');
  lspText.className = 'statusbar-lsp__text';
  lspText.textContent = 'LSP';
  lsp.append(lspDot, lspText);
  root.appendChild(lsp);

  slot.element.appendChild(root);

  /**
   * Создать узел операции. Ошибки остаются до снятия: красный акцент и
   * тултип с текстом; активная — с лоадером-нянкетом и секундомером.
   * @param {ProgressInfo} entry
   */
  function createOperationElement(entry) {
    const el = document.createElement('div');
    el.className = 'statusbar-op';
    el.dataset.progressId = String(entry.id);
    el.dataset.state = entry.state;
    el.dataset.source = shortSource(entry.owner);
    el.title =
      entry.state === 'failed'
        ? `Ошибка: ${describeError(entry)}`
        : `${entry.label} — ${shortSource(entry.owner)}`;

    const loader = document.createElement('span');
    loader.className = 'statusbar-op__loader';
    loader.setAttribute('aria-hidden', 'true');
    loader.innerHTML = NEKO_SVG;
    el.appendChild(loader);

    const label = document.createElement('span');
    label.className = 'statusbar-op__label';
    label.textContent = entry.state === 'failed' ? `✖ ${entry.label}` : entry.label;
    el.appendChild(label);

    if (entry.progress !== null && entry.state === 'running') {
      const percent = document.createElement('span');
      percent.className = 'statusbar-op__percent';
      percent.textContent = `${Math.round(entry.progress * 100)}%`;
      el.appendChild(percent);
    }

    const elapsed = document.createElement('span');
    elapsed.className = 'statusbar-op__elapsed';
    elapsed.textContent = formatElapsed(entry.elapsedMs);
    el.appendChild(elapsed);

    if (entry.state === 'failed') {
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'statusbar-op__dismiss';
      dismiss.textContent = '×';
      dismiss.title = 'Скрыть ошибку';
      dismiss.setAttribute('aria-label', `Скрыть ошибку: ${entry.label}`);
      dismiss.addEventListener('click', () => {
        void ctx.progress.dismiss(entry.id).catch(() => {});
      });
      el.appendChild(dismiss);
    }
    return el;
  }

  /** Полная перерисовка списка операций (он короткий — 1–5 строк). */
  async function renderOperations() {
    if (disposed) return;
    /** @type {ProgressInfo[]} */
    let entries = [];
    try {
      entries = await ctx.progress.list();
    } catch (error) {
      ctx.log?.warn?.('statusbar: список операций недоступен', error);
    }
    if (disposed) return;
    const children = entries.map((entry) => createOperationElement(entry));
    operations.replaceChildren(...children);
    root.dataset.operations = String(entries.length);
    root.dataset.hasError = entries.some((entry) => entry.state === 'failed') ? 'true' : 'false';
  }

  // Подписка на шину прогресса. Обработчик изолирован: сбой отрисовки не
  // должен ломать ProgressService и остальных подписчиков.
  try {
    const sub = await ctx.progress.onDidChange(() => {
      try {
        void renderOperations();
      } catch (error) {
        ctx.log?.warn?.('statusbar: ошибка отрисовки прогресса', error);
      }
    });
    ctx.subscriptions.add(sub);
  } catch (error) {
    ctx.log?.warn?.('statusbar: подписка на прогресс не удалась', error);
  }
  await renderOperations();

  // Состояние LSP: lsp-плагин эмитит `lsp:state` на каждый переход.
  ctx.subscriptions.add(
    ctx.events.on('lsp:state', (payload) => {
      if (disposed) return;
      const summary = summarizeLsp(payload);
      lsp.dataset.status = summary.status;
      lsp.title = summary.title;
      lspText.textContent = summary.text;
    }),
  );

  ctx.subscriptions.add({
    dispose: () => {
      disposed = true;
      // Вернуть исходные значения токенов: статусбар — плагин, его выгрузка
      // не должна оставлять тему изменённой.
      if (theme) {
        for (const [name, value] of previousTokens) {
          try {
            theme.setToken(name, value);
          } catch {
            // Тема могла быть уже удалена вместе с окном.
          }
        }
      }
    },
  });

  ctx.log?.info?.('statusbar: кибер-панк регион готов');
}
