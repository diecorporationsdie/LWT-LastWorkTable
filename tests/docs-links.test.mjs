/**
 * Документация как контракт: ссылки должны вести туда, куда обещают.
 *
 * Раньше корневой README.md дублировал readme/README.md, а ссылки в нём
 * (`plugins-quick.md`, `plugins.md`, …) были битыми относительно корня.
 * GitHub Pages (если страница публикуется из readme/) открывает readme/README.md,
 * где те же ссылки работают. Этот тест проверяет обе копии и все документы
 * readme/: относительные файлы существуют, картинки на месте, а внутренние
 * ссылки с `#якорем` указывают на существующий заголовок.
 *
 * Запуск: `node --test tests/docs-links.test.mjs` (входит в test:plugins).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readmeDir = join(root, 'readme');

/**
 * Корневой README: в git он записан как `ReadMe.md` (историческое имя), а на
 * диске может быть `README.md`. На Windows это один файл, на Linux — нет,
 * поэтому ищем без учёта регистра: тест не должен зависеть от платформы.
 */
function rootReadme() {
  const name = readdirSync(root).find((n) => n.toLowerCase() === 'readme.md');
  if (!name) throw new Error('в корне нет README.md');
  return join(root, name);
}

/** Все markdown-документы, которые мы обещаем держать в рабочем виде. */
function docFiles() {
  const files = [rootReadme()];
  for (const name of readdirSync(readmeDir)) {
    if (name.endsWith('.md')) files.push(join(readmeDir, name));
  }
  return files;
}

/** Markdown-ссылки и картинки: `[текст](цель)` и `![alt](цель)`. */
function linksOf(text) {
  const out = [];
  // Не парсим код-блоки: в примерах бывают «ссылки» вроде `[]()`.
  const withoutCode = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const re = /!?\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(withoutCode)) !== null) out.push(m[2]);
  return out;
}

/** Заголовок → якорь GitHub (utf8, нижний регистр, пробелы → дефис, пунктуация удалена). */
function slugOf(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

function anchorsOf(file) {
  const text = readFileSync(file, 'utf8');
  const out = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) out.add(slugOf(m[2]));
  }
  return out;
}

test('docs: все относительные ссылки и картинки в документации существуют', () => {
  const broken = [];
  for (const file of docFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const raw of linksOf(text)) {
      if (/^(https?:|mailto:|#|data:)/.test(raw)) continue;
      const [target, anchor] = raw.split('#');
      const clean = decodeURIComponent(target);
      const full = resolve(dirname(file), clean);
      if (!existsSync(full)) {
        broken.push(`${relative(root, file)} → ${raw}`);
        continue;
      }
      if (anchor && statSync(full).isFile() && full.endsWith('.md')) {
        const anchors = anchorsOf(full);
        const wanted = decodeURIComponent(anchor).toLowerCase();
        if (!anchors.has(wanted)) {
          broken.push(`${relative(root, file)} → ${raw} (якорь не найден)`);
        }
      }
    }
  }
  assert.deepEqual(broken, [], `битые ссылки:\n${broken.join('\n')}`);
});

test('docs: обе копии README существуют и описывают одни и те же плагины', () => {
  const a = readFileSync(rootReadme(), 'utf8');
  const b = readFileSync(join(readmeDir, 'README.md'), 'utf8');
  // Набор имён плагинов из таблицы обязан совпадать (таблица может быть
  // отформатирована чуть иначе, но список строк `| \`id\`` общий).
  const ids = (text) =>
    [...text.matchAll(/^\|\s*`([A-Za-z0-9_-]+)`\s*\|/gm)].map((m) => m[1]).sort();
  assert.deepEqual(ids(a), ids(b), 'таблицы встроенных плагинов в двух README разошлись');
  assert.ok(ids(a).length >= 15, `в таблице плагинов только ${ids(a).length} строк`);
});

test('docs: скриншоты README существуют и не пустые', () => {
  for (const name of ['statusbar.png', 'history.png']) {
    const file = join(readmeDir, 'assets', name);
    assert.ok(existsSync(file), `нет readme/assets/${name}`);
    assert.ok(statSync(file).size > 10_000, `readme/assets/${name} подозрительно мал`);
  }
});

test('docs: все markdown-файлы readme/ — UTF-8 без BOM', () => {
  for (const file of docFiles()) {
    const buffer = readFileSync(file);
    assert.ok(
      !(buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf),
      `${relative(root, file)} начинается с BOM — портит первый заголовок`,
    );
  }
});

test('docs: обязательные документы на месте', () => {
  for (const name of ['architecture.md', 'build.md', 'plugins.md', 'plugins-quick.md', 'api-audit.md', 'README.md']) {
    assert.ok(existsSync(join(readmeDir, name)), `нет readme/${name}`);
  }
});

/** Заголовки файла — для ссылок на якоря из других документов. */
export { anchorsOf, linksOf, slugOf };
