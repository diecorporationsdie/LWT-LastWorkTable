/**
 * Преобразование событий ядра/сервисов в строки MMO-ленты.
 *
 * Каждый источник событий — отдельная функция-нормализатор, возвращающая
 * `{ type, plugin, text, at? }` или `null`, если событие не относится к
 * деятельности IDE. Так индекс остаётся точкой склейки: источники можно
 * добавлять и тестировать по одному.
 */

import { formatTime, sanitizeText, typeForLevel } from './format.js';

/**
 * @typedef {Object} HistoryRow
 * @property {string} type info|success|warn|error|debug
 * @property {string} plugin источник (explorer, lsp, core…)
 * @property {string} text
 * @property {string} time ЧЧ:ММ:СС
 * @property {number} seq порядковый номер
 */

/**
 * Прогресс-событие → строка. Успешная операция (`done`) — success, ошибка
 * (`failed`) — error с текстом; старт и обновления в ленту не пишутся (иначе
 * каждая долгая операция засоряла бы чат секундомером).
 *
 * @param {{ type: string; entry: any }} event
 */
export function progressToRow(event) {
  const entry = event?.entry;
  if (!entry) return null;
  const plugin = shortPlugin(entry.owner);
  if (event.type === 'done') {
    const text = sanitizeText(`✔ ${entry.label} — завершено (${Math.max(0, Math.round((entry.elapsedMs ?? 0) / 10) / 100)} с)`);
    return { type: 'success', plugin, text };
  }
  if (event.type === 'update' && entry.state === 'failed') {
    const detail = entry.error ? `: ${entry.error}` : '';
    return { type: 'error', plugin, text: sanitizeText(`✖ ${entry.label}${detail}`) };
  }
  return null;
}

/**
 * Запись логов (включая `app:log` из Rust) → строка. `ctx.log` в рантайме
 * пишет в LogService; history подписывается на логгер, поэтому имеет те же
 * строки, что и «Вывод».
 *
 * @param {{ level?: string; source?: string; message?: string; time?: string }} record
 */
export function logToRow(record) {
  if (!record || typeof record.message !== 'string') return null;
  const plugin = shortPlugin(record.source ?? record.level ?? 'core');
  const text = sanitizeText(record.message);
  if (!text) return null;
  return {
    type: typeForLevel(record.level),
    plugin,
    text,
    time: formatTime(record.time),
  };
}

/**
 * Переход состояния LSP (`lsp:transition`) → строка. ready/stopped — info,
 * error — error, starting — debug (не шумит в ленте).
 *
 * @param {any} payload
 */
export function lspTransitionToRow(payload) {
  if (!payload?.languageId) return null;
  const status = String(payload.status ?? payload.to ?? '');
  const pid = payload.pid ? ` (pid ${payload.pid})` : '';
  const error = payload.error ? ` — ${payload.error}` : '';
  const text = payload.message ?? `LSP ${payload.languageId}: ${status}${pid}${error}`;
  let type = 'info';
  if (status === 'error') type = 'error';
  else if (status === 'starting') type = 'debug';
  return {
    type,
    plugin: 'lsp',
    text: sanitizeText(text),
  };
}

/** @param {string} owner */
export function shortPlugin(owner) {
  const text = String(owner ?? 'core').trim() || 'core';
  const withoutPrefix = text.startsWith('plugin:') ? text.slice('plugin:'.length) : text;
  return withoutPrefix.split('/')[0] || 'core';
}

/**
 * Событие плагинной шины `plugin:activated`/`plugin:failed` → строка.
 * @param {string} name
 * @param {any} payload
 */
export function pluginEventToRow(name, payload) {
  if (!payload?.id) return null;
  if (name === 'plugin:activated') {
    return { type: 'success', plugin: 'plugins', text: `Плагин ${payload.id} активирован${payload.version ? ` v${payload.version}` : ''}` };
  }
  if (name === 'plugin:failed') {
    return { type: 'error', plugin: 'plugins', text: `Плагин ${payload.id}: ${payload.error ?? 'ошибка активации'}` };
  }
  if (name === 'plugin:deactivated') {
    return { type: 'info', plugin: 'plugins', text: `Плагин ${payload.id} выгружен` };
  }
  return null;
}

/**
 * Ошибка/итог команды из шины событий плагинов (если команда сообщает).
 * @param {any} payload
 */
export function commandResultToRow(payload) {
  if (!payload?.command) return null;
  const ok = payload.ok !== false;
  return {
    type: ok ? 'success' : 'error',
    plugin: shortPlugin(payload.owner ?? 'core'),
    text: sanitizeText(`${ok ? '✔' : '✖'} ${payload.command}${payload.error ? `: ${payload.error}` : ''}`),
  };
}

/**
 * Строка из файла лога (для кнопки «показать историю сессии»): формат
 * бэкенда `2026-12-28T10:00:00.123 INFO  [target] message`.
 * @param {string} line
 */
export function logLineToRow(line) {
  const text = String(line ?? '').trimEnd();
  if (!text) return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(\w+)\s+\[([^\]]+)\]\s?(.*)$/.exec(text);
  if (match) {
    const level = match[2] ?? 'INFO';
    return {
      type: typeForLevel(level),
      plugin: shortPlugin(match[3]),
      text: sanitizeText(match[4] ?? ''),
      time: formatTime(match[1]),
    };
  }
  return { type: 'debug', plugin: 'log', text: sanitizeText(text), time: '--:--:--' };
}
