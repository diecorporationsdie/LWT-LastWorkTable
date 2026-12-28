/**
 * Карта кода: полоса слева от нумерации строк.
 *
 * ## Зачем
 *
 * Прокрутка показывает только окно, и в файле на тысячу строк непонятно, где
 * ты и куда двигаться. Карта — это весь файл в высоту окна: видно структуру
 * (плотные блоки кода, пустые участки, отступы), положение окна, и клик по ней
 * прокручивает редактор.
 *
 * ## Почему canvas, а не полоски DOM
 *
 * Полоска на каждую строку — это тысячи узлов, и редактор перестраивает
 * подсветку на каждое нажатие клавиши: добавить к этому ещё тысячи `div`
 * значит получить рывки при наборе. Canvas рисует тот же узор за сотни
 * `fillRect` и не создаёт узлов вовсе.
 *
 * ## Как связана с редактором
 *
 * Карта не знает про `textarea`: она получает текст и токены подсветки, а
 * наружу сообщает **долю** файла (0…1), к которой надо прокрутить. Прокрутку
 * выполняет вид — у него есть поле ввода.
 */

/**
 * Длина строки, которая считается «полной шириной» карты.
 *
 * Строки длиннее всё равно упираются в полную ширину: на карте важно не
 * точное число символов, а «где длинно, где коротко».
 */
const FULL_WIDTH_CHARS = 80;

/**
 * Предел отрисовываемых строк.
 *
 * Файл длиннее прореживаем: на высоте окна физически нет места на десять
 * тысяч полос, а узор «где плотно, где пусто» сохраняется и при выборке
 * каждой N-й строки.
 */
const MAX_DRAWN_LINES = 4000;

/** Отступ влево на уровень вложенности — в пикселях карты. */
const INDENT_PX = 2;

/** Глубже этого вложенность на карте не читается. */
const MAX_INDENT_LEVELS = 10;

/** Поле слева и справа, чтобы полоски не касались границ полосы. */
const PADDING_X = 5;

/** Минимальная ширина полоски: пустая строка не рисуется вовсе. */
const MIN_BAR_PX = 1;

/**
 * Цвет по типу токена: имя CSS-переменной и резервный цвет.
 *
 * Переменные `--tok-*` заводит плагин `syntax`. Если они есть, карта
 * совпадает с подсветкой и меняется вместе с темой; если нет (тесты, ранняя
 * загрузка) — работает резервная палитра той же неоновой темы.
 *
 * @type {Record<string, [string, string]>}
 */
const TOKEN_COLORS = {
  comment: ['--tok-comment', '#6b8aa3'],
  string: ['--tok-string', '#ffd166'],
  template: ['--tok-template', '#ffbf75'],
  number: ['--tok-number', '#ff9f68'],
  keyword: ['--tok-keyword', '#7fe9ff'],
  type: ['--tok-type', '#54ffb0'],
  namespace: ['--tok-namespace', '#63ffb9'],
  function: ['--tok-function', '#9cc8ff'],
  variable: ['--tok-variable', '#c2e7ff'],
  property: ['--tok-property', '#b8e6ff'],
  constant: ['--tok-constant', '#ff9ae8'],
  tag: ['--tok-tag', '#ff7aa8'],
  attribute: ['--tok-attribute', '#ffbf75'],
  regexp: ['--tok-regexp', '#ff6e8a'],
  macro: ['--tok-macro', '#c2a4ff'],
  lifetime: ['--tok-lifetime', '#b7a6ff'],
};

/**
 * Порядок предпочтения при выборе цвета строки.
 *
 * Строка получает цвет самого заметного токена: комментарий важнее
 * пунктуации, ключевое слово важнее переменной. Без приоритетов карта
 * стала бы серой — `punctuation` есть почти в каждой строке.
 */
const TOKEN_PRIORITY = [
  'comment',
  'keyword',
  'string',
  'template',
  'tag',
  'macro',
  'regexp',
  'function',
  'type',
  'namespace',
  'constant',
  'number',
  'attribute',
  'property',
  'variable',
  'lifetime',
];

/** Цвет строки без подсветки. */
/** @type {[string, string]} */
const DEFAULT_COLOR = ['--tok-plain', '#445a73'];

