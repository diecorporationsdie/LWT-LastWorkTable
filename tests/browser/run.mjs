/**
 * Автоматический прогон браузерных проверок: `npm run test:browser`.
 *
 * Раньше `test:browser` собирал страницы и поднимал preview, но сами проверки
 * никто не открывал — отчёт смотрели глазами. Здесь страницы открываются в
 * настоящем Chromium (WebView2 на Windows — тот же движок) и результат
 * проверяется по `window.__checks` / `window.__TEST_RESULTS`:
 *
 *   1. index.html          — загрузчик модулей плагинов;
 *   2. plugins.html        — плагины в настоящем DOM (canvas, слоты, редактор);
 *   3. editor-scroll.html  — редактор на 5000+ строках: прокрутка, выделение,
 *                            кадр ≤ 16 мс.
 *
 * Браузер берётся установленный в системе (Chrome, Edge, Chromium). Путь
 * можно задать переменной `LWT_BROWSER`. Если браузера нет — тест честно
 * падает с объяснением, а не притворяется зелёным.
 *
 * Запуск только Node, без установки браузеров Playwright: используется
 * `playwright-core` + системный Chromium.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const PORT = Number(process.env.LWT_BROWSER_PORT ?? 1422);
// Vite preview слушает localhost (на Windows это может быть ::1, а не
// 127.0.0.1) — поэтому и проверки идут на localhost, как и раньше.
const BASE = `http://localhost:${PORT}`;

/** Установленный браузер: переменная, затем типовые пути Windows/Linux/macOS. */
function findBrowser() {
  const explicit = process.env.LWT_BROWSER;
  if (explicit) return explicit;
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const PAGES = [
  { name: 'plugins.html', label: 'Плагины в браузере' },
  { name: 'editor-scroll.html', label: 'Редактор: 5000 строк, прокрутка, выделение' },
  { name: 'index.html', label: 'Загрузчик модулей' },
];

async function waitForServer(url, timeoutMs = 20000) {
  const started = Date.now();
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Сервер ещё поднимается.
    }
    if (Date.now() - started > timeoutMs) throw new Error(`preview не поднялся: ${url}`);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 200));
  }
}

async function runPage(browser, pageName) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      errors.push(`HTTP ${response.status()}: ${response.url()}`);
    }
  });
  try {
    await page.goto(`${BASE}/${pageName}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Array.isArray(window.__checks) || window.__TEST_RESULTS !== undefined,
      null,
      { timeout: 180000 },
    );
    const checks = await page.evaluate(
      () => window.__checks ?? window.__TEST_RESULTS?.results ?? [],
    );
    return { checks, errors };
  } finally {
    await page.close();
  }
}

async function main() {
  const browserPath = findBrowser();
  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) throw new Error('нет node_modules/vite — выполните npm install');
  if (!existsSync(join(root, 'dist-browser-test', 'index.html'))) {
    throw new Error('нет dist-browser-test — сначала npm run test:browser:build');
  }

  // `stdio: 'inherit'` здесь был бы шумным; `ignore` + pipe запрещён на
  // ограниченных Windows-сессиях, поэтому пишем лог в файл и читаем при сбое.
  const logFile = join(root, 'dist-browser-test', 'preview.log');
  const { openSync, closeSync } = await import('node:fs');
  const logFd = openSync(logFile, 'w');
  const server = spawn(
    process.execPath,
    [viteBin, 'preview', '--config', 'vite.browser-test.config.ts', '--port', String(PORT), '--strictPort'],
    { cwd: root, stdio: ['ignore', logFd, logFd], windowsHide: true },
  );
  closeSync(logFd);

  let failed = 0;
  let total = 0;
  let browser;
  try {
    await waitForServer(`${BASE}/index.html`);
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--disable-gpu-vsync', '--disable-frame-rate-limit'].filter(Boolean),
    });

    for (const { name, label } of PAGES) {
      const { checks, errors } = await runPage(browser, name);
      const bad = checks.filter((check) => !check.ok);
      total += checks.length;
      failed += bad.length;
      console.log(`\n${label} (${name}): ${checks.length - bad.length}/${checks.length}`);
      for (const check of checks) {
        if (!check.ok) console.log(`  ✗ ${check.name}${check.detail ? ` — ${check.detail}` : ''}`);
      }
      // Ошибка в консоли страницы — тоже провал: молча проглоченный
      // `console.error` в плагине ломает пользователю панель.
      // Исключение — сетевые запросы к внешнему API (bitcoin → CoinGecko):
      // CORS/ERR_FAILED там зависит от сети и к IDE отношения не имеет. Такие
      // строки показываем, но не считаем провалом; остальные ошибки считаем.
      const networkNoise = (error) =>
        /api\.coingecko\.com|ERR_FAILED|CORS policy|net::ERR_/.test(error);
      for (const error of errors) {
        if (networkNoise(error)) continue;
        console.log(`  ✗ ${error}`);
        failed++;
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    if (process.platform === 'win32' && server.pid) {
      // На Windows preview может оставить дочерний процесс — гасим дерево.
      // Если процесс уже завершился, taskkill вернёт ошибку — это не провал.
      const killer = spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {});
    } else {
      server.kill();
    }
  }

  console.log(`\nВсего проверок: ${total}, провалено: ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[browser-tests]', error);
  process.exitCode = 1;
});
