/**
 * Регрессия редактора на больших файлах — в настоящем браузере (WebView2 на
 * Windows использует тот же Chromium, но проверять нужно оба).
 *
 * ## Что было сломано
 *
 * 1. Подсветка строила по `<div>` на каждую строку и обрывалась на 5000-й
 *    (`MAX_HIGHLIGHT_LINES`), а нумерация строилась на весь файл. На файле
 *    длиннее 5000 строк слои расходились: поле ввода и gutter ехали дальше,
 *    а слой подсветки упирался в свой предел и «замерзал». Выделение в этих
 *    строках существовало в `textarea`, но визуально оставалось пустым.
 * 2. Каждая правка пересобирала все 5000 строк разметки и сводку мини-карты:
 *    длинный кадр на каждое нажатие клавиши.
 * 3. Синхронизация слоёв делалась синхронно в scroll-слушателе: несколько
 *    записей scrollTop подряд — несколько принудительных раскладок.
 *
 * ## Что проверяем
 *
 * - 5000 строк: DOM-узлов строк мало (виртуализация), а не 5000+5000;
 * - после программного скролла на 1000 строк `scrollTop` поля ввода,
 *   подсветки и нумерации совпадает; первая видимая строка текста и её номер
 *   соответствуют друг другу;
 * - canvas мини-карты нарисован и его ползунок сдвинулся вслед за скроллом;
 * - выделение строк 10..20 возвращает непустой текст и смонтировано в
 *   подсветке (существует `.aroma-line` с этим текстом);
 * - выделение вне вьюпорта (6100..6110) после скролла туда тоже видно;
 * - длительность кадра прокрутки и синхронной работы отрисовки в бюджете
 *   16 мс (замер `performance.now()` вокруг обработчика и rAF-интервалы).
 *
 * Запуск: `npm run test:browser` — страница прогоняет проверки сама и пишет
 * итог в `window.__checks`.
 */

import '../../src/styles/base.css';
import '../../src/styles/layout.css';
// Стили редактора — те же, что в поставке (UiHost подключает style.css
// плагина при активации; здесь модуль загружается напрямую, без UiHost).
import '../../src-tauri/resources/plugins/editor/style.css';

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail?: string;
}

const checks: Check[] = [];
const results = document.getElementById('results') as HTMLElement;

function record(name: string, ok: boolean, detail?: string): void {
  checks.push({ name, ok, detail });
}

/** Поддельный документ подсветки: контракт `syntax.api`, без токенизатора. */
function fakeSyntax() {
  const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let lines: string[] = [];
  return {
    setText(text: string) {
      lines = text.split('\n');
    },
    tokensOf(line: number) {
      return line % 3 === 0 ? [{ start: 0, end: 2, type: 'keyword' }] : [];
    },
    htmlOf(line: number) {
      return escape(lines[line] ?? '');
    },
  };
}

interface EditorRig {
  readonly root: HTMLElement;
  readonly input: HTMLTextAreaElement;
  readonly gutter: HTMLElement;
  readonly highlight: HTMLElement;
  readonly map: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly viewport: HTMLElement;
  dispose(): void;
}

let rig: EditorRig | null = null;

/** Поднять настоящий EditorView (модуль редактора) на 5000-строчном файле. */
async function mountEditor(lineCount: number): Promise<EditorRig> {
  const { EditorView } = await import('../../src-tauri/resources/plugins/editor/lib/view.js');
  const stage = document.getElementById('stage') as HTMLElement;
  stage.replaceChildren();
  const global = window as unknown as Record<string, unknown>;
  global.__onChange = 0;
  const view = new (EditorView as any)({
    content: null,
    path: 'C:/proj/big.ts',
    syntaxDoc: fakeSyntax(),
    onChange: () => {
      global.__onChange = (global.__onChange as number) + 1;
    },
    onCursor: () => {},
  });
  // Фикстура собирается тут, а не строкой в тесте: 5000 строк × ~50 символов.
  const lines: string[] = [];
  for (let i = 1; i <= lineCount; i++) {
    lines.push(`let variable${i} = ${i}; // comment line ${i}`);
  }
  view.setValue(lines.join('\n'));
  stage.appendChild(view.element);
  // Метрики считаются по смонтированному полю; в IDE это делает workspace.
  // Старая версия метода не имела — тест должен дойти до поведенческих
  // проверок и упасть на них, а не на отсутствии метода.
  if (typeof view.layout === 'function') view.layout();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const root = stage.querySelector('.aroma-editor') as HTMLElement;
  return {
    root,
    input: root.querySelector('.aroma-input') as HTMLTextAreaElement,
    gutter: root.querySelector('.aroma-gutter') as HTMLElement,
    highlight: root.querySelector('.aroma-highlight') as HTMLElement,
    map: root.querySelector('.aroma-map') as HTMLElement,
    canvas: root.querySelector('.aroma-map-canvas') as HTMLCanvasElement,
    viewport: root.querySelector('.aroma-map-viewport') as HTMLElement,
    dispose: () => {
      view.dispose();
    },
  };
}

