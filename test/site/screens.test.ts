import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import rawRules from '../../config/rules.json';
import { D1LeadRepository } from '../../src/app/adapters/d1/leads';
import type { AppEnvironment } from '../../src/app/env';
import { createSessionToken } from '../../src/app/auth/session';
import { createDashboardRoutes } from '../../src/app/routes/dashboard';
import { createLeadRoutes } from '../../src/app/routes/leads';
import { createLeadDetailRoutes } from '../../src/app/routes/lead-detail';
import { createWeeklyReportRoutes, type WeeklyAggregateSource } from '../../src/app/routes/weekly-report';
import { loadRules } from '../../src/core/config';
import type { WeeklyNarrativeWriter } from '../../src/core/ports';
import { verifyWeeklySummary } from '../../src/core/weekly-report';
import {
  AXES,
  CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  LEAD_STATES,
  LOST_REASONS,
  MEETING_RESULTS,
  REPLY_INTENTS,
  type WeeklyAggregates,
} from '../../src/core/types';
import {
  SESSION_COOKIE,
  SESSION_SECRET,
  createTestApp,
  createTestDb,
  d1Over,
  testEnv,
  type TestEnv,
} from '../app/auth/harness';

// Product page screenshots (issue #124). The four PNGs in site/assets/screens/ are produced by
// scripts/screenshots.mjs from the fictional sample in scripts/screenshot-seed.sql. These tests pin
// the contract without starting a browser or a server:
//   A. the files (names, PNG format, fixed viewport, size budget)
//   B. the script and its npm wiring (no env vars, no deletion, its own port)
//   C. the seed (fictional, idempotent, consistent with the app's own validation)
//   D. the rendered screens do not depend on the date the script runs on

const ROOT = resolve(__dirname, '../..');
const SCREENS_DIR = resolve(ROOT, 'site/assets/screens');
const SCRIPT_PATH = resolve(ROOT, 'scripts/screenshots.mjs');
const SEED_PATH = resolve(ROOT, 'scripts/screenshot-seed.sql');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EXPECTED_NAMES = ['dashboard', 'lead-detail', 'draft-check', 'weekly-report'] as const;
const WORKSPACE = 'sample-workspace';
const SHOWCASE_LEAD = 'sample-lead-showcase';
const SAMPLE_REP = 'sample-rep-1';
const SAMPLE_WEEK = '2026-11-30';
const OWNER_SUB = 'development-user';

interface ShotDefinition {
  readonly name: string;
  readonly path: string;
  readonly scrollTo: string | null;
  readonly rewriteRunDay: boolean;
}

// The subset of scripts/screenshots.mjs exports that this test uses. The script is plain ESM outside
// the TypeScript project, so it is loaded dynamically and typed here.
interface ScreenshotModule {
  readonly VIEWPORT: { readonly width: number; readonly height: number };
  readonly DEVICE_SCALE_FACTOR: number;
  readonly IMAGE_BYTES_MAX: number;
  readonly OUTPUT_DIR: string;
  readonly SEED_FILE: string;
  readonly WORKSPACE_ID: string;
  readonly DISPLAY_DAY: string;
  readonly RUN_DAY_OCCURRENCES: number;
  readonly SHOTS: readonly ShotDefinition[];
  jstDay(date: Date): string;
  runDaySql(day: string): string;
}

async function loadShots(): Promise<ScreenshotModule> {
  return (await import(pathToFileURL(SCRIPT_PATH).href)) as ScreenshotModule;
}

function readPngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function seedSql(): string {
  return readFileSync(SEED_PATH, 'utf8');
}

/** A migrated in-memory database with the fictional sample applied, the same way the script does. */
async function sampleDb(day: string | null = null): Promise<DatabaseSync> {
  const db = createTestDb();
  db.exec(seedSql());
  if (day !== null) db.exec((await loadShots()).runDaySql(day));
  return db;
}

function rowCounts(db: DatabaseSync): Record<string, number> {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%' ORDER BY name",
    )
    .all() as Array<{ name: string }>;
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    counts[name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n;
  }
  return counts;
}

