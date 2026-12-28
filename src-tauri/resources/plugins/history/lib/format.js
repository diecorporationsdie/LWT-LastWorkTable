/**
 * Форматирование ленты истории событий (MMO-чат).
 *
 * Чистые функции без DOM: их можно проверить в Node (tests/history.test.mjs).
 * Плагин history остаётся многофайловым: index.js → ./lib/format.js и
 * ./styles.css?raw (загрузчик собирает граф без сборки).
 */

/** @typedef {'info'|'success'|'warn'|'error'|'debug'} LogType */

/**
 * Класс строки по типу: один тип — один класс (и один цвет в style.css).
 * @param {unknown} type
 */
export function rowClassFor(type) {
  const t = /** @type {string} */ (type);
  if (t === 'success' || t === 'warn' || t === 'error' || t === 'debug') return `history-row--${t}`;
  return 'history-row--info';
}

/**
 * Тип события → тип строки MMO-чата. Уровни лога `app:log` (trace/debug/
 * info/warn/error) раскладываются так: trace/debug → debug, warn → warn,
 * error → error, остальное → info.
 *
 * @param {unknown} level
 * @returns {LogType}
 */
export function typeForLevel(level) {
  const value = String(level ?? '').toLowerCase().trim();
  if (value === 'error' || value === 'err') return 'error';
  if (value === 'warn' || value === 'warning') return 'warn';
  if (value === 'debug' || value === 'trace') return 'debug';
  if (value === 'success' || value === 'ok') return 'success';
  return 'info';
}

/**
 * Время для строки: `ЧЧ:ММ:СС` из метки ISO (`2026-12-28T10:15:30.123Z`)
 * или из числа миллисекунд.
 * @param {unknown} at
 */
export function formatTime(at) {
  try {
    if (typeof at === 'number' && Number.isFinite(at)) {
      const d = new Date(at);
      return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    }
    if (typeof at === 'string') {
      const iso = /T(\d{2}:\d{2}:\d{2})/.exec(at);
      if (iso) return iso[1] ?? '--:--:--';
      // Логгер ядра хранит время как `ЧЧ:ММ:СС.ммм` (ISO без даты).
      const clock = /^(\d{2}:\d{2}:\d{2})/.exec(at);
      if (clock) return clock[1] ?? '--:--:--';
    }
  } catch {
    // Кривая дата — не повод падать ленте.
  }
  return '--:--:--';
}

/**
 * Убрать управляющие символы и ограничить длину одной строки.
 * @param {unknown} text
 * @param {number} [maxLength]
 */
export function sanitizeText(text, maxLength = 4000) {
  const raw = String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  return raw.length > maxLength ? `${raw.slice(0, maxLength)}…` : raw;
}

/** @param {string} text */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Кольцевой буфер строк. Старые вытесняются при превышении `capacity` —
 * память плагина не растёт вместе с длиной сессии.
 */
export class RingBuffer {
  /** @type {any[]} */
  #items = [];
  /** @param {number} capacity */
  constructor(capacity) {
    this.capacity = Math.max(1, Math.floor(Number(capacity) || 1));
  }

  get size() {
    return this.#items.length;
  }

  /** @param {any} item */
  push(item) {
    this.#items.push(item);
    if (this.#items.length > this.capacity) {
      this.#items.splice(0, this.#items.length - this.capacity);
    }
  }

  /** @param {any} predicate */
  removeWhere(predicate) {
    const before = this.#items.length;
    this.#items = this.#items.filter((item) => !predicate(item));
    return before - this.#items.length;
  }

  clear() {
    this.#items = [];
  }

  /** @param {(item: any) => boolean} [predicate] */
  toArray(predicate) {
    return predicate ? this.#items.filter(predicate) : [...this.#items];
  }
}
