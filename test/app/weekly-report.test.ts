import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { NONCE, secureHeaders } from 'hono/secure-headers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { D1LeadRepository } from '../../src/app/adapters/d1/leads';
import type { AppEnvironment } from '../../src/app/env';
import { requestLogger } from '../../src/app/logger';
import { localeMiddleware } from '../../src/app/i18n/middleware';
import { type AuthDeps, createAuthRoutes } from '../../src/app/routes/auth';
import { createInviteRoutes } from '../../src/app/routes/invite';
import { createWorkspaceRoutes } from '../../src/app/routes/workspace';
import { createWeeklyReportRoutes, type WeeklyAggregateSource } from '../../src/app/routes/weekly-report';
import { BYOK_STORAGE_KEYS as BYOK_KEY_NAMES } from '../../src/app/byok/keys';
import { BYOK_CLIENT_SCRIPT, SUMMARY_KEY_HEADER, SUMMARY_MODEL_HEADER } from '../../src/app/static/byok-client';
import rawRules from '../../config/rules.json';
import { loadRules } from '../../src/core/config';
import type { AiResult, ByokCredential, WeeklyNarrativeWriter } from '../../src/core/ports';
import { buildWeeklyReport } from '../../src/core/weekly-report';
import {
  AXES,
  CHANNELS,
  ELIGIBILITY_EXCLUSION_REASONS,
  LEAD_STATES,
  LOST_REASONS,
  REPLY_INTENTS,
  type CalendarDate,
  type WeeklyAggregates,
} from '../../src/core/types';
import en from '../../src/app/i18n/en.json';
import {
  createGoogleKeys,
  createGoogleMock,
  createTestDb,
  d1Over,
  type GoogleMock,
  getPage,
  loginAs,
  postForm,
  type TestEnv,
  testEnv,
} from './auth/harness';

// Requirements 2 (Owner sees confirmed reports only, Rep confirms own report), 9 (weekly report),
// 11.5 (Weekly report screen). Week boundaries are JST (Monday 00:00 to next Monday 00:00).

let keys: Awaited<ReturnType<typeof createGoogleKeys>>;
let db: DatabaseSync;
let mock: GoogleMock;
let env: TestEnv;
let clock: { now: Date };

// Fake aggregate source: returns whatever the test sets (the production source is not part of this slice).
let figures: { value: WeeklyAggregates; retroactive: number };
let source: WeeklyAggregateSource & { calls: number };
let writer: WeeklyNarrativeWriter & {
  calls: ByokCredential[];
  results: Array<AiResult<string>>;
};
const RULES = loadRules(rawRules);
const KEY = 'SECRET-GEMINI-KEY-0123456789';
const MODEL = 'gemini-test-model';
const GOOD_SUMMARY = 'New leads were 5. Emails sent were 2. Forms sent were 1.';

const WEEK: CalendarDate = '2026-12-07';
// Sunday 24:00 JST of WEEK has passed: the first instant at which WEEK may be confirmed.
const WEEK_ENDED_AT = '2026-12-14T09:00:00+09:00';

function zeroAggregates(weekStart: CalendarDate): WeeklyAggregates {
  return buildWeeklyReport({
    weekStart,
    events: [],
    leads: [],
    finalizedAt: {},
  }).aggregates;
}

function withFigures(base: WeeklyAggregates, changes: Partial<WeeklyAggregates>): WeeklyAggregates {
  return { ...base, ...changes };
}

beforeAll(async () => {
  keys = await createGoogleKeys();
});

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  mock = createGoogleMock(keys.privateKey, keys.jwks);
  clock = { now: new Date('2026-12-10T09:00:00+09:00') };
  figures = {
    value: withFigures(zeroAggregates(WEEK), {
      newLeads: 5,
      sentByChannel: { email: 2, contact_form: 1, instagram_dm: 0, phone_visit: 0 },
    }),
    retroactive: 0,
  };
  writer = {
    calls: [],
    results: [],
    async summarize(_aggregates, credential) {
      writer.calls.push(credential);
      const next = writer.results.shift();
      if (next === undefined) throw new Error('unexpected summarize call');
      return next;
    },
  };
  source = {
    calls: 0,
    async aggregate() {
      source.calls += 1;
      return {
        aggregates: figures.value,
        retroactiveRecorded: figures.retroactive,
      };
    },
  };
});

