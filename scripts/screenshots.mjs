// Product page screenshots (issue #124): `npm run screenshots`.
// Starts the app locally (wrangler dev, APP_ENV=development, DEV_AUTH_AS=owner) on its own port with its own local D1
// under .wrangler/screenshots/state, applies the migrations and the fictional sample in scripts/screenshot-seed.sql,
// then writes four PNGs to site/assets/screens/ (existing files are overwritten; nothing is deleted).
// No environment variable, API key, external network or AI service is used. Every failure stops the run with a
// ScreenshotError (code: message); nothing is skipped silently. Wrangler output goes to .wrangler/screenshots/*.log.
//
// Date handling: the Worker reads the real clock and the dashboard shows "today" and "meetings this week" from it.
// The run day (JST) is written into the sample rows (runDaySql). In the browser the run day text inside <main> is
// replaced by the fixed DISPLAY_DAY, after checking that it occurs exactly RUN_DAY_OCCURRENCES times. Other pages
// must not contain the run day at all.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = 'site/assets/screens';
const SEED_FILE = 'scripts/screenshot-seed.sql';
const STATE_DIR = join(ROOT, '.wrangler/screenshots/state');
const LOG_DIR = join(ROOT, '.wrangler/screenshots');
const SETUP_LOG = join(LOG_DIR, 'setup.log');
const SERVER_LOG = join(LOG_DIR, 'server.log');
const WRANGLER_JS = join(ROOT, 'node_modules/wrangler/bin/wrangler.js');
const WRANGLER_CONFIG = 'wrangler.toml';
const D1_NAME = 'shop-prospect-diagnosis';
const APP_PORT = 18797;
const INSPECTOR_PORT = 9337;
const APP_ORIGIN = `http://localhost:${APP_PORT}`;
const VIEWPORT = { width: 1280, height: 800 };
const DEVICE_SCALE_FACTOR = 1;
const IMAGE_BYTES_MAX = 307200;
const WORKSPACE_ID = 'sample-workspace';
const DISPLAY_DAY = '2026-12-14';
const RUN_DAY_OCCURRENCES = 3;
const SERVER_READY_TIMEOUT_MS = 120000;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Fixed shot list. The order is the order of the run. `rewriteRunDay` marks the dashboard. */
const SHOTS = Object.freeze([
  Object.freeze({
    name: 'dashboard',
    path: `/workspaces/${WORKSPACE_ID}/dashboard`,
    scrollTo: null,
    rewriteRunDay: true,
  }),
  Object.freeze({
    name: 'lead-detail',
    path: `/workspaces/${WORKSPACE_ID}/leads/sample-lead-showcase`,
    scrollTo: '.detail-row',
    rewriteRunDay: false,
  }),
  Object.freeze({
    name: 'draft-check',
    path: `/workspaces/${WORKSPACE_ID}/leads/sample-lead-showcase`,
    scrollTo: '#draft',
    rewriteRunDay: false,
  }),
  Object.freeze({
    name: 'weekly-report',
    path: `/workspaces/${WORKSPACE_ID}/weekly-report?rep=sample-rep-1&week=2026-11-30`,
    scrollTo: null,
    rewriteRunDay: false,
  }),
]);

class ScreenshotError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ScreenshotError';
    this.code = code;
  }
}

/** The JST calendar day (YYYY-MM-DD) of an instant. */
function jstDay(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** SQL that moves the two due leads and the meeting to the run day. Only fixed sample rows are touched. */
function runDaySql(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new ScreenshotError('SCREENSHOT_DAY_INVALID', `run day is not a YYYY-MM-DD date: ${String(day)}`);
  }
  return [
    `UPDATE leads SET next_due_on = '${day}' WHERE workspace_id = '${WORKSPACE_ID}' AND id IN ('sample-lead-due-1', 'sample-lead-due-2');`,
    `UPDATE meetings SET scheduled_on = '${day}' WHERE id = 'sample-meeting-set';`,
  ].join('\n');
}

/** Width and height of a PNG from its IHDR chunk; null when the bytes are not a PNG. */
function pngSize(buffer) {
  if (buffer.length < 24) return null;
  if (!PNG_SIGNATURE.every((byte, index) => buffer[index] === byte)) return null;
  if (buffer.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function logLine(file, text) {
  appendFileSync(file, `${text}\n`);
}

/** Resolves when nothing listens on the port; rejects with SCREENSHOT_PORT_BUSY otherwise. Never picks another port. */
function assertPortFree(port) {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once('error', () =>
      rejectPort(new ScreenshotError('SCREENSHOT_PORT_BUSY', `port ${port} is in use; stop the process holding it and rerun`)),
    );
    probe.listen(port, () => probe.close(() => resolvePort()));
  });
}

