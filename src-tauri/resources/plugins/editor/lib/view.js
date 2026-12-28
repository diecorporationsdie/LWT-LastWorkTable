/**
 * Вид редактора: `textarea` поверх подсвеченного слоя.
 *
 * Почему так, а не CodeMirror/Monaco: плагин грузится как ESM без сборки, а
 * Monaco — это десятки мегабайт и своя тема. `textarea` даёт нативное
 * поведение ввода (IME, undo, выделение, автозамена, контекстное меню) и
 * работает без зависимостей.
 *
 * Цена решения — всё, что браузер не умеет поверх `textarea`, приходится
 * делать самим: подсветку (слой под текстом), позиционирование попапа
 * (зеркало измерения), подчёркивание диагностик (третий слой) и мини-карту
 * файла (`code-map.js`).
 */

import { CodeMap } from './code-map.js';
import { CompletionPopup, replaceRange } from './completion.js';
import { TextMeasurer } from './measure.js';

/** @typedef {import('./measure.js').CaretPoint} CaretPoint */
/** @typedef {{ line: number; column: number; endLine: number; endColumn: number; message: string; severity: 'error'|'warning'|'info' }} Diagnostic */
/** @typedef {{ label: string; detail?: string; insertText?: string; kind?: string }} CompletionItem */
/**
 * Провайдер автодополнения: получает контекст, возвращает варианты.
 * @typedef {(context: { path: string; value: string; offset: number; line: number; column: number; word: string }) => Promise<CompletionItem[]> | CompletionItem[]} CompletionProvider
 */

/**
 * Окно виртуализации: сколько строк сверху и снизу от видимых держим в DOM.
 *
 * Раньше подсветка строила по `<div>` на каждую строку файла (и обрывалась на
 * 5000-й). На 8000-строчном файле нумерация продолжала ехать, а слой
 * подсветки упирался в свой предел — текст «замерзал», а выделение оставалось
 * невидимым. Теперь в DOM живёт только окно вокруг вьюпорта.
 */
const OVERSCAN_LINES = 8;

/**
 * Выделенный диапазон — тоже часть окна.
 *
 * Небольшое выделение (до стольких строк) держим смонтированным даже вне
 * вьюпорта: пользователь может выделить его программно и прокрутить файл.
 * Огромное (Ctrl+A на 10 000 строк) целиком в DOM не кладём — важна видимая
 * часть, иначе виртуализация теряет смысл.
 */
const MAX_SELECTION_MOUNT = 400;

/**
 * Карта кода — вычислительно дорогой слой: пересчёт сводки на каждую
 * набранную букву не нужен. Обновляем её после паузы в наборе, чтобы кадр
 * ввода оставался в бюджете 16 мс.
 */
const MAP_REFRESH_DELAY_MS = 80;

/** @param {string} s */
export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Найти элемент и проверить, что он есть.
 *
 * `querySelector` возвращает `Element | null`, и в коде «построили DOM — сразу
 * нашли в нём узлы» проверка на `null` бессмысленна: если её нет, это ошибка
 * программиста, а не пользователя. Бросаем сразу и с понятным текстом,
 * вместо `Cannot read properties of null` через 200 строк.
 *
 * @template {Element} T
 * @param {ParentNode} root
 * @param {string} selector
 * @returns {T}
 */
export function qs(root, selector) {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`editor: не найден узел «${selector}»`);
  return /** @type {T} */ (el);
}