afterEach(() => {
  db.close();
});

function deps(): AuthDeps {
  return { fetch: mock.fetch, now: () => clock.now };
}

function app(): Hono<AppEnvironment> {
  const router = new Hono<AppEnvironment>();
  router.use('*', requestLogger());
  router.use('*', localeMiddleware);
  router.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: { scriptSrc: [NONCE], styleSrc: [NONCE] },
    }),
  );
  router.route('/', createAuthRoutes(deps()));
  router.route('/', createWorkspaceRoutes(deps()));
  router.route('/', createInviteRoutes(deps()));
  router.route(
    '/',
    createWeeklyReportRoutes(deps(), () => source, {
      writer,
      limits: RULES.weeklyReport,
      narrativeMaxChars: RULES.weeklyReport.narrativeMaxChars,
    }),
  );
  return router;
}

async function signIn(sub: string): Promise<string> {
  return await loginAs(app(), env, mock, sub, `Person ${sub}`);
}

async function createWorkspace(cookie: string): Promise<string> {
  const res = await postForm(app(), env, '/workspaces', { name: 'Shop Team' }, { cookie });
  expect(res.status).toBe(303);
  return res.headers.get('location')?.split('/')[2] ?? '';
}

async function inviteRep(ownerCookie: string, workspaceId: string, repCookie: string): Promise<void> {
  const invite = await postForm(app(), env, `/workspaces/${workspaceId}/invitations`, {}, { cookie: ownerCookie });
  const token = (await invite.text()).match(/\/invite\/([A-Za-z0-9_-]{43})/)?.[1] ?? '';
  const res = await postForm(
    app(),
    env,
    `/invite/${token}/accept`,
    { 'cf-turnstile-response': 'turnstile-ok' },
    { cookie: repCookie },
  );
  expect(res.status).toBe(303);
}

/** Owner, one Rep in the same workspace. Returns cookies and the workspace id. */
async function setUp(): Promise<{
  owner: string;
  rep: string;
  workspaceId: string;
}> {
  const owner = await signIn('owner-sub');
  const rep = await signIn('rep-sub');
  const workspaceId = await createWorkspace(owner);
  await inviteRep(owner, workspaceId, rep);
  return { owner, rep, workspaceId };
}

function reportPath(workspaceId: string, query = ''): string {
  return `/workspaces/${workspaceId}/weekly-report${query}`;
}

function countOf(html: string, label: string): string | null {
  // The table row for a label: the first <td> after the row header that holds the label text.
  const row = new RegExp(`<th[^>]*>${label}</th><td[^>]*>([^<]*)</td>`);
  return html.match(row)?.[1] ?? null;
}