function runWranglerSync(args, label) {
  const result = spawnSync(process.execPath, [WRANGLER_JS, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  logLine(SETUP_LOG, `--- ${label} (exit ${result.status ?? 'signal'})`);
  logLine(SETUP_LOG, result.stdout ?? '');
  logLine(SETUP_LOG, result.stderr ?? '');
  if (result.status !== 0) {
    throw new ScreenshotError('SCREENSHOT_SETUP_FAILED', `${label} failed; see ${SETUP_LOG}`);
  }
}

function prepareDatabase(runDay) {
  const local = ['--local', '--persist-to', STATE_DIR, '-c', WRANGLER_CONFIG];
  runWranglerSync(['d1', 'migrations', 'apply', D1_NAME, ...local], 'apply migrations');
  runWranglerSync(['d1', 'execute', D1_NAME, ...local, '--file', SEED_FILE], 'apply screenshot seed');
  runWranglerSync(['d1', 'execute', D1_NAME, ...local, '--command', runDaySql(runDay)], 'set run day');
}

function startServer() {
  const child = spawn(
    process.execPath,
    [
      WRANGLER_JS,
      'dev',
      '-c',
      WRANGLER_CONFIG,
      '--port',
      String(APP_PORT),
      '--inspector-port',
      String(INSPECTOR_PORT),
      '--persist-to',
      STATE_DIR,
      '--var',
      'APP_ENV:development',
      '--var',
      'DEV_AUTH_AS:owner',
    ],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
  );
  child.stdout.on('data', (chunk) => appendFileSync(SERVER_LOG, chunk));
  child.stderr.on('data', (chunk) => appendFileSync(SERVER_LOG, chunk));
  return child;
}

async function waitForServer(child) {
  const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
  let exited = false;
  child.once('exit', () => {
    exited = true;
  });
  while (Date.now() < deadline) {
    if (exited) {
      throw new ScreenshotError('SCREENSHOT_SERVER_EXITED', `the app server stopped during startup; see ${SERVER_LOG}`);
    }
    try {
      const response = await fetch(`${APP_ORIGIN}/login`, { redirect: 'manual' });
      if (response.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new ScreenshotError('SCREENSHOT_SERVER_TIMEOUT', `the app did not answer on ${APP_ORIGIN} in time; see ${SERVER_LOG}`);
}

function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const force = setTimeout(() => {
      child.kill('SIGKILL');
    }, 10000);
    child.once('exit', () => {
      clearTimeout(force);
      done();
    });
    child.kill('SIGTERM');
  });
}

/** Runs in the page: replaces the run day inside <main> after checking the exact count. Returns the count found. */
function rewriteRunDayInPage({ runDay, displayDay, expected }) {
  const root = document.querySelector('main') ?? document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    if (walker.currentNode.nodeValue?.includes(runDay)) nodes.push(walker.currentNode);
  }
  let found = 0;
  for (const node of nodes) {
    found += node.nodeValue.split(runDay).length - 1;
  }
  if (found !== expected) return { found, leftover: -1 };
  for (const node of nodes) {
    node.nodeValue = node.nodeValue.split(runDay).join(displayDay);
  }
  const leftover = document.body.textContent.split(runDay).length - 1;
  return { found, leftover };
}

async function captureShots(browser, runDay, serverLog) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE_FACTOR,
    reducedMotion: 'reduce',
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'Asia/Tokyo',
  });
  const blockedHosts = new Set();
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP_ORIGIN) return route.continue();
    blockedHosts.add(url.hostname);
    return route.abort();
  });
  const results = [];
  try {
    for (const shot of SHOTS) {
      const page = await context.newPage();
      const response = await page.goto(APP_ORIGIN + shot.path, { waitUntil: 'load' });
      const status = response?.status() ?? 0;
      if (status !== 200) {
        throw new ScreenshotError('SCREENSHOT_PAGE_FAILED', `${shot.name} answered HTTP ${status}; see ${serverLog}`);
      }
      await page.evaluate(() => document.fonts.ready);
      if (shot.rewriteRunDay) {
        const check = await page.evaluate(rewriteRunDayInPage, {
          runDay,
          displayDay: DISPLAY_DAY,
          expected: RUN_DAY_OCCURRENCES,
        });
        if (check.found !== RUN_DAY_OCCURRENCES) {
          throw new ScreenshotError(
            'SCREENSHOT_DATE_COUNT',
            `${shot.name}: the run day appeared ${check.found} times, expected ${RUN_DAY_OCCURRENCES}; rerun the script`,
          );
        }
        if (check.leftover !== 0) {
          throw new ScreenshotError('SCREENSHOT_DATE_LEAK', `${shot.name}: the run day is still shown after the rewrite`);
        }
      } else {
        const leaked = await page.evaluate((day) => document.body.textContent.includes(day), runDay);
        if (leaked) {
          throw new ScreenshotError('SCREENSHOT_DATE_LEAK', `${shot.name}: the page shows the run day ${runDay}`);
        }
      }
      if (shot.scrollTo !== null) {
        const found = await page.evaluate((selector) => {
          const element = document.querySelector(selector);
          if (element === null) return false;
          element.scrollIntoView({ block: 'start' });
          return true;
        }, shot.scrollTo);
        if (!found) {
          throw new ScreenshotError('SCREENSHOT_TARGET_MISSING', `${shot.name}: ${shot.scrollTo} is not on the page`);
        }
      }
      const file = join(ROOT, OUTPUT_DIR, `${shot.name}.png`);
      await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', scale: 'css' });
      await page.close();
      const buffer = readFileSync(file);
      const size = pngSize(buffer);
      if (size === null || size.width !== VIEWPORT.width || size.height !== VIEWPORT.height) {
        throw new ScreenshotError('SCREENSHOT_IMAGE_INVALID', `${shot.name}.png is not a ${VIEWPORT.width}x${VIEWPORT.height} PNG`);
      }
      if (buffer.length > IMAGE_BYTES_MAX) {
        throw new ScreenshotError('SCREENSHOT_IMAGE_INVALID', `${shot.name}.png is ${buffer.length} bytes, over ${IMAGE_BYTES_MAX}`);
      }
      results.push(`${shot.name}.png ${size.width}x${size.height} ${buffer.length} bytes`);
    }
  } finally {
    await context.close();
  }
  return { results, blockedHosts: [...blockedHosts].sort() };
}