export class EditorView {
  /** @type {HTMLElement} */
  #root;
  /** @type {HTMLElement} */
  #gutter;
  /** @type {HTMLElement} */
  #highlight;
  /** @type {HTMLElement} */
  #diagnosticsLayer;
  /** @type {HTMLTextAreaElement} */
  #input;
  /** @type {any} */
  #syntaxDoc = null;
  /** @type {TextMeasurer} */
  #measurer;
  /** @type {CompletionPopup} */
  #popup;
  /** @type {(value: string, line: number) => void} */
  #onChange;
  /** @type {(line: number, column: number) => void} */
  #onCursor;
  /**
   * Провайдер автодополнения. Возвращает варианты или пустой массив.
   * @type {((context: { path: string; value: string; offset: number; line: number; column: number; word: string }) => Promise<CompletionItem[]> | CompletionItem[]) | null}
   */
  #completionProvider = null;
  /** @type {string} */
  #path = '';
  /** @type {Diagnostic[]} */
  #diagnostics = [];
  #renderScheduled = false;
  /** @type {(() => void) | null} */
  #onScroll = null;
  /** @type {((e: KeyboardEvent) => void) | null} */
  #onKeyDown = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  #completionTimer = null;
  /** @type {CodeMap} */
  #map;
  /** @type {HTMLElement} */
  #highlightSizer;
  /** @type {HTMLElement} */
  #gutterSizer;
  /** @type {string[]} */
  #lines = [];
  /** @type {number[]} начала строк в тексте (для offset → строка за O(log n)) */
  #lineStarts = [];
  #lineHeightPx = 19.5;
  #paddingTop = 8;
  /** Ключ смонтированных диапазонов: если не изменился — DOM не трогаем. */
  #renderedKey = '';
  #scrollScheduled = false;
  #disposed = false;
  #maxCols = 1;
  /** @type {ReturnType<typeof setTimeout> | null} */
  #mapTimer = null;
  /** @type {ResizeObserver | null} */
  #resizeObserver = null;

  /**
   * @param {object} options
   * @param {string} options.content
   * @param {string} options.path
   * @param {any} options.syntaxDoc документ из syntax.api
   * @param {(value: string, line: number) => void} options.onChange
   * @param {(line: number, column: number) => void} options.onCursor
   */
  constructor(options) {
    this.#syntaxDoc = options.syntaxDoc;
    this.#path = options.path;
    this.#onChange = options.onChange;
    this.#onCursor = options.onCursor;
    this.#measurer = new TextMeasurer();
    this.#popup = new CompletionPopup();
    // Карта прокручивает редактор: она не знает про `textarea`, поэтому
    // прокидываем ей колбэк, а не сам элемент.
    this.#map = new CodeMap({ onSeek: (fraction) => this.#scrollToFraction(fraction) });
    this.#root = this.#build();
    this.#gutter = qs(this.#root, '.aroma-gutter');
    this.#highlight = qs(this.#root, '.aroma-highlight');
    this.#diagnosticsLayer = qs(this.#root, '.aroma-diagnostics');
    this.#input = qs(this.#root, '.aroma-input');
    // Слои прокручиваются программно (у gutter и подсветки нет своего
    // scroll-слушателя): внутри них только полосы вокруг вьюпорта, а размер
    // прокрутки задаёт «размерный» контейнер на весь файл.
    this.#highlightSizer = document.createElement('div');
    this.#highlightSizer.className = 'aroma-highlight-sizer';
    this.#highlight.appendChild(this.#highlightSizer);
    this.#gutterSizer = document.createElement('div');
    this.#gutterSizer.className = 'aroma-gutter-sizer';
    this.#gutter.appendChild(this.#gutterSizer);
    this.#measurer.mount(qs(this.#root, '.aroma-scroller'));
    this.#popup.mount(qs(this.#root, '.aroma-scroller'));
    this.#bind();
    this.setValue(options.content);
  }

  get element() {
    return this.#root;
  }

  getValue() {
    return this.#input.value;
  }

  /** @param {string} path */
  setPath(path) {
    this.#path = path;
  }

