/**
 * Визуальная страница карты кода.
 *
 * Зачем отдельно от `plugins.html`: там проверки, здесь — взгляд на карту
 * глазами. Скриншот `plugins.html` показывает отчёт, а карту нужно увидеть
 * рядом с кодом, с прокруткой и ползунком.
 */

import { CodeMap } from '../../src-tauri/resources/plugins/editor/lib/code-map.js';

/** Демо-файл: разные типы строк, отступы, пустые строки. */
const DEMO = `// Мини-карта файла
// Полоса слева от нумерации строк

import { readFile } from 'node:fs/promises';

/**
 * Загрузить конфигурацию проекта.
 *
 * @param {string} path
 */
export async function loadConfig(path) {
  const text = await readFile(path, 'utf8');

  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(\`не удалось прочитать \${path}: \${error.message}\`);
  }
}

function validate(config) {
  if (!config) return false;
  if (!config.name) return false;

  const entries = Object.entries(config);
  for (const [key, value] of entries) {
    if (value === undefined) {
      console.warn('пустое значение:', key);
    }
  }

  return true;
}

// Дальше — «пустышка» для объёма: карта должна показывать
// структуру длинного файла, а не трёх строк.

export function render(items) {
  const out = [];
  for (const item of items) {
    if (item.hidden) continue;
    out.push(\`<div class="row">\${item.label}</div>\`);
  }
  return out.join('');
}

export function count(items) {
  return items.reduce((acc, item) => acc + 1, 0);
}

export function first(items) {
  return items.length ? items[0] : null;
}

export function last(items) {
  return items.length ? items[items.length - 1] : null;
}

export function isEmpty(items) {
  return Array.isArray(items) && items.length === 0;
}

export function sortBy(items, key) {
  return [...items].sort((a, b) => {
    if (a[key] < b[key]) return -1;
    if (a[key] > b[key]) return 1;
    return 0;
  });
}

export function group(items, key) {
  const map = new Map();
  for (const item of items) {
    const value = item[key];
    if (!map.has(value)) map.set(value, []);
    map.get(value).push(item);
  }
  return map;
}

export function flatten(items) {
  const out = [];
  for (const item of items) {
    if (Array.isArray(item)) out.push(...flatten(item));
    else out.push(item);
  }
  return out;
}

export function unique(items) {
  return [...new Set(items)];
}

export function pick(items, keys) {
  const out = {};
  for (const key of keys) {
    if (key in items) out[key] = items[key];
  }
  return out;
}

export function omit(items, keys) {
  const skip = new Set(keys);
  const out = {};
  for (const [key, value] of Object.entries(items)) {
    if (!skip.has(key)) out[key] = value;
  }
  return out;
}

export function mapValues(items, fn) {
  const out = {};
  for (const [key, value] of Object.entries(items)) {
    out[key] = fn(value, key);
  }
  return out;
}

export function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export function range(from, to) {
  const out = [];
  for (let i = from; i < to; i++) out.push(i);
  return out;
}

export function sum(values) {
  return values.reduce((acc, value) => acc + value, 0);
}

export function average(values) {
  return values.length ? sum(values) / values.length : 0;
}

// Конец демо-файла
`;

const host = document.getElementById('host');
const mapHost = document.getElementById('map');

/** Строки демо-файла: нужны и нумерации, и токенизатору, и карте. */
const lines = DEMO.split('\n');

/**
 * Простейший «токенизатор» для демо.
 *
 * Настоящая подсветка живёт в плагине `syntax`; здесь нужен только тип
 * строки, чтобы карта показала цвета. Без него все полоски были бы серыми,
 * и было бы непонятно, различает ли карта блоки кода и комментарии.
 *
 * @param {string} line
 */
function tokensOf(line) {
  const trimmed = line.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
    return [{ type: 'comment' }];
  }

  const tokens = [];
  if (/["'`]/.test(line)) tokens.push({ type: 'string' });
  if (/\b(const|let|function|export|import|return|if|for|of|new|try|catch|throw|async|await)\b/.test(line)) {
    tokens.push({ type: 'keyword' });
  }
  if (/\bError\b|console\./.test(line)) tokens.push({ type: 'type' });
  if (/\b(loadConfig|validate|render|count|sortBy|group|flatten)\b/.test(line)) {
    tokens.push({ type: 'function' });
  }
  if (tokens.length === 0) tokens.push({ type: 'variable' });
  return tokens;
}

/** Документ-заглушка в форме `syntax.api`: карте нужен только `tokensOf`. */
const syntaxDoc = {
  /** @param {number} line */
  tokensOf: (line: number) => tokensOf(lines[line] ?? ''),
};

// Настоящий вид редактора: карта, нумерация, полотно с подсветкой.
const shell = document.createElement('div');
shell.className = 'aroma-editor';
shell.style.position = 'relative';
shell.style.height = '520px';

const map = new CodeMap({ onSeek: () => {} });

const gutter = document.createElement('div');
gutter.className = 'aroma-gutter';
gutter.innerHTML = lines
  .map((_, i) => `<div class="aroma-line-no">${i + 1}</div>`)
  .join('');

const scroller = document.createElement('div');
scroller.className = 'aroma-scroller';

const highlight = document.createElement('pre');
highlight.className = 'aroma-highlight';
highlight.innerHTML = lines
  .map((line) => {
    const tokens = tokensOf(line);
    const body = line === '' ? '&#8203;' : escapeHtml(line);
    return `<div class="aroma-line${tokens[0] ? ` tok-${tokens[0].type}` : ''}">${body}</div>`;
  })
  .join('');

const input = document.createElement('textarea');
input.className = 'aroma-input';
input.value = DEMO;
input.readOnly = true;

scroller.append(highlight, input);

const body = document.createElement('div');
body.className = 'demo-body';
body.textContent = DEMO;

shell.append(map.element, gutter, scroller);
host.appendChild(shell);
mapHost.appendChild(body);

/** @param {string} s */
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Карта с подсветкой: цвета блоков должны различаться.
map.setContent(DEMO, syntaxDoc);
map.setViewport(0.35, 0.4);