describe('GET /workspaces/:id/weekly-report (Rep, own draft)', () => {
  it('shows the aggregate tables for the week and the confirm action, without inline style attributes', async () => {
    const { rep, workspaceId } = await setUp();
    clock.now = new Date(WEEK_ENDED_AT);
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(en['weekly.heading']);
    expect(html).toContain('2026-12-07');
    expect(html).toContain('2026-12-13');
    expect(countOf(html, en['weekly.row.newLeads'])).toBe('5');
    expect(countOf(html, en['weekly.row.sent'])).toBe('3');
    // Issue #71: the Pipeline lists Eligible and Fit between New leads and Sent.
    expect(countOf(html, en['weekly.row.eligible'])).not.toBeNull();
    expect(countOf(html, en['weekly.row.fit'])).not.toBeNull();
    const at = (label: string) => html.indexOf(`>${label}<`);
    expect(at(en['weekly.row.newLeads'])).toBeLessThan(at(en['weekly.row.eligible']));
    expect(at(en['weekly.row.eligible'])).toBeLessThan(at(en['weekly.row.fit']));
    expect(at(en['weekly.row.fit'])).toBeLessThan(at(en['weekly.row.sent']));
    expect(html).toContain(en['weekly.confirm']);
    expect(html).toContain(en['weekly.statusDraft']);
    expect(html).not.toMatch(/\sstyle=/);
  });

  it('defaults to the current JST week when no week is given', async () => {
    const { rep, workspaceId } = await setUp();
    // 2026-12-10 09:00 JST is in the week of Monday 2026-12-07.
    const html = await (await getPage(app(), env, reportPath(workspaceId), rep)).text();
    expect(html).toContain('2026-12-07');
  });

  it('treats a Sunday 23:59 JST instant as part of the same week and Monday 00:00 as the next', async () => {
    const { rep, workspaceId } = await setUp();
    clock.now = new Date('2026-12-13T23:59:59+09:00');
    expect(await (await getPage(app(), env, reportPath(workspaceId), rep)).text()).toContain('2026-12-07');
    clock.now = new Date('2026-12-14T00:00:00+09:00');
    expect(await (await getPage(app(), env, reportPath(workspaceId), rep)).text()).toContain('2026-12-14');
  });

  it('shows the no-activity message and no summary for a week with no activity', async () => {
    figures.value = zeroAggregates(WEEK);
    const { rep, workspaceId } = await setUp();
    const html = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    expect(html).toContain(en['weekly.noActivity']);
    expect(countOf(html, en['weekly.row.newLeads'])).toBe('0');
  });

  it('rejects a malformed week with 400', async () => {
    const { rep, workspaceId } = await setUp();
    const res = await getPage(app(), env, reportPath(workspaceId, '?week=2026-02-30'), rep);
    expect(res.status).toBe(400);
    expect(source.calls).toBe(0);
  });
});

describe('membership and roles', () => {
  it('returns 404 to a signed-in non-member, without computing anything', async () => {
    const { workspaceId } = await setUp();
    const outsider = await signIn('outsider-sub');
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), outsider);
    expect(res.status).toBe(404);
    expect(source.calls).toBe(0);
  });

  it('redirects or refuses an anonymous request (no session)', async () => {
    const { workspaceId } = await setUp();
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`));
    expect([302, 303, 401, 403]).toContain(res.status);
    expect(source.calls).toBe(0);
  });

  it('refuses a Rep asking for another rep report with 403', async () => {
    const { rep, workspaceId } = await setUp();
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=owner-sub`), rep);
    expect(res.status).toBe(403);
    expect(source.calls).toBe(0);
  });

  it('shows an Owner only a confirmed report, never a draft', async () => {
    const { owner, workspaceId } = await setUp();
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(en['weekly.ownerNoReport']);
    expect(countOf(html, en['weekly.row.newLeads'])).toBeNull();
    expect(source.calls).toBe(0);
  });

  it('shows an Owner landing with the Reps and no report links while nothing is confirmed', async () => {
    const { owner, workspaceId } = await setUp();
    const res = await getPage(app(), env, reportPath(workspaceId), owner);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(en['weekly.ownerLanding']);
    expect(html).toContain('Person rep-sub');
    expect(html).toContain(en['weekly.ownerNoConfirmed']);
    expect(html).not.toContain('rep=rep-sub');
    expect(html).not.toContain(en['weekly.confirm']);
    expect(source.calls).toBe(0);
  });

  it('lists only confirmed weeks on the Owner landing, each linking to its report, with a week selector', async () => {
    const { owner, rep, workspaceId } = await setUp();
    clock.now = new Date(WEEK_ENDED_AT);
    const confirmedRes = await postForm(
      app(),
      env,
      `/workspaces/${workspaceId}/weekly-report/confirm`,
      { week: WEEK },
      { cookie: rep },
    );
    expect(confirmedRes.status).toBe(303);
    // A draft saved for another week must stay invisible to the Owner.
    await new D1LeadRepository(d1Over(db)).upsertWeeklyReport(workspaceId, {
      id: 'draft-1',
      repSub: 'rep-sub',
      weekStart: '2026-11-30',
      aggregates: figures.value,
      narrative: null,
      status: 'draft',
      retroactiveRecorded: 0,
    });
    source.calls = 0;
    const html = await (await getPage(app(), env, reportPath(workspaceId), owner)).text();
    expect(html).toContain(`href="${reportPath(workspaceId, `?rep=rep-sub&amp;week=${WEEK}`)}"`);
    expect(html).not.toContain('2026-11-30');
    expect(html).toContain('type="date"');
    expect(source.calls).toBe(0);
  });

  it('filters the Owner landing by week', async () => {
    const { owner, rep, workspaceId } = await setUp();
    clock.now = new Date(WEEK_ENDED_AT);
    await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week: WEEK }, { cookie: rep });
    const same = await (await getPage(app(), env, reportPath(workspaceId, '?week=2026-12-09'), owner)).text();
    expect(same).toContain(`week=${WEEK}`);
    const other = await (await getPage(app(), env, reportPath(workspaceId, '?week=2026-11-18'), owner)).text();
    expect(other).not.toContain('rep=rep-sub');
    expect(other).toContain(en['weekly.ownerNoConfirmed']);
  });

  it('rejects an invalid week on the Owner landing with 400', async () => {
    const { owner, workspaceId } = await setUp();
    expect((await getPage(app(), env, reportPath(workspaceId, '?week=nope'), owner)).status).toBe(400);
  });

  it('lands a Rep on their own current week, which cannot be confirmed until it has ended', async () => {
    const { rep, workspaceId } = await setUp();
    const html = await (await getPage(app(), env, reportPath(workspaceId), rep)).text();
    expect(html).toContain(`${en['weekly.weekOf']} ${WEEK} - 2026-12-13`);
    expect(html).toContain(en['weekly.notEnded']);
    expect(html).not.toContain(en['weekly.confirm']);
  });
});