  /**
   * Подключить (или заменить) документ подсветки уже смонтированного вида.
   *
   * Зачем: редактор активируется раньше `syntax`, поэтому вкладки,
   * восстановленные при запуске IDE, сначала рисовались простым текстом —
   * у вида `syntaxDoc` был `null`. Когда `syntax.api` появлялся, движок
   * переоткрывал свои документы, но сам вид не узнавал об этом и оставался
   * без подсветки до повторного открытия вкладки. Теперь `EditorWorkspace`
   * отдаёт новый документ и виду, а тот перерисовывает полотно.
   *
   * @param {any} syntaxDoc
   */
  setSyntaxDoc(syntaxDoc) {
    this.#syntaxDoc = syntaxDoc;
    // `setValue` сбрасывает кэш нарисованных строк и пересчитывает токены
    // с нулевой строки — к этому моменту документ уже содержит текст.
    this.setValue(this.#input.value);
  }

  /**
   * Подключить провайдер автодополнения.
   * @param {CompletionProvider | null} provider
   */
  setCompletionProvider(provider) {
    this.#completionProvider = provider;
  }

  /** @param {Diagnostic[]} diagnostics */
  setDiagnostics(diagnostics) {
    this.#diagnostics = Array.isArray(diagnostics) ? diagnostics : [];
    this.#renderDiagnostics();
  }

  /**
   * Позиция курсора: строка и колонка (1-based) — для статусбара.
   */
  get cursor() {
    const value = this.#input.value;
    const pos = this.#input.selectionStart;
    const before = value.slice(0, pos);
    const line = before.split('\n').length;
    const column = pos - before.lastIndexOf('\n');
    return { line, column, offset: pos };
  }

  /** @param {string} value */
  setValue(value) {
    this.#input.value = value;
    // Полная замена содержимого (перечитывание с диска, смена языка): хвост
    // пересчитывать нельзя — состояние всех строк могло измениться.
    this.#render(0);
    this.#renderDiagnostics();
    this.#notifyCursor();
  }

  /** @param {number} line */
  revealLine(line) {
    const lines = this.#input.value.split('\n');
    const target = Math.max(1, Math.min(line, lines.length));
    let offset = 0;
    for (let i = 0; i < target - 1; i++) offset += lines[i].length + 1;
    this.#input.selectionStart = this.#input.selectionEnd = offset;

    const lineHeight = this.#lineHeight();
    const targetScroll = Math.max(0, (target - 1) * lineHeight - this.#input.clientHeight / 2);
    this.#input.scrollTop = targetScroll;
    this.#syncScrollNow();
    this.#notifyCursor();
    this.focus();
  }

  focus() {
    this.#input.focus();
  }

  /**
   * Пересчитать метрики вёрстки после монтирования в документ или смены темы.
   *
   * В конструкторе `getComputedStyle` для ещё не вставленного в документ поля
   * может вернуть «нормальные» значения, а не реальные. После `appendChild`
   * вид вызывает этот метод, чтобы окно виртуализации совпало с темой.
   */
  layout() {
    this.#refreshMetrics();
    this.#renderedKey = '';
    this.#syncScrollNow();
  }

  /** Открыть автодополнение принудительно (Ctrl+Space). */
  async triggerCompletion() {
    await this.#requestCompletion(true);
  }

  dispose() {
    this.#disposed = true;
    if (this.#onScroll) this.#input.removeEventListener('scroll', this.#onScroll);
    if (this.#onKeyDown) this.#input.removeEventListener('keydown', this.#onKeyDown);
    if (this.#completionTimer) clearTimeout(this.#completionTimer);
    if (this.#mapTimer) clearTimeout(this.#mapTimer);
    this.#mapTimer = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#popup.dispose();
    this.#measurer.dispose();
    this.#map.dispose();
    this.#root.remove();
  }

  #build() {
    const root = document.createElement('div');
    root.className = 'aroma-editor';

    const gutter = document.createElement('div');
    gutter.className = 'aroma-gutter';
    gutter.setAttribute('aria-hidden', 'true');

    const scroller = document.createElement('div');
    scroller.className = 'aroma-scroller';

    const highlight = document.createElement('pre');
    highlight.className = 'aroma-highlight';
    highlight.setAttribute('aria-hidden', 'true');

    // Слой диагностик лежит между подсветкой и вводом: он не перехватывает
    // события и не мешает выделению текста.
    const diagnostics = document.createElement('div');
    diagnostics.className = 'aroma-diagnostics';
    diagnostics.setAttribute('aria-hidden', 'true');

    const input = document.createElement('textarea');
    input.className = 'aroma-input';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('wrap', 'off');
    input.setAttribute('aria-label', 'Редактор кода');

    scroller.append(highlight, diagnostics, input);
    // Порядок важен: карта левее нумерации, как в VS Code. Обе — узкие
    // колонки фиксированной ширины, поэтому они идут до растягиваемого
    // `scroller`.
    root.append(this.#map.element, gutter, scroller);
    return root;
  }

  #bind() {
    this.#input.addEventListener('input', (e) => {
      this.#scheduleRender();
      this.#onChange(this.#input.value, this.cursor.line);
      // Автодополнение по вводу — только если это не вставка/удаление
      // большого куска: `inputType` различает их.
      const type = /** @type {InputEvent} */ (e).inputType ?? '';
      if (type === 'insertText' || type === 'insertCompositionText') {
        this.#scheduleCompletion();
      } else {
        this.#popup.hide();
      }
    });

    // Единственный scroll-слушатель редактора — на текстовом поле (оно и есть
    // единственный scroll-контейнер). В одном rAF-тике читаем его scrollTop
    // и двигаем сразу все слои: подсветку, нумерацию, диагностики и карту.
    this.#onScroll = () => this.#scheduleScrollSync();
    this.#input.addEventListener('scroll', this.#onScroll);

    this.#input.addEventListener('click', () => {
      this.#popup.hide();
      this.#notifyCursor();
    });
    this.#input.addEventListener('keyup', () => this.#notifyCursor());
    this.#input.addEventListener('select', () => {
      this.#notifyCursor();
      // Выделение может выйти за видимое окно (Shift+стрелки): окно должно
      // включить выделенные строки, чтобы выделение не было «невидимым».
      this.#scheduleScrollSync();
    });
    // Уход фокуса закрывает попап: иначе он «висит» поверх другой панели.
    this.#input.addEventListener('blur', () => this.#popup.hide());