export class CodeMap {
  /** @type {HTMLElement} */
  #root;
  /** @type {HTMLCanvasElement} */
  #canvas;
  /** @type {CanvasRenderingContext2D | null} */
  #ctx = null;
  /** @type {HTMLElement} */
  #viewport;
  /** @type {(fraction: number) => void} */
  #onSeek;

  /**
   * Сводка по строкам: длина, отступ, цвет.
   *
   * Считается один раз при смене текста, а не при каждой отрисовке: карта
   * перерисовывается на прокрутке, десятки раз в секунду.
   *
   * @type {Array<{ length: number; indent: number; color: string }>}
   */
  #rows = [];

  /** Кэш цветов: `getComputedStyle` на каждую строку — это дорого. */
  /** @type {Map<string, string>} */
  #colorCache = new Map();

  #drawScheduled = false;
  #scrollFraction = 0;
  #visibleFraction = 1;
  /** @type {((e: PointerEvent) => void) | null} */
  #onPointerMove = null;
  /** @type {((e: PointerEvent) => void) | null} */
  #onPointerUp = null;
  /** Растяжение canvas под `devicePixelRatio`: иначе линии мыльные. */
  #dpr = 1;
  #disposed = false;

  /**
   * @param {{ onSeek: (fraction: number) => void }} options
   */
  constructor(options) {
    this.#onSeek = options.onSeek;

    this.#root = document.createElement('div');
    this.#root.className = 'aroma-map';
    // Для скринридера это украшение: текст читается в поле ввода.
    this.#root.setAttribute('aria-hidden', 'true');

    this.#canvas = /** @type {HTMLCanvasElement} */ (document.createElement('canvas'));
    this.#canvas.className = 'aroma-map-canvas';

    this.#viewport = document.createElement('div');
    this.#viewport.className = 'aroma-map-viewport';

    this.#root.append(this.#canvas, this.#viewport);

    try {
      this.#ctx = /** @type {any} */ (this.#canvas).getContext?.('2d') ?? null;
    } catch {
      // Canvas может быть недоступен (урезанное окружение, тесты).
      this.#ctx = null;
    }

    this.#bind();
  }

  get element() {
    return this.#root;
  }

  /**
   * Новый текст: пересчитать сводку и перерисовать.
   *
   * @param {string} text
   * @param {any} [syntaxDoc] документ `syntax.api` — источник токенов
   */
  setContent(text, syntaxDoc = null) {
    const lines = text.split('\n');
    const rows = new Array(lines.length);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmedStart = line.length - line.trimStart().length;
      rows[i] = {
        length: line.trim().length,
        indent: Math.floor(trimmedStart / 2),
        color: this.#colorOf(i, syntaxDoc),
      };
    }