describe('POST /workspaces/:id/weekly-report/confirm', () => {
  beforeEach(() => {
    clock.now = new Date(WEEK_ENDED_AT);
  });

  async function confirm(cookie: string, workspaceId: string, origin: string | null = 'http://localhost') {
    return await postForm(
      app(),
      env,
      `/workspaces/${workspaceId}/weekly-report/confirm`,
      { week: WEEK },
      { cookie, origin },
    );
  }

  it('lets the Rep confirm, then the Owner sees the stored totals', async () => {
    const { owner, rep, workspaceId } = await setUp();
    const res = await confirm(rep, workspaceId);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(reportPath(workspaceId, `?week=${WEEK}&confirmed=1`));

    const ownerHtml = await (
      await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner)
    ).text();
    expect(countOf(ownerHtml, en['weekly.row.newLeads'])).toBe('5');
    expect(ownerHtml).not.toContain(en['weekly.statusDraft']);
  });

  it('keeps confirmed totals unchanged when the source changes afterwards', async () => {
    const { owner, rep, workspaceId } = await setUp();
    await confirm(rep, workspaceId);
    figures.value = withFigures(zeroAggregates(WEEK), { newLeads: 99 });

    const repHtml = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    const ownerHtml = await (
      await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner)
    ).text();
    expect(countOf(repHtml, en['weekly.row.newLeads'])).toBe('5');
    expect(countOf(ownerHtml, en['weekly.row.newLeads'])).toBe('5');
  });

  it('refuses a second confirmation with 409 and leaves the stored totals as they were', async () => {
    const { owner, rep, workspaceId } = await setUp();
    await confirm(rep, workspaceId);
    figures.value = withFigures(zeroAggregates(WEEK), { newLeads: 99 });
    const again = await confirm(rep, workspaceId);
    expect(again.status).toBe(409);
    const ownerHtml = await (
      await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner)
    ).text();
    expect(countOf(ownerHtml, en['weekly.row.newLeads'])).toBe('5');
  });

  it('refuses an Owner with 403 (only the Rep confirms their own report)', async () => {
    const { owner, workspaceId } = await setUp();
    const res = await confirm(owner, workspaceId);
    expect(res.status).toBe(403);
  });

  it('refuses a cross-site POST with 403', async () => {
    const { rep, workspaceId } = await setUp();
    const res = await confirm(rep, workspaceId, 'https://evil.example');
    expect(res.status).toBe(403);
    expect(
      await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), rep).then((r) => r.status),
    ).toBe(200);
  });

  it('shows nothing from a non-member: 404 with no stored row written', async () => {
    const { workspaceId } = await setUp();
    const outsider = await signIn('outsider-sub');
    const res = await confirm(outsider, workspaceId);
    expect(res.status).toBe(404);
    const row = db.prepare('SELECT COUNT(*) AS n FROM weekly_reports').get() as { n: number };
    expect(row.n).toBe(0);
  });

  it('propagates a source failure as an explicit error (no silent fallback)', async () => {
    const { rep, workspaceId } = await setUp();
    source.aggregate = async () => {
      throw new Error('source down');
    };
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep);
    expect(res.status).toBe(500);
  });
});

