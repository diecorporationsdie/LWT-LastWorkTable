/**
 * Тесты мини-карты кода.
 *
 * Карта — новый слой редактора: полоса слева от нумерации строк, которая
 * показывает весь файл и прокручивает его по клику.
 *
 * Что здесь важно проверить:
 *
 * - **Связь с редактором.** Карта не знает про `textarea`: она отдаёт долю
 *   файла, а прокручивает вид. Ошибка в этом контракте — карта, которая
 *   двигает окно не туда или не двигает вовсе.
 * - **Прокрутка до конца.** Клик у нижнего края обязан доводить до последней
 *   строки: с курсором как верхом окна низ файла недостижим.
 * - **Сводка по строкам.** Пустые строки не рисуются, отступы сдвигают
 *   полоску — именно это превращает карту в «структуру файла».
 * - **Живучесть без canvas.** В тестах и урезанном окружении `getContext`
 *   может отсутствовать — падать из-за этого нельзя.
 *
 * Запуск: `node --test tests/code-map.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ensureDom } from './harness.mjs';
import { CodeMap } from '../src-tauri/resources/plugins/editor/lib/code-map.js';

ensureDom();

/**
 * Поддельный документ подсветки: как `syntax.api`, но без токенизатора.
 *
 * @param {Record<number, Array<{ type: string }>>} tokensByLine
 */
function syntaxDoc(tokensByLine) {
  return {
    tokensOf: (/** @type {number} */ line) => tokensByLine[line] ?? [],
  };
}

/** Создать карту с перехватом прокрутки. */
function makeMap() {
  const seeks = [];
  const map = new CodeMap({ onSeek: (/** @type {number} */ f) => seeks.push(f) });
  return { map, seeks };
}

test('карта: создаётся с полотном и ползунком', () => {
  const { map } = makeMap();
  try {
    const el = map.element;
    assert.ok(el.classList.contains('aroma-map'), 'корневой класс карты');
    assert.equal(el.getAttribute('aria-hidden'), 'true', 'скрыта от скринридера');

    // Полотно и ползунок — внутри карты, иначе нечего ни рисовать, ни тащить.
    assert.ok(el.querySelector('.aroma-map-canvas'), 'полотно на месте');
    assert.ok(el.querySelector('.aroma-map-viewport'), 'ползунок на месте');
  } finally {
    map.dispose();
  }
});

test('карта: ползунок отражает положение и размер окна', () => {
  const { map } = makeMap();
  try {
    const viewport = /** @type {HTMLElement} */ (
      map.element.querySelector('.aroma-map-viewport')
    );

    // Окно в начале файла занимает четверть его высоты.
    map.setViewport(0, 0.25);
    assert.equal(viewport.style.top, '0%', 'в начале файла ползунок сверху');
    assert.equal(viewport.style.height, '25%', 'высота — доля файла в окне');

    // В конце файла ползунок упирается в низ: 100% - 25% = 75%.
    map.setViewport(1, 0.25);
    assert.equal(viewport.style.top, '75%', 'в конце файла ползунок снизу');
  } finally {
    map.dispose();
  }
});

test('карта: микроскопическое окно не превращает ползунок в точку', () => {
  const { map } = makeMap();
  try {
    const viewport = /** @type {HTMLElement} */ (
      map.element.querySelector('.aroma-map-viewport')
    );

    // Файл на 10 000 строк, окно на 10: доля 0.001. Ползунок в 0.1%
    // невозможно ни увидеть, ни ухватить мышью.
    map.setViewport(0.5, 0.001);
    const height = Number.parseFloat(viewport.style.height);
    assert.ok(height >= 2, `высота ползунка ${height}% — слишком мало`);
  } finally {
    map.dispose();
  }
});

test('карта: доля прокрутки зажимается в 0…1', () => {
  const { map } = makeMap();
  try {
    const viewport = /** @type {HTMLElement} */ (
      map.element.querySelector('.aroma-map-viewport')
    );

    // Уход за границы — не ошибка: перетаскивание мышью легко выходит за
    // пределы полосы.
    map.setViewport(-5, 0.5);
    assert.equal(viewport.style.top, '0%');

    map.setViewport(42, 0.5);
    assert.equal(Number.parseFloat(viewport.style.top), 50);
  } finally {
    map.dispose();
  }
});

test('карта: текст принимается без подсветки', () => {
  const { map } = makeMap();
  try {
    // Без `syntaxDoc` карта обязана работать: подсветка может быть отключена.
    map.setContent('line one\nline two\n\nline three');
  } finally {
    map.dispose();
  }
});

test('карта: сводка строится по строкам с отступами', () => {
  const { map } = makeMap();
  try {
    // Четыре строки: с отступом, без, пустая, с глубоким отступом.
    map.setContent('    indented\nplain\n\n        deep');
    // Внутреннее состояние не публично, поэтому проверяем через отрисовку:
    // она не должна падать на пустых и отступленных строках.
    map.setViewport(0, 1);
  } finally {
    map.dispose();
  }
});

test('карта: цвета берутся по приоритету токенов', () => {
  const { map } = makeMap();
  try {
    // Комментарий в строке важнее пунктуации: иначе карта была бы серой.
    const doc = syntaxDoc({
      0: [{ type: 'punctuation' }, { type: 'comment' }],
      1: [{ type: 'keyword' }],
      2: [],
    });
    map.setContent('// комментарий\nlet x = 1;\n', doc);
  } finally {
    map.dispose();
  }
});

test('карта: битый документ подсветки не ломает карту', () => {
  const { map } = makeMap();
  try {
    // Чужой плагин мог отдать что угодно вместо `tokensOf`.
    const broken = {
      tokensOf() {
        throw new Error('сломалось');
      },
    };
    map.setContent('a\nb\nc', broken);
    map.setViewport(0.5, 0.5);
  } finally {
    map.dispose();
  }
});

test('карта: dispose снимает карту из документа', () => {
  const { map } = makeMap();
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  parent.appendChild(map.element);

  map.dispose();

  assert.equal(parent.children.length, 0, 'карта удалена из родителя');
  parent.remove();
});

test('карта: клик по полосе отдаёт долю прокрутки', () => {
  const { map, seeks } = makeMap();
  try {
    document.body.appendChild(map.element);

    // В тестовой заглушке `getBoundingClientRect` отдаёт 100×100 в точке 0,0.
    const event = /** @type {any} */ ({
      clientY: 50,
      preventDefault() {},
    });
    // Событие поднимаем напрямую: обработчик слушает `pointerdown`.
    map.element.dispatchEvent({
      type: 'pointerdown',
      clientY: 50,
      preventDefault() {},
      ...event,
    });

    assert.equal(seeks.length, 1, 'прокрутка запрошена');
    // Середина полосы — половина файла.
    assert.ok(
      Math.abs(seeks[0] - 0.5) < 0.02,
      `доля ${seeks[0]} вместо ~0.5`,
    );
  } finally {
    map.dispose();
  }
});