    this.#rows = rows;
    this.#scheduleDraw();
  }

  /**
   * Положение окна в файле.
   *
   * @param {number} fraction 0…1 — где окно
   * @param {number} visible 0…1 — какую часть файла оно занимает
   */
  setViewport(fraction, visible) {
    this.#scrollFraction = clamp(fraction, 0, 1);
    this.#visibleFraction = clamp(visible, 0, 1);

    // Минимум 2%: ползунок на 1 пиксель невозможно ни увидеть, ни ухватить
    // мышью в файле на десять тысяч строк.
    const height = Math.max(0.02, this.#visibleFraction) * 100;
    const top = this.#scrollFraction * (100 - height);
    this.#viewport.style.height = `${height}%`;
    this.#viewport.style.top = `${top}%`;
  }

  dispose() {
    this.#disposed = true;
    this.#stopDrag();
    this.#root.remove();
  }

  // --- внутреннее ---------------------------------------------------------

  #bind() {
    this.#root.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      // Курсор становится центром окна: иначе, схватив ползунок за верх,
      // нельзя было бы прокрутить файл до конца.
      this.#seekTo(event);
      this.#startDrag();
    });
  }

  #startDrag() {
    if (this.#onPointerMove) return;

    this.#onPointerMove = (event) => this.#seekTo(event);
    this.#onPointerUp = () => this.#stopDrag();
    this.#root.classList.add('dragging');
    document.addEventListener('pointermove', this.#onPointerMove);
    document.addEventListener('pointerup', this.#onPointerUp);
  }

  #stopDrag() {
    if (this.#onPointerMove) document.removeEventListener('pointermove', this.#onPointerMove);
    if (this.#onPointerUp) document.removeEventListener('pointerup', this.#onPointerUp);
    this.#onPointerMove = null;
    this.#onPointerUp = null;
    this.#root.classList.remove('dragging');
  }

  /** @param {PointerEvent} event */
  #seekTo(event) {
    const rect = this.#root.getBoundingClientRect();
    if (!rect.height) return;
    const fraction = (event.clientY - rect.top) / rect.height;
    this.#onSeek(clamp(fraction, 0, 1));
  }

  #scheduleDraw() {
    if (this.#drawScheduled) return;
    this.#drawScheduled = true;
    requestAnimationFrame(() => {
      this.#drawScheduled = false;
      if (!this.#disposed) this.#draw();
    });
  }

  #draw() {
    const ctx = this.#ctx;
    const canvas = this.#canvas;
    if (!ctx || !canvas) return;

    // Размер берём из `getBoundingClientRect`: `clientWidth` может быть
    // нулём до первой раскладки, и карта осталась бы пустой.
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));

    this.#dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const pxW = Math.max(1, Math.floor(width * this.#dpr));
    const pxH = Math.max(1, Math.floor(height * this.#dpr));
    if (canvas.width !== pxW) canvas.width = pxW;
    if (canvas.height !== pxH) canvas.height = pxH;

    // Масштаб под плотность экрана: иначе на 150% линии размываются.
    ctx.setTransform?.(this.#dpr, 0, 0, this.#dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const rows = this.#rows;
    const total = rows.length;
    if (total === 0) return;

    // Прореживание: очень длинный файл рисуем каждой N-й строкой.
    const step = Math.max(1, Math.ceil(total / MAX_DRAWN_LINES));
    const usable = Math.max(1, width - PADDING_X * 2);
    const rowHeight = Math.max(MIN_BAR_PX, height / (total / step));

    for (let index = 0; index < total; index += step) {
      const source = rows[index];
      // Пустые строки не рисуем: на карте их «видно» отсутствием полоски,
      // и именно это даёт представление о структуре файла.
      if (!source || source.length === 0) continue;

      const indent = Math.min(source.indent, MAX_INDENT_LEVELS) * INDENT_PX;
      const ratio = Math.min(1, Math.max(0.06, source.length / FULL_WIDTH_CHARS));
      const barWidth = Math.max(MIN_BAR_PX, Math.min(usable - indent, ratio * usable));
      const y = (index / total) * height;

      ctx.fillStyle = source.color;
      ctx.fillRect(PADDING_X + indent, y, barWidth, rowHeight);
    }
  }

  /**
   * Цвет строки по её токенам.
   *
   * @param {number} lineIndex
   * @param {any} syntaxDoc
   */
  #colorOf(lineIndex, syntaxDoc) {
    if (!syntaxDoc) return this.#resolve(DEFAULT_COLOR);

    let tokens = [];
    try {
      tokens = syntaxDoc.tokensOf?.(lineIndex) ?? [];
    } catch {
      return this.#resolve(DEFAULT_COLOR);
    }
    if (tokens.length === 0) return this.#resolve(DEFAULT_COLOR);

    const present = new Set(tokens.map((/** @type {any} */ t) => t.type));
    for (const type of TOKEN_PRIORITY) {
      if (!present.has(type)) continue;
      const entry = TOKEN_COLORS[type];
      if (entry) return this.#resolve(entry);
    }
    return this.#resolve(DEFAULT_COLOR);
  }

  /**
   * Взять цвет из темы, если он там есть.
   *
   * @param {[string, string]} entry имя CSS-переменной и резервный цвет
   */
  #resolve(entry) {
    const key = entry[0];
    const cached = this.#colorCache.get(key);
    if (cached) return cached;

    let value = '';
    try {
      const style = getComputedStyle(this.#root);
      value = String(style?.getPropertyValue?.(key) ?? '').trim();
    } catch {
      value = '';
    }

    const color = value || entry[1];
    this.#colorCache.set(key, color);
    return color;
  }
}

/** @param {number} value @param {number} min @param {number} max */
function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}