describe('a week must have ended before it can be confirmed (requirements 9)', () => {
  async function confirmWeek(cookie: string, workspaceId: string, week: CalendarDate) {
    return await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week }, { cookie });
  }

  it('refuses to confirm the current week before Sunday 24:00 JST with 409, and writes no row', async () => {
    const { rep, workspaceId } = await setUp();
    clock.now = new Date('2026-12-13T23:59:59+09:00');
    const res = await confirmWeek(rep, workspaceId, WEEK);
    expect(res.status).toBe(409);
    const row = db.prepare('SELECT COUNT(*) AS n FROM weekly_reports').get() as { n: number };
    expect(row.n).toBe(0);
  });

  it('refuses to confirm a future week, even when it is chosen on the URL', async () => {
    const { rep, workspaceId } = await setUp();
    const res = await confirmWeek(rep, workspaceId, '2026-12-14');
    expect(res.status).toBe(409);
    const row = db.prepare('SELECT COUNT(*) AS n FROM weekly_reports').get() as { n: number };
    expect(row.n).toBe(0);
  });

  it('shows the Rep no confirm action for a week that has not ended', async () => {
    const { rep, workspaceId } = await setUp();
    const html = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    expect(html).not.toContain(`/workspaces/${workspaceId}/weekly-report/confirm`);
  });

  it('confirms the week once Sunday 24:00 JST has passed', async () => {
    const { rep, workspaceId } = await setUp();
    clock.now = new Date('2026-12-14T00:00:00+09:00');
    const res = await confirmWeek(rep, workspaceId, WEEK);
    expect(res.status).toBe(303);
  });
});

describe('a week with no events is a no-activity report, even when leads exist (requirements 9)', () => {
  // Leads registered earlier are still in the end-of-week snapshot; they are not activity in this week.
  function withExistingLeads(): WeeklyAggregates {
    const base = zeroAggregates(WEEK);
    return {
      ...base,
      leadsByState: { ...base.leadsByState, Contacted: 3 },
      primaryAxisCounts: { ...base.primaryAxisCounts, [AXES[0] as string]: 3 } as WeeklyAggregates['primaryAxisCounts'],
    };
  }

  it('shows the no-activity message and no summary when only the lead snapshot is non-zero', async () => {
    figures.value = withExistingLeads();
    const { rep, workspaceId } = await setUp();
    const html = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    expect(html).toContain(en['weekly.noActivity']);
    expect(html).toContain(en['weekly.summaryNone']);
  });

  it('does not call the writer and stores no summary when such a week is confirmed', async () => {
    figures.value = withExistingLeads();
    clock.now = new Date(WEEK_ENDED_AT);
    const { rep, workspaceId } = await setUp();
    const res = await postForm(
      app(),
      env,
      `/workspaces/${workspaceId}/weekly-report/summary`,
      { week: WEEK },
      { cookie: rep, origin: 'http://localhost' },
    );
    expect(await res.json()).toEqual({ status: 'no_activity' });
    expect(writer.calls).toHaveLength(0);
    await postForm(
      app(),
      env,
      `/workspaces/${workspaceId}/weekly-report/confirm`,
      { week: WEEK, narrative: 'Zero. Zero.' },
      { cookie: rep },
    );
    const stored = await new D1LeadRepository(d1Over(db)).getWeeklyReport(workspaceId, 'rep-sub', WEEK);
    expect(stored?.narrative).toBeNull();
  });
});