// Routes rendered in-process, as test/app/dashboard.test.ts does. The clock is fixed per call.
function appAt(now: Date): Hono<AppEnvironment> {
  const writer: WeeklyNarrativeWriter = {
    summarize: () => {
      throw new Error('the weekly narrative writer must not be called when rendering a stored report');
    },
  } as unknown as WeeklyNarrativeWriter;
  const source: WeeklyAggregateSource = {
    aggregate: () => {
      throw new Error('the weekly aggregate source must not be called when rendering a stored report');
    },
  };
  const deps = { fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => now };
  const built = createTestApp(deps);
  built.route('/', createDashboardRoutes(deps));
  built.route('/', createLeadRoutes(deps));
  built.route('/', createLeadDetailRoutes(deps));
  built.route(
    '/',
    createWeeklyReportRoutes(deps, () => source, {
      writer,
      limits: rules.weeklyReport,
      narrativeMaxChars: rules.weeklyReport.narrativeMaxChars,
    }),
  );
  return built;
}

async function render(db: DatabaseSync, path: string, now: Date): Promise<string> {
  const env: TestEnv = testEnv(db, { APP_ENV: 'development' });
  const token = await createSessionToken(OWNER_SUB, SESSION_SECRET, Math.floor(now.getTime() / 1000));
  const response = await appAt(now).request(path, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }, env);
  expect(response.status).toBe(200);
  return await response.text();
}

/**
 * Removes only what changes between two runs of the same data: the CSP nonce, and hidden form fields
 * whose value is a timestamp of the request (for example the observation form's opened-at stamp).
 */