async function run(): Promise<void> {
  try {
    const LINE_HEIGHT = 19.5;
    rig = await mountEditor(5000);
    const { input, gutter, highlight, map, canvas, viewport } = rig;

    // --- Узлы: виртуализация -------------------------------------------------
    const gutterLines = gutter.querySelectorAll('.aroma-line-no').length;
    const highlightLines = highlight.querySelectorAll('.aroma-line').length;
    record(
      '5000 строк: gutter не строит узел на каждую строку',
      gutterLines < 200,
      `line-no: ${gutterLines}`,
    );
    record(
      '5000 строк: подсветка не строит узел на каждую строку',
      highlightLines < 200,
      `aroma-line: ${highlightLines}`,
    );

    // --- Программный скролл на 1000 строк -------------------------------------
    input.scrollTop = 1000 * LINE_HEIGHT;
    await new Promise((resolve) => setTimeout(resolve, 120));
    record('скролл: поле ввода на месте', Math.abs(input.scrollTop - 1000 * LINE_HEIGHT) < 2, `${input.scrollTop}`);
    record('скролл: подсветка синхронна', Math.abs(highlight.scrollTop - input.scrollTop) < 1, `highlight=${highlight.scrollTop} input=${input.scrollTop}`);
    record('скролл: нумерация синхронна', Math.abs(gutter.scrollTop - input.scrollTop) < 1, `gutter=${gutter.scrollTop} input=${input.scrollTop}`);

    // Первая видимая строка текста и первая видимая нумерация — одна и та же.
    const firstVisible = (selector: string, host: HTMLElement): HTMLElement | null =>
      [...host.querySelectorAll<HTMLElement>(selector)].find(
        (el) => el.getBoundingClientRect().bottom > host.getBoundingClientRect().top + 6,
      ) ?? null;
    const firstHighlight = firstVisible('.aroma-line', highlight);
    const firstGutter = firstVisible('.aroma-line-no', gutter);
    record(
      'скролл: первая видимая строка текста есть',
      Boolean(firstHighlight && (firstHighlight.textContent ?? '').includes('variable')),
      firstHighlight?.textContent?.slice(0, 44) ?? 'нет',
    );
    record(
      'скролл: текст и нумерация показывают одну строку',
      Boolean(
        firstHighlight &&
          firstGutter &&
          (firstHighlight.textContent ?? '').includes(`variable${firstGutter.textContent} `),
      ),
      `текст=«${firstHighlight?.textContent?.slice(0, 28)}», номер=${firstGutter?.textContent}`,
    );
    record(
      'скролл: первая видимая строка — около 1000-й, а не начало файла',
      Boolean(firstGutter && Number(firstGutter.textContent) >= 995 && Number(firstGutter.textContent) <= 1010),
      `номер=${firstGutter?.textContent}`,
    );

    // --- Canvas-миникарта ------------------------------------------------------
    const mapRect = map.getBoundingClientRect();
    record('карта: полоса видна', mapRect.width > 0 && mapRect.height > 0, `${Math.round(mapRect.width)}×${Math.round(mapRect.height)}`);
    record(
      'карта: canvas отрисован',
      canvas.width > 0 && canvas.height > 0,
      `${canvas.width}×${canvas.height}`,
    );
    const topAfterScroll = Number.parseFloat(viewport.style.top);
    record(
      'карта: ползунок следует за скроллом',
      Number.isFinite(topAfterScroll) && topAfterScroll > 0,
      `top=${viewport.style.top}, height=${viewport.style.height}`,
    );

    // --- Выделение 10..20 (вверху файла, вне текущего вьюпорта) ----------------
    const all = input.value.split('\n');
    const offsetOfLine = (lineNumber: number): number => {
      let offset = 0;
      for (let i = 0; i < lineNumber - 1; i++) offset += all[i].length + 1;
      return offset;
    };
    const start10 = offsetOfLine(10);
    const end20 = offsetOfLine(21) - 1;
    input.focus();
    input.setSelectionRange(start10, end20);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const selectedText = input.value.slice(input.selectionStart, input.selectionEnd);
    record('выделение 10..20: текст непустой', selectedText.length > 100, `len=${selectedText.length}`);
    record(
      'выделение 10..20: начинается со строки 10 и включает строку 20',
      selectedText.startsWith('let variable10 = 10;') && selectedText.includes('let variable20 = 20;'),
      selectedText.slice(0, 40),
    );
    // Выделение смонтировано в подсветке — значит пользователь его видит.
    const visibleSelectionText = [...highlight.querySelectorAll('.aroma-line')]
      .map((el) => el.textContent ?? '')
      .join('\n');
    record(
      'выделение 10..20: строки смонтированы в подсветке',
      visibleSelectionText.includes('let variable10 = 10;') &&
        visibleSelectionText.includes('let variable20 = 20;'),
      `строк в подсветке: ${highlight.querySelectorAll('.aroma-line').length}`,
    );
    // После выделения вне вьюпорта поле могло уехать к выделению — это нормально.
    // Проверяем синхронность на новом месте.
    await new Promise((resolve) => setTimeout(resolve, 120));
    record(
      'выделение 10..20: слои синхронны после автопрокрутки',
      Math.abs(gutter.scrollTop - input.scrollTop) < 1 &&
        Math.abs(highlight.scrollTop - input.scrollTop) < 1,
      `input=${input.scrollTop} gutter=${gutter.scrollTop} highlight=${highlight.scrollTop}`,
    );

    // --- Кадр прокрутки: синхронная работа обработчика и rAF-интервалы ---------
    // Замер вокруг программной установки scrollTop: rAF-цикл кадра делает
    // чтение scrollTop и раскладку окна. Считаем работу, а не sleep таймера.
    const frameWork: number[] = [];
    const origRaf = window.requestAnimationFrame.bind(window);
    const instrumented = (cb: FrameRequestCallback): number =>
      origRaf((time) => {
        const started = performance.now();
        cb(time);
        frameWork.push(performance.now() - started);
      });
    const realRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = instrumented as typeof window.requestAnimationFrame;
    try {
      for (let step = 1; step <= 20; step++) {
        input.scrollTop = (1000 + step * 50) * LINE_HEIGHT;
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
    } finally {
      window.requestAnimationFrame = realRaf;
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
    // Первые кадры включают первичную раскладку нового состояния; берём
    // медиану установившихся кадров.
    const settled = frameWork.slice(2);
    const sorted = [...settled].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const max = sorted[sorted.length - 1] ?? 0;
    record(
      'производительность: медианный кадр прокрутки ≤ 16 мс',
      settled.length > 3 && median <= 16,
      `median=${median.toFixed(1)}ms max=${max.toFixed(1)}ms кадров=${settled.length}`,
    );
    record(
      'производительность: последний кадр прокрутки ≤ 16 мс',
      max <= 16,
      `max=${max.toFixed(1)}ms`,
    );

    // --- Файл длиннее 5000 строк: старый предел подсветки больше не ломает слои
    const big = await mountEditor(8000);
    try {
      big.input.scrollTop = 6500 * LINE_HEIGHT;
      await new Promise((resolve) => setTimeout(resolve, 120));
      record(
        '8000 строк: подсветка продолжает прокручиваться за 5000-й строкой',
        Math.abs(big.highlight.scrollTop - big.input.scrollTop) < 1 &&
          big.highlight.scrollTop > 6000 * LINE_HEIGHT,
        `input=${big.input.scrollTop} highlight=${big.highlight.scrollTop} gutter=${big.gutter.scrollTop}`,
      );
      const lines = big.input.value.split('\n');
      let offset = 0;
      for (let i = 0; i < 6500; i++) offset += lines[i].length + 1;
      let end = offset;
      for (let i = 6500; i < 6510; i++) end += lines[i].length + 1;
      big.input.focus();
      big.input.setSelectionRange(offset, end - 1);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const highlightText = [...big.highlight.querySelectorAll('.aroma-line')]
        .map((el) => el.textContent ?? '')
        .join('\n');
      record(
        '8000 строк: выделение 6501..6510 видно',
        highlightText.includes('let variable6501 = 6501;') &&
          highlightText.includes('let variable6510 = 6510;'),
        `len=${big.input.selectionEnd - big.input.selectionStart}`,
      );
    } finally {
      big.dispose();
    }
  } catch (error) {
    record('редактор: страница упала', false, String(error));
  } finally {
    rig?.dispose();
    rig = null;
  }

  render();
  const failed = checks.filter((c) => !c.ok);
  document.title = failed.length === 0 ? `OK ${checks.length}/${checks.length}` : `FAIL ${failed.length}/${checks.length}`;
  (window as unknown as { __checks: Check[] }).__checks = checks;

  function render(): void {
    const passed = checks.filter((c) => c.ok).length;
    results.replaceChildren();
    const heading = document.createElement('h1');
    heading.textContent = `${passed === checks.length ? '✓' : '✗'} Редактор в браузере: ${passed}/${checks.length}`;
    results.appendChild(heading);
    const list = document.createElement('ul');
    for (const check of checks) {
      const item = document.createElement('li');
      item.className = check.ok ? 'ok' : 'fail';
      item.textContent = `${check.ok ? '✓' : '✗'} ${check.name}`;
      if (check.detail) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = ` — ${check.detail}`;
        item.appendChild(detail);
      }
      list.appendChild(item);
    }
    results.appendChild(list);
  }
}

void run();