describe('labels for every aggregate key exist in en.json', () => {
  it('has a label for every enum value the report shows', () => {
    const labels = en as Record<string, string>;
    const expected = [
      ...ELIGIBILITY_EXCLUSION_REASONS.map((r) => `weekly.excluded.${r}`),
      ...['minor_issue', 'no_candidate'].map((r) => `weekly.notFit.${r}`),
      ...CHANNELS.map((c) => `weekly.channel.${c}`),
      ...REPLY_INTENTS.map((i) => `weekly.intent.${i}`),
      ...LOST_REASONS.map((r) => `weekly.lost.${r}`),
      ...AXES.map((a) => `weekly.axis.${a}`),
      ...LEAD_STATES.map((s) => `weekly.state.${s}`),
    ];
    const missing = expected.filter((key) => !Object.hasOwn(labels, key));
    expect(missing).toEqual([]);
  });
});

// Confirmed rows are written through the existing D1 adapter; this checks the stored shape.
describe('stored confirmed report', () => {
  beforeEach(() => {
    clock.now = new Date(WEEK_ENDED_AT);
  });

  it('is written with status confirmed and the aggregates as JSON', async () => {
    const { rep, workspaceId } = await setUp();
    await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week: WEEK }, { cookie: rep });
    const stored = await new D1LeadRepository(d1Over(db)).getWeeklyReport(workspaceId, 'rep-sub', WEEK);
    expect(stored?.status).toBe('confirmed');
    expect(stored?.aggregates.newLeads).toBe(5);
  });
});

describe('confirmed report stored before Eligible and Fit were counted', () => {
  beforeEach(() => {
    clock.now = new Date(WEEK_ENDED_AT);
  });

  it('shows a not-recorded display for those rows, never undefined, and keeps the other counts', async () => {
    const { owner, rep, workspaceId } = await setUp();
    await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week: WEEK }, { cookie: rep });
    db.prepare(
      "UPDATE weekly_reports SET aggregates = json_remove(aggregates, '$.eligible', '$.fit', '$.sentByChannel.phone_visit')",
    ).run();
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('NaN');
    expect(countOf(html, en['weekly.row.eligible'])).toBe(en['weekly.notRecorded']);
    expect(countOf(html, en['weekly.row.fit'])).toBe(en['weekly.notRecorded']);
    expect(countOf(html, en['weekly.channel.phone_visit'])).toBe(en['weekly.notRecorded']);
    expect(countOf(html, en['weekly.row.newLeads'])).toBe('5');
  });
});

describe('retroactive records row', () => {
  beforeEach(() => {
    clock.now = new Date(WEEK_ENDED_AT);
  });

  it('shows the count as its own row on a draft and keeps it after confirmation', async () => {
    figures.retroactive = 2;
    const { owner, rep, workspaceId } = await setUp();
    const draft = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    expect(countOf(draft, en['weekly.row.retroactive'])).toBe('2');
    await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week: WEEK }, { cookie: rep });
    figures.retroactive = 9;
    const ownerHtml = await (
      await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner)
    ).text();
    expect(countOf(ownerHtml, en['weekly.row.retroactive'])).toBe('2');
  });
});

describe('confirm is atomic', () => {
  beforeEach(() => {
    clock.now = new Date(WEEK_ENDED_AT);
  });

  it('returns 409 and keeps the first values when another confirmation lands between the check and the write', async () => {
    const { rep, workspaceId } = await setUp();
    const repo = new D1LeadRepository(d1Over(db));
    const original = source.aggregate.bind(source);
    source.aggregate = async (...args) => {
      const counts = await original(...args);
      // A concurrent request confirms first, after this request's pre-check.
      await repo.confirmWeeklyReport(workspaceId, {
        id: 'winner',
        repSub: 'rep-sub',
        weekStart: WEEK,
        aggregates: figures.value,
        narrative: null,
        status: 'confirmed',
        retroactiveRecorded: 0,
      });
      return counts;
    };
    const res = await postForm(
      app(),
      env,
      `/workspaces/${workspaceId}/weekly-report/confirm`,
      { week: WEEK },
      { cookie: rep },
    );
    expect(res.status).toBe(409);
    expect((await repo.getWeeklyReport(workspaceId, 'rep-sub', WEEK))?.id).toBe('winner');
  });
});

