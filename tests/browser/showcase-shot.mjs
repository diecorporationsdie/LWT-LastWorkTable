/**
 * Снять скриншоты витрины (`showcase.html`) для README.
 *
 * Поднимает `vite preview` уже собранной `dist-browser-test` (сначала
 * `npm run test:browser:build`) и открывает страницу в системном Chrome /
 * Edge через `playwright-core` — тем же способом, что и `npm run test:browser`.
 *
 *   node tests/browser/showcase-shot.mjs
 *
 * Результат: `readme/assets/statusbar.png` (1280×800), `readme/assets/history.png`
 * (нижняя часть IDE: история под проводником слева и терминал в region
 * `bottom` справа на одной высоте; вторая картинка режется по DOM-регионам).
 *
 * Почему скрипт отдельный, а не в прогоне `test:browser`: снимок — артефакт
 * документации, а не проверка. Если Chrome не установлен, прогон проверок
 * всё равно должен выполняться.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const PORT = Number(process.env.LWT_BROWSER_PORT ?? 1422);
const BASE = `http://localhost:${PORT}`;

function findBrowser() {
  if (process.env.LWT_BROWSER) return process.env.LWT_BROWSER;
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((p) => existsSync(p));
}

async function waitForServer(url, timeoutMs = 20000) {
  const started = Date.now();
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // ещё поднимается
    }
    if (Date.now() - started > timeoutMs) throw new Error(`preview не поднялся: ${url}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function main() {
  if (!existsSync(join(root, 'dist-browser-test', 'showcase.html'))) {
    throw new Error('нет dist-browser-test/showcase.html — сначала npm run test:browser:build');
  }
  const outDir = join(root, 'readme', 'assets');
  mkdirSync(outDir, { recursive: true });

  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const logFd = openSync(join(root, 'dist-browser-test', 'preview-showcase.log'), 'w');
  const server = spawn(
    process.execPath,
    [viteBin, 'preview', '--config', 'vite.browser-test.config.ts', '--port', String(PORT), '--strictPort'],
    { cwd: root, stdio: ['ignore', logFd, logFd], windowsHide: true },
  );
  closeSync(logFd);

  let browser;
  try {
    await waitForServer(`${BASE}/showcase.html`);
    browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
    });
    await page.goto(`${BASE}/showcase.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__showcaseReady === true || typeof window.__showcaseError === 'string', null, {
      timeout: 60000,
    });
    const failure = await page.evaluate(() => window.__showcaseError ?? null);
    if (failure) throw new Error(`showcase: ${failure}`);
    await page.waitForTimeout(250);

    const full = join(outDir, 'statusbar.png');
    await page.screenshot({ path: full });

    // Второй кадр — история под проводником (sidebar, dock=bottom) и терминал
    // в region bottom справа: они должны начинаться на одной высоте.
    // Кадр берём по двум DOM-регионам, а не по всему окну.
    const geometry = await page.evaluate(() => {
      const rectOf = (selector) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom, right: rect.right } : null;
      };
      return {
        bottom: rectOf('.ide-bottom'),
        statusbar: rectOf('.ide-statusbar'),
        history: rectOf('.history-panel'),
        terminal: rectOf('.terminal-body'),
        sidebar: rectOf('.ide-sidebar'),
      };
    });
    if (geometry.history && geometry.bottom && geometry.statusbar) {
      // Рамка: левая колонка (история) и правая нижняя область (терминал),
      // снизу — статусбар во всю ширину.
      const top = Math.max(0, Math.floor(Math.min(geometry.history.y, geometry.bottom.y)) - 8);
      const statusBottom = geometry.statusbar.bottom ?? geometry.statusbar.y + geometry.statusbar.height;
      const height = Math.min(800, Math.ceil(statusBottom - top));
      const clip = { x: 0, y: top, width: 1280, height };
      await page.screenshot({ path: join(outDir, 'history.png'), clip });

      // Диагностика для разработчика: геометрия обоих слотов в консоли.
      console.log(
        'geometry: history.y=%d bottom.y=%d history.bottom=%d bottom.bottom=%d statusbar.bottom=%d',
        Math.round(geometry.history.y),
        Math.round(geometry.bottom.y),
        Math.round(geometry.history.bottom ?? 0),
        Math.round(geometry.bottom.bottom ?? 0),
        Math.round(statusBottom),
      );
    }
    if (errors.length > 0) console.log('Ошибки страницы:', errors.join('\n'));
    console.log(`Скриншоты: ${full} и ${join(outDir, 'history.png')}`);
  } finally {
    await browser?.close().catch(() => {});
    if (process.platform === 'win32' && server.pid) {
      const killer = spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {});
    } else {
      server.kill();
    }
  }
}

main().catch((error) => {
  console.error('[showcase-shot]', error);
  process.exitCode = 1;
});