    this.#onKeyDown = (e) => this.#handleKeyDown(e);
    this.#input.addEventListener('keydown', this.#onKeyDown);

    // Изменение размера окна меняет число видимых строк — окно виртуализации
    // должно догнать новую высоту, иначе внизу останутся пустые строки.
    if (typeof ResizeObserver !== 'undefined') {
      this.#resizeObserver = new ResizeObserver(() => {
        const before = this.#lineHeightPx;
        this.#refreshMetrics();
        if (before !== this.#lineHeightPx) this.#renderedKey = '';
        this.#scheduleScrollSync();
      });
      this.#resizeObserver.observe(this.#input);
    }
  }

  /** @param {KeyboardEvent} e */
  #handleKeyDown(e) {
    // Попап первым: он перехватывает стрелки и Enter, пока виден.
    if (this.#popup.handleKey(e)) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      this.#indent(e.shiftKey);
      return;
    }

    // Ctrl+Space — показать варианты вручную.
    if (e.key === ' ' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void this.triggerCompletion();
      return;
    }

    /** @type {Record<string, string>} */
    const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
    const closing = pairs[e.key];
    if (closing && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const { selectionStart: start, selectionEnd: end, value } = this.#input;
      if (start === end) {
        // Не дублируем закрывающий символ, если он уже стоит справа.
        if (value[start] === closing) {
          e.preventDefault();
          this.#input.selectionStart = this.#input.selectionEnd = start + 1;
          this.#notifyCursor();
          return;
        }
        e.preventDefault();
        const selected = value.slice(start, end);
        this.#input.value = `${value.slice(0, start)}${e.key}${selected}${closing}${value.slice(end)}`;
        this.#input.selectionStart = this.#input.selectionEnd = start + 1;
        this.#scheduleRender();
        this.#onChange(this.#input.value, this.cursor.line);
        this.#notifyCursor();
      }
    }

    // Enter между `{` и `}` — с отступом на новую строку.
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      const { selectionStart: start, selectionEnd: end, value } = this.#input;
      if (start !== end) return;
      const before = value[start - 1];
      const after = value[start];
      if (
        (before === '{' || before === '[' || before === '(') &&
        (after === '}' || after === ']' || after === ')')
      ) {
        e.preventDefault();
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        const indent = (value.slice(lineStart, start).match(/^[ \t]*/) ?? [''])[0];
        const inner = `${indent}  `;
        const insert = `\n${inner}\n${indent}`;
        this.#input.value = `${value.slice(0, start)}${insert}${value.slice(start)}`;
        this.#input.selectionStart = this.#input.selectionEnd = start + 1 + inner.length;
        this.#scheduleRender();
        this.#onChange(this.#input.value, this.cursor.line);
        this.#notifyCursor();
      }
    }
  }

  /**
   * Отложенный запрос автодополнения: не дёргаем провайдера на каждый символ,
   * иначе LSP-запрос уходит на каждое нажатие.
   */
  #scheduleCompletion() {
    if (this.#completionTimer) clearTimeout(this.#completionTimer);
    this.#completionTimer = setTimeout(() => {
      this.#completionTimer = null;
      void this.#requestCompletion(false);
    }, 60);
  }

  /**
   * Запросить варианты и показать попап.
   * @param {boolean} manual `true` — по Ctrl+Space (показывать даже пустой список)
   */
  async #requestCompletion(manual) {
    const provider = this.#completionProvider;
    if (!provider) return;

    const { line, column, offset } = this.cursor;
    const value = this.#input.value;

    // Слово слева от курсора: по нему фильтруем и его заменяем при вставке.
    const lineStart = value.lastIndexOf('\n', offset - 1) + 1;
    const beforeCursor = value.slice(lineStart, offset);
    const wordMatch = /[A-Za-z0-9_$]+$/.exec(beforeCursor);
    const word = wordMatch ? wordMatch[0] : '';

    let items;
    try {
      items = await provider({
        path: this.#path,
        value,
        offset,
        line,
        column,
        word,
      });
    } catch (e) {
      console.error('[editor] провайдер автодополнения упал', e);
      return;
    }

    if (!Array.isArray(items) || items.length === 0) {
      // Вручную вызванный и пустой — сообщаем, что вариантов нет, но не
      // открываем попап с пустотой: это выглядит как баг.
      if (manual) this.#popup.hide();
      return;
    }

    // Не показываем попап, если курсор уже уехал (пользователь продолжил печатать).
    if (this.cursor.offset !== offset) return;

    const at = this.#measurer.measureVisible(this.#input, offset - word.length);
    this.#popup.show(items.slice(0, 50), at, (item) => {
      const insert = item.insertText ?? item.label;
      replaceRange(this.#input, offset - word.length, offset, insert);
      this.#scheduleRender();
      this.#onChange(this.#input.value, this.cursor.line);
      this.#notifyCursor();
    });
  }

  /** @param {boolean} outdent */
  #indent(outdent) {
    const { selectionStart: start, selectionEnd: end, value } = this.#input;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const nextBreak = value.indexOf('\n', end);
    const lineEnd = nextBreak < 0 ? value.length : nextBreak;
    const block = value.slice(lineStart, lineEnd);

    let next;
    if (outdent) {
      next = block.replace(/^ {1,2}/gm, '');
    } else if (start === end) {
      next = `${block.slice(0, start - lineStart)}  ${block.slice(start - lineStart)}`;
    } else {
      next = block.replace(/^/gm, '  ');
    }

    this.#input.value = `${value.slice(0, lineStart)}${next}${value.slice(lineEnd)}`;
    const delta = next.length - block.length;
    this.#input.selectionStart = start;
    this.#input.selectionEnd = Math.max(start, end + delta);
    this.#scheduleRender();
    this.#onChange(this.#input.value, this.cursor.line);
    this.#notifyCursor();
  }

  #notifyCursor() {
    const { line, column } = this.cursor;
    this.#onCursor(line, column);
  }

  #lineHeight() {
    const style = getComputedStyle(this.#input);
    const lineHeight = Number.parseFloat(style.lineHeight);
    if (Number.isFinite(lineHeight)) return lineHeight;
    const fontSize = Number.parseFloat(style.fontSize) || 13;
    return fontSize * 1.5;
  }

  /** @returns {void} */
  #refreshMetrics() {
    const computed = getComputedStyle(this.#input);
    this.#lineHeightPx = this.#lineHeight();
    this.#paddingTop = Number.parseFloat(computed.paddingTop ?? '') || 8;
  }

  #scheduleScrollSync() {
    if (this.#scrollScheduled || this.#disposed) return;
    this.#scrollScheduled = true;
    requestAnimationFrame(() => {
      this.#scrollScheduled = false;
      if (!this.#disposed) this.#syncScrollNow();
    });
  }

  /**
   * Один тик синхронизации: читаем scrollTop/scrollLeft поля ввода один раз
   * и применяем ко всем слоям. Никаких независимых scroll-слушателей у
   * gutter или подсветки нет.
   */
  #syncScrollNow() {
    const input = this.#input;
    const scrollTop = Number(input.scrollTop) || 0;
    const scrollLeft = Number(input.scrollLeft) || 0;
    // Сначала (пере)рисовываем окно под текущую позицию: высота слоёв должна
    // совпадать с полем ввода до установки scrollTop.
    this.#renderWindow();
    this.#highlight.scrollTop = scrollTop;
    this.#highlight.scrollLeft = scrollLeft;
    this.#gutter.scrollTop = scrollTop;
    this.#diagnosticsLayer.scrollTop = scrollTop;
    this.#diagnosticsLayer.scrollLeft = scrollLeft;
    // Попап привязан к координатам текста: при прокрутке он уехал бы.
    if (this.#popup.visible) this.#popup.hide();
    this.#syncMapViewport();
  }

  /**
   * Передать карте, где сейчас окно.
   *
   * Две доли: положение прокрутки и её размер. Вторая нужна, чтобы ползунок
   * на карте был во столько же раз короче полосы, во сколько окно короче
   * файла — иначе он выглядел бы одинаково в файле на 20 и на 2000 строк.
   */
  #syncMapViewport() {
    const total = Number(this.#input.scrollHeight) || 0;
    const view = Number(this.#input.clientHeight) || 0;
    if (total <= 0) {
      this.#map.setViewport(0, 1);
      return;
    }
    const max = Math.max(1, total - view);
    this.#map.setViewport((Number(this.#input.scrollTop) || 0) / max, Math.min(1, view / total));
  }

  /**
   * Прокрутить так, чтобы доля файла оказалась в центре окна.
   *
   * Вызывается картой при клике и перетаскивании ползунка.
   *
   * @param {number} fraction 0…1
   */
  #scrollToFraction(fraction) {
    const total = Number(this.#input.scrollHeight) || 0;
    const view = Number(this.#input.clientHeight) || 0;
    const max = Math.max(0, total - view);
    // Центр окна на доле `fraction`: сам `scrollTop` — это его верх, поэтому
    // вычитаем половину видимой части.
    const target = fraction * total - view / 2;
    this.#input.scrollTop = Math.min(max, Math.max(0, target));
    this.#syncScrollNow();
    this.focus();
  }

  /**
   * Перерисовать полотно.
   *
   * @param {number} [fromLine] с какой строки текст изменился. `0` — весь файл
   *   (загрузка, перечитывание с диска, смена языка); `undefined` — от курсора.
   */
  #render(fromLine) {
    const value = this.#input.value;
    const lines = value.split('\n');

    if (this.#syntaxDoc) {
      this.#syntaxDoc.setText(value, fromLine ?? Math.max(0, this.cursor.line - 2));
    }

    this.#lines = lines;
    this.#lineStarts = new Array(lines.length);
    let maxCols = 1;
    let offset = 0;
    for (let i = 0; i < lines.length; i++) {
      this.#lineStarts[i] = offset;
      const line = lines[i];
      offset += line.length + 1;
      if (line.length > maxCols) {
        // Табы занимают до двух колонок — для ширины горизонтальной
        // прокрутки важна именно число колонок, а не длина строки.
        let cols = 0;
        for (let j = 0; j < line.length; j++) {
          cols += line[j] === '\t' ? 2 - (cols % 2) : 1;
        }
        if (cols > maxCols) maxCols = cols;
      }
    }
    this.#maxCols = maxCols;
    this.#refreshMetrics();
    // Текст изменился — окно нужно перерисовать даже при том же диапазоне.
    this.#renderedKey = '';
    this.#syncScrollNow();
    this.#scheduleMapRefresh();
    // Диагностики привязаны к строкам: после изменения текста их позиции
    // могли сместиться.
    if (this.#diagnostics.length > 0) this.#renderDiagnostics();
  }

  /**
   * Обновить карту после паузы в наборе (см. MAP_REFRESH_DELAY_MS).
   *
   * Карта — сводка по всему файлу: токены всех строк. Считать её в кадре
   * набора — значит платить десятки миллисекунд за каждый символ. Отложенный
   * пересчёт не мешает вводу и всё равно догоняет текст.
   */
  #scheduleMapRefresh() {
    if (this.#mapTimer) clearTimeout(this.#mapTimer);
    this.#mapTimer = setTimeout(() => {
      this.#mapTimer = null;
      if (!this.#disposed) this.#map.setContent(this.#input.value, this.#syntaxDoc);
    }, MAP_REFRESH_DELAY_MS);
  }

  /**
   * Номер строки (0-based) для смещения в тексте. Бинарный поиск по началам
   * строк: не режем `value.slice(0, offset)` на каждом scroll-тике.
   * @param {number} at
   */
  #lineAt(at) {
    const starts = this.#lineStarts;
    if (starts.length === 0) return 0;
    const offset = Math.max(0, Math.min(at, this.#input.value.length));
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Диапазон строк выделения (0-based, `end` — exclusive). `null`, если
   * выделения нет.
   */
  #selectionLines() {
    const input = this.#input;
    const start = Number(input.selectionStart) || 0;
    const end = Number(input.selectionEnd) || 0;
    if (end <= start) return null;
    const first = this.#lineAt(start);
    const last = this.#lineAt(end - 1) + 1;
    return { start: first, end: Math.max(first + 1, last) };
  }

  /**
   * Диапазоны строк, которые сейчас должны быть в DOM:
   *  - окно вокруг вьюпорта (с запасом OVERSCAN_LINES);
   *  - небольшое выделение целиком (до MAX_SELECTION_MOUNT строк), даже если
   *    оно вне вьюпорта.
   *
   * @returns {Array<{ start: number; end: number }>}
   */
  #mountedBands() {
    const total = this.#lines.length;
    if (total === 0) return [];
    const lh = this.#lineHeightPx;
    const pad = this.#paddingTop;
    const scrollTop = Number(this.#input.scrollTop) || 0;
    const height = Number(this.#input.clientHeight) || lh * 24;
    const firstVisible = Math.max(0, Math.min(total - 1, Math.floor(Math.max(0, scrollTop - pad) / lh)));
    const visibleCount = Math.max(1, Math.ceil(height / lh));
    /** @type {Array<{ start: number; end: number }>} */
    const bands = [
      {
        start: Math.max(0, firstVisible - OVERSCAN_LINES),
        end: Math.min(total, firstVisible + visibleCount + OVERSCAN_LINES + 1),
      },
    ];
    const selection = this.#selectionLines();
    if (selection && selection.end - selection.start <= MAX_SELECTION_MOUNT) {
      bands.push({
        start: Math.max(0, Math.min(total - 1, selection.start)),
        end: Math.min(total, selection.end),
      });
    }
    // Слить пересекающиеся/соседние диапазоны, чтобы не дублировать строки.
    bands.sort((a, b) => a.start - b.start);
    /** @type {Array<{ start: number; end: number }>} */
    const merged = [];
    for (const band of bands) {
      if (band.end <= band.start) continue;
      const last = merged[merged.length - 1];
      if (last && band.start <= last.end) last.end = Math.max(last.end, band.end);
      else merged.push({ ...band });
    }
    return merged;
  }

  /**
   * Перерисовать только окно вокруг вьюпорта. Размер прокрутки задают
   * «размерные» контейнеры на весь файл; внутри — полосы строк с абсолютным
   * `top = start * lineHeight`. Поэтому scrollTop подсветки и нумерации
   * равен scrollTop поля ввода на любой строке, включая файлы > 5000 строк.
   */
  #renderWindow() {
    const lines = this.#lines;
    const total = lines.length;
    const lh = this.#lineHeightPx;
    const bands = this.#mountedBands();
    const key = `${total}:${lh}:${bands.map((b) => `${b.start}-${b.end}`).join(',')}`;
    if (key === this.#renderedKey) return;
    this.#renderedKey = key;

    const totalPx = `${total * lh}px`;
    this.#highlightSizer.style.height = totalPx;
    // Ширина «размерного» контейнера: самая длинная строка в колонках. Без неё
    // горизонтальная прокрутка подсветки ограничилась бы шириной окна, а поле
    // ввода уехало бы вбок одно.
    this.#highlightSizer.style.width = `${this.#maxCols}ch`;
    this.#gutterSizer.style.height = totalPx;

    const html = [];
    const gutterHtml = [];
    for (const band of bands) {
      const top = band.start * lh;
      html.push(`<div class="aroma-highlight-band" style="top:${top}px">`);
      gutterHtml.push(`<div class="aroma-gutter-band" style="top:${top}px">`);
      for (let i = band.start; i < band.end; i++) {
        const content = this.#syntaxDoc ? this.#syntaxDoc.htmlOf(i) : escapeHtml(lines[i]);
        html.push(`<div class="aroma-line">${content || '&#8203;'}</div>`);
        gutterHtml.push(`<div class="aroma-line-no">${i + 1}</div>`);
      }
      html.push('</div>');
      gutterHtml.push('</div>');
    }
    this.#highlightSizer.innerHTML = html.join('');
    this.#gutterSizer.innerHTML = gutterHtml.join('');
  }

  /**
   * Подчеркнуть диагностики.
   *
   * Рисуются отдельным слоем абсолютно позиционированных полос: `textarea`
   * не умеет подсвечивать произвольные диапазоны, а портить подсветку
   * вставкой `<span>` нельзя — слой подсветки общий с текстом.
   */
  #renderDiagnostics() {
    const lines = this.#lines.length ? this.#lines : this.#input.value.split('\n');
    const lineHeight = this.#lineHeight();
    const computed = getComputedStyle(this.#input);
    const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
    const paddingLeft = Number.parseFloat(computed.paddingLeft) || 0;

    const fragment = document.createDocumentFragment();
    for (const diagnostic of this.#diagnostics) {
      const lineIndex = Math.max(0, Math.min(diagnostic.line - 1, lines.length - 1));
      const text = lines[lineIndex] ?? '';
      const startCol = Math.max(0, (diagnostic.column ?? 1) - 1);
      const endCol = Math.max(
        startCol + 1,
        Math.min(text.length, (diagnostic.endColumn ?? text.length + 1) - 1),
      );

      const mark = document.createElement('div');
      mark.className = `aroma-diagnostic aroma-diagnostic-${diagnostic.severity ?? 'error'}`;
      mark.title = diagnostic.message ?? '';
      // Ширина в `ch` — приблизительно, но точнее без измерения каждого
      // символа: диагностика не требует пиксельной точности.
      const width = Math.max(1, endCol - startCol);
      mark.style.left = `calc(${paddingLeft}px + ${startCol}ch)`;
      mark.style.top = `${paddingTop + lineIndex * lineHeight + lineHeight - 2}px`;
      mark.style.width = `${width}ch`;
      fragment.appendChild(mark);
    }

    this.#diagnosticsLayer.replaceChildren(fragment);
    // Замена детей сбрасывает scrollTop — возвращаем синхронизацию.
    this.#diagnosticsLayer.scrollTop = Number(this.#input.scrollTop) || 0;
    this.#diagnosticsLayer.scrollLeft = Number(this.#input.scrollLeft) || 0;
  }

  /**
   * Перерисовка отложена в кадр: на каждое нажатие клавиши перестраивать
   * разметку 5000 строк — заметные рывки при наборе.
   */
  #scheduleRender() {
    if (this.#renderScheduled) return;
    this.#renderScheduled = true;
    requestAnimationFrame(() => {
      this.#renderScheduled = false;
      this.#render();
    });
  }
}