describe('BYOK client script on the report page', () => {
  it('loads the same-origin script for a Rep draft, with no inline script and no key value', async () => {
    const { rep, workspaceId } = await setUp();
    clock.now = new Date(WEEK_ENDED_AT);
    const res = await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep);
    const html = await res.text();
    expect(html).toContain('src="/assets/byok-client.js"');
    expect(html).not.toMatch(/<script nonce/);
    expect(html).toContain(`/workspaces/${workspaceId}/weekly-report/summary`);
    expect(html).not.toContain(KEY);
  });

  it('puts the key only in the two request headers inside the shared static script', () => {
    expect(BYOK_CLIENT_SCRIPT).toContain(SUMMARY_KEY_HEADER);
    expect(BYOK_CLIENT_SCRIPT).toContain(SUMMARY_MODEL_HEADER);
    expect(BYOK_CLIENT_SCRIPT).toContain(BYOK_KEY_NAMES.geminiKey);
    expect(BYOK_CLIENT_SCRIPT).toContain("credentials: 'same-origin'");
  });

  it('is absent for an Owner and for a confirmed report', async () => {
    const { owner, rep, workspaceId } = await setUp();
    await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week: WEEK }, { cookie: rep });
    const confirmed = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    const ownerHtml = await (
      await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner)
    ).text();
    expect(confirmed).not.toContain('byok-client.js');
    expect(ownerHtml).not.toContain('byok-client.js');
  });

  it('links the navigation entry to the workspace-scoped report', async () => {
    const { rep, workspaceId } = await setUp();
    const html = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}`), rep)).text();
    expect(html).toContain(`href="/workspaces/${workspaceId}/weekly-report"`);
    expect(html).not.toContain('href="/weekly-report"');
  });
});

describe('POST /workspaces/:id/weekly-report/summary', () => {
  async function summarize(
    cookie: string,
    workspaceId: string,
    headers: Record<string, string> = {
      'x-gemini-key': KEY,
      'x-gemini-model': MODEL,
    },
    origin: string | null = 'http://localhost',
  ) {
    const form = new URLSearchParams({ week: WEEK });
    const base = {
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    };
    return await app().request(
      `/workspaces/${workspaceId}/weekly-report/summary`,
      {
        method: 'POST',
        headers: origin === null ? base : { ...base, origin },
        body: form.toString(),
      },
      env,
    );
  }

  it('calls the writer once with the credential from the headers and returns the verified summary', async () => {
    const { rep, workspaceId } = await setUp();
    writer.results = [{ ok: true, value: GOOD_SUMMARY }];
    const res = await summarize(rep, workspaceId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'summary', text: GOOD_SUMMARY });
    expect(writer.calls).toEqual([{ provider: 'gemini', modelName: MODEL, apiKey: KEY }]);
  });

  it('regenerates once when the numbers do not match, then returns the summary', async () => {
    const { rep, workspaceId } = await setUp();
    writer.results = [
      { ok: true, value: 'New leads were 77. Two. Three.' },
      { ok: true, value: GOOD_SUMMARY },
    ];
    const res = await summarize(rep, workspaceId);
    expect(await res.json()).toEqual({ status: 'summary', text: GOOD_SUMMARY });
    expect(writer.calls).toHaveLength(2);
  });

  it('returns table only after a second failed verification, never a third call', async () => {
    const { rep, workspaceId } = await setUp();
    writer.results = [
      { ok: true, value: 'Leads 77. Two. Three.' },
      { ok: true, value: 'Leads 78. Two. Three.' },
    ];
    const res = await summarize(rep, workspaceId);
    expect(await res.json()).toEqual({
      status: 'table_only',
      reason: 'invalid_summary',
    });
    expect(writer.calls).toHaveLength(2);
  });

  it('returns table only with the reason when the key is unusable, without a second call', async () => {
    const { rep, workspaceId } = await setUp();
    writer.results = [{ ok: false, failure: 'key_missing' }];
    const res = await summarize(rep, workspaceId, {});
    expect(await res.json()).toEqual({
      status: 'table_only',
      reason: 'key_missing',
    });
    expect(writer.calls).toEqual([{ provider: 'gemini', modelName: '', apiKey: '' }]);
  });

  it('does not call the writer for a week with no activity', async () => {
    figures.value = zeroAggregates(WEEK);
    const { rep, workspaceId } = await setUp();
    const res = await summarize(rep, workspaceId);
    expect(await res.json()).toEqual({ status: 'no_activity' });
    expect(writer.calls).toHaveLength(0);
  });

  it('never writes the key to the response, the database or the logs', async () => {
    const logged: string[] = [];
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error')].map((spy) =>
      spy.mockImplementation((line: unknown) => void logged.push(String(line))),
    );
    try {
      const { rep, workspaceId } = await setUp();
      writer.results = [{ ok: true, value: GOOD_SUMMARY }];
      const res = await summarize(rep, workspaceId);
      expect(await res.text()).not.toContain(KEY);
      expect(res.headers.get('set-cookie') ?? '').not.toContain(KEY);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(logged.join('\n')).not.toContain(KEY);
    const dump = db
      .prepare("SELECT group_concat(aggregates || coalesce(narrative, ''), ' ') AS v FROM weekly_reports")
      .get() as { v: string | null };
    expect(dump.v ?? '').not.toContain(KEY);
  });

  it('refuses a cross-site POST (403), a non-member (404), an Owner (403) and a confirmed week (409)', async () => {
    const { owner, rep, workspaceId } = await setUp();
    const outsider = await signIn('outsider-sub');
    expect((await summarize(rep, workspaceId, undefined, 'https://evil.example')).status).toBe(403);
    expect((await summarize(rep, workspaceId, undefined, null)).status).toBe(403);
    expect((await summarize(outsider, workspaceId)).status).toBe(404);
    expect((await summarize(owner, workspaceId)).status).toBe(403);
    clock.now = new Date(WEEK_ENDED_AT);
    await postForm(app(), env, `/workspaces/${workspaceId}/weekly-report/confirm`, { week: WEEK }, { cookie: rep });
    expect((await summarize(rep, workspaceId)).status).toBe(409);
    expect(writer.calls).toHaveLength(0);
  });
});

describe('confirm with a summary', () => {
  beforeEach(() => {
    clock.now = new Date(WEEK_ENDED_AT);
  });

  async function confirmWith(cookie: string, workspaceId: string, narrative: string) {
    return await postForm(
      app(),
      env,
      `/workspaces/${workspaceId}/weekly-report/confirm`,
      { week: WEEK, narrative },
      { cookie },
    );
  }

  it('stores a summary that still passes the numeric check', async () => {
    const { owner, rep, workspaceId } = await setUp();
    const res = await confirmWith(rep, workspaceId, GOOD_SUMMARY);
    expect(res.headers.get('location')).toBe(reportPath(workspaceId, `?week=${WEEK}&confirmed=1`));
    const html = await (await getPage(app(), env, reportPath(workspaceId, `?week=${WEEK}&rep=rep-sub`), owner)).text();
    expect(html).toContain(GOOD_SUMMARY);
  });

  it('drops a summary with a number outside the totals and says so (table only)', async () => {
    const { rep, workspaceId } = await setUp();
    const res = await confirmWith(rep, workspaceId, 'There were 4242 leads. Two. Three.');
    expect(res.headers.get('location')).toBe(reportPath(workspaceId, `?week=${WEEK}&confirmed=1&summary=dropped`));
    const html = await (await getPage(app(), env, res.headers.get('location') ?? '', rep)).text();
    expect(html).toContain(en['weekly.summaryDropped']);
    expect(html).not.toContain('4242');
  });

  it('drops a summary longer than the configured cap', async () => {
    const { rep, workspaceId } = await setUp();
    const res = await confirmWith(
      rep,
      workspaceId,
      `${GOOD_SUMMARY} ${'x'.repeat(RULES.weeklyReport.narrativeMaxChars)}`,
    );
    expect(res.headers.get('location')).toContain('summary=dropped');
  });

  it('stores no summary for a week with no activity', async () => {
    figures.value = zeroAggregates(WEEK);
    const { rep, workspaceId } = await setUp();
    const res = await confirmWith(rep, workspaceId, 'Zero. Zero. Zero.');
    expect(res.headers.get('location')).toContain('summary=dropped');
  });
});