async function main() {
  for (const required of [WRANGLER_JS, join(ROOT, SEED_FILE)]) {
    if (!existsSync(required)) {
      throw new ScreenshotError('SCREENSHOT_SETUP_FAILED', `required file is missing: ${required}`);
    }
  }
  await assertPortFree(APP_PORT);
  await assertPortFree(INSPECTOR_PORT);
  mkdirSync(STATE_DIR, { recursive: true });
  mkdirSync(join(ROOT, OUTPUT_DIR), { recursive: true });
  for (const log of [SETUP_LOG, SERVER_LOG]) writeFileSync(log, '');

  const runDay = jstDay(new Date());
  prepareDatabase(runDay);

  const { chromium } = await import('@playwright/test');
  const server = startServer();
  let browser;
  try {
    await waitForServer(server);
    try {
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      throw new ScreenshotError(
        'SCREENSHOT_BROWSER_MISSING',
        `Chromium could not start (${error instanceof Error ? error.message.split('\n')[0] : 'unknown'}); run: npx playwright install chromium`,
      );
    }
    const { results, blockedHosts } = await captureShots(browser, runDay, SERVER_LOG);
    for (const line of results) console.log(line);
    console.log(`blocked hosts (not loaded): ${blockedHosts.length === 0 ? 'none' : blockedHosts.join(', ')}`);
  } finally {
    if (browser !== undefined) await browser.close();
    await stopServer(server);
  }
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    if (error instanceof ScreenshotError) {
      console.error(`screenshots: ${error.code}: ${error.message}`);
    } else {
      console.error(`screenshots: SCREENSHOT_UNEXPECTED: ${error instanceof Error ? error.message : String(error)}`);
    }
    process.exitCode = 1;
  });
}

export { SHOTS, VIEWPORT, DEVICE_SCALE_FACTOR, IMAGE_BYTES_MAX, OUTPUT_DIR, SEED_FILE, WORKSPACE_ID, DISPLAY_DAY, RUN_DAY_OCCURRENCES, jstDay, runDaySql, pngSize };