function normalizeHtml(html: string): string {
  return html
    .replace(/nonce="[^"]*"/g, 'nonce=""')
    .replace(/(<input[^>]*type="hidden"[^>]*value=")\d{4}-\d{2}-\d{2}T[^"]*(")/g, '$1$2');
}

const rules = loadRules(rawRules);
const RUN_DAY_A = '2026-12-14';
const RUN_DAY_B = '2027-06-01';

describe('A. product page images', () => {
  it('site/assets/screens holds exactly the four PNGs named by the script', () => {
    const files = readdirSync(SCREENS_DIR).sort();
    expect(files).toEqual(EXPECTED_NAMES.map((name) => `${name}.png`).sort());
  });

  it('the script names the same four shots in the fixed order', async () => {
    const shots = await loadShots();
    expect(shots.SHOTS.map((shot) => shot.name)).toEqual([...EXPECTED_NAMES]);
  });

  it('each image is a PNG of the fixed viewport', async () => {
    const shots = await loadShots();
    expect(shots.VIEWPORT).toEqual({ width: 1280, height: 800 });
    expect(shots.DEVICE_SCALE_FACTOR).toBe(1);
    for (const name of EXPECTED_NAMES) {
      const size = readPngSize(readFileSync(resolve(SCREENS_DIR, `${name}.png`)));
      expect(size, `${name}.png`).toEqual({ width: 1280, height: 800 });
    }
  });

  it('each image is within the 300 KB budget', async () => {
    const shots = await loadShots();
    expect(shots.IMAGE_BYTES_MAX).toBe(307200);
    for (const name of EXPECTED_NAMES) {
      const bytes = statSync(resolve(SCREENS_DIR, `${name}.png`)).size;
      expect(bytes, `${name}.png`).toBeLessThanOrEqual(307200);
    }
  });
});

describe('B. script and wiring', () => {
  it('package.json runs the script with node under the screenshots name', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.screenshots).toBe('node scripts/screenshots.mjs');
  });

  it('the script reads no environment variable, deletes nothing, and uses its own seed and ports', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    expect(source).not.toMatch(/\benv\??\.[A-Z]/);
    expect(source).not.toMatch(/rmSync|unlinkSync|rmdirSync|\brimraf\b|\bunlink\(|\brm\(/);
    expect(source).not.toMatch(/dev-seed\.sql/);
    expect(source).toContain('screenshot-seed.sql');
    for (const port of [18787, 18788, 18789, 18790, 9331, 9332, 9333, 9334]) {
      expect(source).not.toContain(String(port));
    }
  });

  it('jstDay and runDaySql use JST and only touch the fixed sample rows', async () => {
    const shots = await loadShots();
    expect(shots.jstDay(new Date('2026-12-13T15:30:00Z'))).toBe('2026-12-14');
    expect(() => shots.runDaySql('x')).toThrow();
    const sql = shots.runDaySql('2026-12-20');
    expect(sql).toContain('2026-12-20');
    // Two statements (leads, meeting) carry the date; no other date literal may appear.
    expect(new Set(sql.match(/\d{4}-\d{2}-\d{2}/g))).toEqual(new Set(['2026-12-20']));
  });

  it('the fixed display day is written in the same length as the run day', async () => {
    const shots = await loadShots();
    expect(shots.DISPLAY_DAY).toHaveLength('2026-12-14'.length);
    expect(shots.WORKSPACE_ID).toBe(WORKSPACE);
    expect(shots.RUN_DAY_OCCURRENCES).toBe(3);
  });
});

describe('C. fictional seed', () => {
  it('every URL points at example.com and no personal contact data appears', async () => {
    const sql = seedSql();
    for (const match of sql.matchAll(/https?:\/\/([^/\s'"]+)/g)) {
      expect(match[1], match[0]).toMatch(/(^|\.)example\.com$/);
    }
    expect(sql).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]/i);
    expect(sql).not.toMatch(/\b0\d{1,4}-\d{1,4}-\d{4}\b|\+81/);
    expect(sql).not.toMatch(/AIza|[0-9a-f]{32,}/i);
  });

  it('store names, municipalities, the workspace and the sample users are all marked Sample', async () => {
    const db = await sampleDb();
    const profiles = db.prepare('SELECT trade_name, municipality FROM workspace_store_profiles').all() as Array<{
      trade_name: string;
      municipality: string;
    }>;
    expect(profiles.length).toBeGreaterThan(0);
    for (const profile of profiles) {
      expect(profile.trade_name.startsWith('Sample')).toBe(true);
      expect(profile.municipality.startsWith('Sample')).toBe(true);
    }
    const workspace = db.prepare('SELECT name FROM workspaces WHERE id = ?').get(WORKSPACE) as { name: string };
    expect(workspace.name.startsWith('Sample')).toBe(true);
    const users = db.prepare('SELECT sub, display_name FROM users WHERE sub <> ?').all(OWNER_SUB) as Array<{
      sub: string;
      display_name: string;
    }>;
    expect(users.length).toBeGreaterThan(0);
    for (const user of users) expect(user.display_name.startsWith('Sample'), user.sub).toBe(true);
    db.close();
  });

  it('applies after the migrations and is idempotent', () => {
    const db = createTestDb();
    db.exec(seedSql());
    const first = rowCounts(db);
    db.exec(seedSql());
    expect(rowCounts(db)).toEqual(first);
    db.close();
  });

  it('the weekly report sample lists every key of the aggregates and its summary passes the numeric check', async () => {
    const db = await sampleDb();
    const row = db
      .prepare(
        'SELECT aggregates, narrative, status FROM weekly_reports WHERE workspace_id = ? AND rep_sub = ? AND week_start = ?',
      )
      .get(WORKSPACE, SAMPLE_REP, SAMPLE_WEEK) as { aggregates: string; narrative: string; status: string } | undefined;
    expect(row?.status).toBe('confirmed');
    const aggregates = JSON.parse(row?.aggregates ?? 'null') as WeeklyAggregates;
    const keysOf = (record: object) => Object.keys(record).sort();
    expect(keysOf(aggregates.leadsByState)).toEqual([...LEAD_STATES].sort());
    expect(keysOf(aggregates.primaryAxisCounts)).toEqual([...AXES].sort());
    expect(keysOf(aggregates.excludedByReason)).toEqual([...ELIGIBILITY_EXCLUSION_REASONS].sort());
    expect(keysOf(aggregates.notFitByReason)).toEqual(['minor_issue', 'no_candidate']);
    expect(keysOf(aggregates.sentByChannel)).toEqual([...CHANNELS].sort());
    expect(keysOf(aggregates.repliesByIntent)).toEqual([...REPLY_INTENTS].sort());
    expect(keysOf(aggregates.outcomes)).toEqual([...MEETING_RESULTS].sort());
    expect(keysOf(aggregates.lostByReason)).toEqual([...LOST_REASONS].sort());
    expect(verifyWeeklySummary(row?.narrative ?? '', aggregates, rules.weeklyReport)).toBe(true);
    db.close();
  });

  it('the showcase draft is a sent, sendable draft whose claims appear verbatim in its body', async () => {
    const db = await sampleDb();
    const repo = new D1LeadRepository(d1Over(db));
    const draft = await repo.latestSentDraft(WORKSPACE, SHOWCASE_LEAD);
    expect(draft).not.toBeNull();
    expect(draft?.status).toBe('active');
    expect(draft?.sentAt).not.toBeNull();
    expect(draft?.validation).toEqual({ sendable: true });
    const claims = draft?.result.claims ?? [];
    expect(claims.length).toBeGreaterThanOrEqual(1);
    expect(claims.length).toBeLessThanOrEqual(2);
    for (const claim of claims) expect(draft?.result.body).toContain(claim.sentence);
    db.close();
  });
});

describe('D. rendered screens do not depend on the run date', () => {
  it('lead detail renders the same HTML on two run days', async () => {
    const dbA = await sampleDb(RUN_DAY_A);
    const dbB = await sampleDb(RUN_DAY_B);
    const path = `/workspaces/${WORKSPACE}/leads/${SHOWCASE_LEAD}`;
    const htmlA = await render(dbA, path, new Date('2026-12-14T09:00:00+09:00'));
    const htmlB = await render(dbB, path, new Date('2027-06-01T09:00:00+09:00'));
    expect(normalizeHtml(htmlA)).toBe(normalizeHtml(htmlB));
    expect(htmlA).toContain('2026-12-02');
    expect(htmlA).not.toContain('This diagnosis has expired.');
    expect(htmlA).toContain('id="draft-validation"');
    expect(htmlA).toContain('class="check-box"');
    // The stylesheet always defines check-box-fail, so the failing state is checked on the element's class list.
    expect(htmlA).not.toContain('class="check-box check-box-fail"');
    dbA.close();
    dbB.close();
  });

  it('weekly report renders the same HTML on two run days', async () => {
    const dbA = await sampleDb(RUN_DAY_A);
    const dbB = await sampleDb(RUN_DAY_B);
    const path = `/workspaces/${WORKSPACE}/weekly-report?rep=${SAMPLE_REP}&week=${SAMPLE_WEEK}`;
    const htmlA = await render(dbA, path, new Date('2026-12-14T09:00:00+09:00'));
    const htmlB = await render(dbB, path, new Date('2027-06-01T09:00:00+09:00'));
    expect(normalizeHtml(htmlA)).toBe(normalizeHtml(htmlB));
    expect(htmlA).toMatch(/Confirmed/);
    dbA.close();
    dbB.close();
  });

  it('dashboard shows the run day exactly three times and is otherwise identical across run days', async () => {
    const shots = await loadShots();
    const dbA = await sampleDb(RUN_DAY_A);
    const dbB = await sampleDb(RUN_DAY_B);
    const path = `/workspaces/${WORKSPACE}/dashboard`;
    const htmlA = await render(dbA, path, new Date(`${RUN_DAY_A}T09:00:00+09:00`));
    const htmlB = await render(dbB, path, new Date(`${RUN_DAY_B}T09:00:00+09:00`));
    const textA = htmlA.replace(/<[^>]+>/g, ' ');
    const occurrences = textA.split(RUN_DAY_A).length - 1;
    expect(occurrences).toBe(shots.RUN_DAY_OCCURRENCES);
    const replaceDay = (html: string, day: string) => html.split(day).join(shots.DISPLAY_DAY);
    expect(normalizeHtml(replaceDay(htmlA, RUN_DAY_A))).toBe(normalizeHtml(replaceDay(htmlB, RUN_DAY_B)));
    expect(htmlA.match(/data-figure="meetings">(\d+)</)?.[1]).toBe('1');
    expect(htmlA).toContain('Sample Hair Salon 1');
    dbA.close();
    dbB.close();
  });
});
