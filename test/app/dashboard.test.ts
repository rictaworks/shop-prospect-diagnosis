import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { LEAD_STATES } from '../../src/core/types';
import { createSessionToken } from '../../src/app/auth/session';
import { SESSION_COOKIE, SESSION_SECRET, ORIGIN, createTestApp, createTestDb, testEnv, type TestEnv } from './auth/harness';
import { replyReasonOf } from '../../src/app/views/dashboard';
import { createDashboardRoutes, loadDashboardConfig } from '../../src/app/routes/dashboard';
import { createLeadRoutes } from '../../src/app/routes/leads';
import type { AppEnvironment } from '../../src/app/env';
import { findHardcodedStrings, listFiles, scan } from '../conventions/scanner';

// Dashboard (requirements 2, 6.2, 6.3, 10, 11.5). Counts follow the 18 lead states; a Rep sees their own
// leads and an Owner sees the workspace. Follow-up due dates and calendar days are JST.

const ROOT = resolve(__dirname, '../..');
const NOW = new Date('2026-12-10T09:00:00+09:00');
const OWNER = 'owner-sub';
const REP_A = 'rep-a-sub';
const REP_B = 'rep-b-sub';
const OUTSIDER = 'outsider-sub';
const W1 = 'ws-1';
const W2 = 'ws-2';
const W_EMPTY = 'ws-empty';
const DASHBOARD_PATH = `/workspaces/${W1}/dashboard`;
const NOW_JST = '2026-12-10T09:00:00+09:00';

let db: DatabaseSync;
let env: TestEnv;
let counter: number;

beforeEach(() => {
  db = createTestDb();
  env = testEnv(db);
  counter = 0;
  for (const [sub, name] of [
    [OWNER, 'Owner Person'],
    [REP_A, 'Rep A Person'],
    [REP_B, 'Rep B Person'],
    [OUTSIDER, 'Outsider Person'],
  ] as const) {
    db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(sub, name);
  }
  for (const id of [W1, W2, W_EMPTY]) {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(id, `Workspace ${id}`, NOW_JST);
  }
  membership(W1, OWNER, 'Owner');
  membership(W1, REP_A, 'Rep');
  membership(W1, REP_B, 'Rep');
  membership(W2, OUTSIDER, 'Owner');
  membership(W_EMPTY, OWNER, 'Owner');
});

afterEach(() => {
  db.close();
});

function membership(workspaceId: string, sub: string, role: 'Owner' | 'Rep'): void {
  counter += 1;
  db.prepare('INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)').run(
    `m-${counter}`,
    workspaceId,
    sub,
    role,
    NOW_JST,
  );
}

function appAt(now: Date): Hono<AppEnvironment> {
  const deps = { fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => now };
  const built = createTestApp(deps);
  built.route('/', createDashboardRoutes(deps));
  built.route('/', createLeadRoutes(deps));
  return built;
}

async function cookieFor(sub: string, now: Date): Promise<string> {
  const token = await createSessionToken(sub, SESSION_SECRET, Math.floor(now.getTime() / 1000));
  return `${SESSION_COOKIE}=${token}`;
}

async function get(path: string, sub: string | null, now: Date = NOW): Promise<Response> {
  const headers: Record<string, string> = sub === null ? {} : { cookie: await cookieFor(sub, now) };
  return appAt(now).request(path, { headers }, env);
}

interface SeedLead {
  workspaceId?: string;
  storeUrl: string;
  repSub?: string;
  state?: string;
  nextDueOn?: string | null;
  tradeName?: string;
  municipality?: string;
}

function seedLead(seed: SeedLead): string {
  counter += 1;
  const id = `lead-${counter}`;
  db.prepare('INSERT OR IGNORE INTO stores (normalized_url) VALUES (?)').run(seed.storeUrl);
  db.prepare(
    'INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?, ?)',
  ).run(seed.workspaceId ?? W1, seed.storeUrl, seed.tradeName ?? 'Store', 'restaurant', seed.municipality ?? 'Setagaya');
  db.prepare(
    `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, lock_until, next_due_on, dormant_count, optout_token_hash)
     VALUES (?, ?, ?, ?, ?, NULL, ?, 0, ?)`,
  ).run(
    id,
    seed.workspaceId ?? W1,
    seed.storeUrl,
    seed.repSub ?? REP_A,
    seed.state ?? 'Candidate',
    seed.nextDueOn ?? null,
    `hash-${id}`,
  );
  return id;
}

function seedNotification(input: {
  userSub: string;
  leadId: string;
  kind: string;
  dueOn: string;
  readAt?: string | null;
  workspaceId?: string;
}): void {
  counter += 1;
  db.prepare(
    `INSERT INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `n-${counter}`,
    input.workspaceId ?? W1,
    input.userSub,
    input.kind,
    input.leadId,
    input.dueOn,
    NOW_JST,
    input.readAt ?? null,
  );
}

/** The count printed next to a state label in the "Leads by state" list. */
function stateCountIn(html: string, state: string): number {
  const pattern = new RegExp(`data-state="${state}"[^>]*>[\\s\\S]*?<b[^>]*>(\\d+)</b>`);
  const match = pattern.exec(html);
  if (match === null) throw new Error(`no count row for ${state}`);
  return Number(match[1]);
}

describe('dashboard: roles and workspace isolation (requirements 2)', () => {
  it('a non-member gets 404 and no lead content', async () => {
    seedLead({ storeUrl: 'visible.jp', tradeName: 'Visible Store', nextDueOn: '2026-12-10', state: 'Contacted' });
    const res = await get(DASHBOARD_PATH, OUTSIDER);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('Visible Store');
  });

  it('a signed-out visitor is redirected to sign-in', async () => {
    const res = await get(DASHBOARD_PATH, null);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('a Rep sees counts and due lists for their own leads only', async () => {
    seedLead({ storeUrl: 'mine.jp', repSub: REP_A, state: 'Replied', tradeName: 'Mine Reply' });
    seedLead({ storeUrl: 'theirs.jp', repSub: REP_B, state: 'Replied', tradeName: 'Other Reply' });
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(stateCountIn(html, 'Replied')).toBe(1);
    expect(html).toContain('Mine Reply');
    expect(html).not.toContain('Other Reply');
  });

  it('an Owner sees the counts and lists of every lead in the workspace', async () => {
    seedLead({ storeUrl: 'mine.jp', repSub: REP_A, state: 'Replied', tradeName: 'Mine Reply' });
    seedLead({ storeUrl: 'theirs.jp', repSub: REP_B, state: 'Replied', tradeName: 'Other Reply' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(stateCountIn(html, 'Replied')).toBe(2);
    expect(html).toContain('Mine Reply');
    expect(html).toContain('Other Reply');
  });

  it('leads and notifications of another workspace are never shown', async () => {
    seedLead({ storeUrl: 'elsewhere.jp', workspaceId: W2, repSub: OUTSIDER, state: 'Replied', tradeName: 'Elsewhere Store' });
    const leadId = seedLead({ storeUrl: 'other-ws.jp', workspaceId: W2, repSub: OUTSIDER, tradeName: 'Other Workspace Lead' });
    seedNotification({ userSub: OWNER, leadId, kind: 'opt_out_received', dueOn: '2026-12-10', workspaceId: W2 });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).not.toContain('Elsewhere Store');
    expect(html).not.toContain('Other Workspace Lead');
  });
});

function figureIn(html: string, key: string): number {
  const match = new RegExp(`data-figure="${key}"[^>]*>(\\d+)<`).exec(html);
  if (match === null) throw new Error(`no figure ${key}`);
  return Number(match[1]);
}

function seedMeeting(leadId: string, scheduledOn: string | null): void {
  counter += 1;
  db.prepare('INSERT INTO meetings (id, lead_id, scheduled_on, recorded_at) VALUES (?, ?, ?, ?)').run(`mt-${counter}`, leadId, scheduledOn, NOW_JST);
}

describe('dashboard: Ready to send and Meetings this week tiles (app-ui Main)', () => {
  it('an Owner sees every Ready lead and every meeting scheduled in the JST week of today', async () => {
    seedLead({ storeUrl: 'r1.jp', state: 'Ready', repSub: REP_A });
    seedLead({ storeUrl: 'r2.jp', state: 'Ready', repSub: REP_B });
    seedLead({ storeUrl: 'r3.jp', state: 'Candidate' });
    const a = seedLead({ storeUrl: 'm1.jp', state: 'MeetingSet', repSub: REP_A });
    const b = seedLead({ storeUrl: 'm2.jp', state: 'MeetingSet', repSub: REP_B });
    const c = seedLead({ storeUrl: 'm3.jp', state: 'MeetingSet', repSub: REP_A });
    const other = seedLead({ storeUrl: 'm4.jp', state: 'MeetingSet', workspaceId: W2, repSub: OUTSIDER });
    seedMeeting(a, '2026-12-07'); // Monday of the week of 2026-12-10
    seedMeeting(b, '2026-12-13'); // Sunday
    seedMeeting(c, '2026-12-14'); // next Monday: not this week
    seedMeeting(other, '2026-12-09'); // another workspace
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).toContain(en['dashboard.figures.ready']);
    expect(html).toContain(en['dashboard.figures.meetings']);
    expect(figureIn(html, 'ready')).toBe(2);
    expect(figureIn(html, 'meetings')).toBe(2);
  });

  it('a Rep sees only their own leads in both tiles', async () => {
    seedLead({ storeUrl: 'r1.jp', state: 'Ready', repSub: REP_A });
    seedLead({ storeUrl: 'r2.jp', state: 'Ready', repSub: REP_B });
    const a = seedLead({ storeUrl: 'm1.jp', state: 'MeetingSet', repSub: REP_A });
    const b = seedLead({ storeUrl: 'm2.jp', state: 'MeetingSet', repSub: REP_B });
    seedMeeting(a, '2026-12-10');
    seedMeeting(b, '2026-12-10');
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(figureIn(html, 'ready')).toBe(1);
    expect(figureIn(html, 'meetings')).toBe(1);
  });
});

describe('dashboard: counts by the 18 lead states (requirements 6.1, 11.5)', () => {
  it('shows every state with its count, including zero', async () => {
    seedLead({ storeUrl: 'a.jp', state: 'Candidate' });
    seedLead({ storeUrl: 'b.jp', state: 'Candidate' });
    seedLead({ storeUrl: 'c.jp', state: 'Stopped' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    for (const state of LEAD_STATES) expect(html, state).toContain(`data-state="${state}"`);
    expect(stateCountIn(html, 'Candidate')).toBe(2);
    expect(stateCountIn(html, 'Stopped')).toBe(1);
    expect(stateCountIn(html, 'Won')).toBe(0);
  });

  it('shows the empty state when the workspace has no leads', async () => {
    const res = await get(`/workspaces/${W_EMPTY}/dashboard`, OWNER);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(en['dashboard.empty.title']);
    expect(html).toContain(en['dashboard.due.empty']);
    expect(html).toContain(en['dashboard.replies.empty']);
    expect(html).toContain(en['dashboard.notifications.empty']);
  });
});

describe('dashboard: follow-ups due today (JST calendar day, requirements 6.2)', () => {
  it('lists Contacted and FollowedUp1 leads whose next due date is today, with a link to the lead', async () => {
    const id = seedLead({ storeUrl: 'due.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'Due Today Store' });
    seedLead({ storeUrl: 'due2.jp', state: 'FollowedUp1', nextDueOn: '2026-12-10', tradeName: 'Second Due Store' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).toContain('Due Today Store');
    expect(html).toContain('Second Due Store');
    expect(html).toContain(`href="/workspaces/${W1}/leads/${id}"`);
  });

  it('excludes leads due yesterday or tomorrow, and states that are not follow-up sends', async () => {
    seedLead({ storeUrl: 'yesterday.jp', state: 'Contacted', nextDueOn: '2026-12-09', tradeName: 'Yesterday Store' });
    seedLead({ storeUrl: 'tomorrow.jp', state: 'Contacted', nextDueOn: '2026-12-11', tradeName: 'Tomorrow Store' });
    seedLead({ storeUrl: 'followup2.jp', state: 'FollowedUp2', nextDueOn: '2026-12-10', tradeName: 'Timeout Store' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).not.toContain('Yesterday Store');
    expect(html).not.toContain('Tomorrow Store');
    expect(html).not.toContain('Timeout Store');
    expect(html).toContain(en['dashboard.due.empty']);
  });

  it('counts the day in JST: at 00:30 JST the JST date is already the next day', async () => {
    // 2026-12-09T15:30Z is 2026-12-10 00:30 in JST.
    seedLead({ storeUrl: 'jst.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'Just After Midnight' });
    seedLead({ storeUrl: 'utc.jp', state: 'Contacted', nextDueOn: '2026-12-09', tradeName: 'Previous JST Day' });
    const html = await (await get(DASHBOARD_PATH, OWNER, new Date('2026-12-10T00:30:00+09:00'))).text();
    expect(html).toContain('Just After Midnight');
    expect(html).not.toContain('Previous JST Day');
  });

  it('at 23:59 JST the due day is still the same JST day, and the next day is not yet due', async () => {
    seedLead({ storeUrl: 'late.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'Late Evening Store' });
    seedLead({ storeUrl: 'next.jp', state: 'Contacted', nextDueOn: '2026-12-11', tradeName: 'Next Day Store' });
    const html = await (await get(DASHBOARD_PATH, OWNER, new Date('2026-12-10T23:59:00+09:00'))).text();
    expect(html).toContain('Late Evening Store');
    expect(html).not.toContain('Next Day Store');
  });
});

describe('dashboard: replies waiting for confirmation (requirements 7, 6.3)', () => {
  it('lists Replied leads, including a possible stop request still in Replied', async () => {
    const id = seedLead({ storeUrl: 'reply.jp', state: 'Replied', tradeName: 'Replied Cafe' });
    seedLead({ storeUrl: 'engaged.jp', state: 'Engaged', tradeName: 'Engaged Shop' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).toContain('Replied Cafe');
    expect(html).toContain(`href="/workspaces/${W1}/leads/${id}"`);
    expect(html).not.toContain('Engaged Shop');
  });
});

async function markRead(workspaceId: string, notificationId: string, sub: string, origin: string | null = ORIGIN): Promise<Response> {
  const headers: Record<string, string> = { cookie: await cookieFor(sub, NOW), 'content-type': 'application/x-www-form-urlencoded' };
  if (origin !== null) headers.origin = origin;
  return appAt(NOW).request(`/workspaces/${workspaceId}/dashboard/notifications/${notificationId}/read`, { method: 'POST', headers, body: '' }, env);
}

function readAtOf(id: string): string | null {
  return (db.prepare('SELECT read_at FROM notifications WHERE id = ?').get(id) as { read_at: string | null }).read_at;
}

describe('dashboard: mark a notification as read', () => {
  it('marks the signed-in users own notification read and redirects back to the dashboard', async () => {
    const leadId = seedLead({ storeUrl: 'mr.jp', state: 'Stopped', tradeName: 'Read Me Shop' });
    seedNotification({ userSub: REP_A, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    const res = await markRead(W1, `n-${counter}`, REP_A);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(DASHBOARD_PATH);
    expect(readAtOf(`n-${counter}`)).toBe(NOW_JST);
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(html).not.toContain('Read Me Shop');
  });

  it('renders a mark-as-read form for each listed notification', async () => {
    const leadId = seedLead({ storeUrl: 'form.jp', state: 'Stopped' });
    seedNotification({ userSub: REP_A, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(html).toContain(`action="${DASHBOARD_PATH}/notifications/n-${counter}/read"`);
    expect(html).toContain(en['dashboard.notifications.markRead']);
  });

  it('refuses a request without a same-origin Origin header', async () => {
    const leadId = seedLead({ storeUrl: 'o.jp', state: 'Stopped' });
    seedNotification({ userSub: REP_A, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    expect((await markRead(W1, `n-${counter}`, REP_A, null)).status).toBe(403);
    expect((await markRead(W1, `n-${counter}`, REP_A, 'https://evil.example')).status).toBe(403);
    expect(readAtOf(`n-${counter}`)).toBeNull();
  });

  it('cannot mark another users notification', async () => {
    const leadId = seedLead({ storeUrl: 'other.jp', state: 'Stopped' });
    seedNotification({ userSub: REP_B, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    expect((await markRead(W1, `n-${counter}`, REP_A)).status).toBe(404);
    expect(readAtOf(`n-${counter}`)).toBeNull();
  });

  it('cannot mark a notification through a different workspace, and a non-member gets 404', async () => {
    const leadId = seedLead({ storeUrl: 'ws.jp', state: 'Stopped' });
    seedNotification({ userSub: OWNER, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    expect((await markRead(W_EMPTY, `n-${counter}`, OWNER)).status).toBe(404);
    expect((await markRead(W1, `n-${counter}`, OUTSIDER)).status).toBe(404);
    expect(readAtOf(`n-${counter}`)).toBeNull();
  });

  it('requires sign-in', async () => {
    const res = await appAt(NOW).request(`${DASHBOARD_PATH}/notifications/n-1/read`, { method: 'POST', headers: { origin: ORIGIN } }, env);
    expect([302, 303, 401]).toContain(res.status);
  });
});

describe('dashboard: in-app notifications (requirements 6.3, 10)', () => {
  it('shows the unread notifications of the signed-in user with their kind and store', async () => {
    const leadId = seedLead({ storeUrl: 'stop.jp', state: 'Stopped', tradeName: 'Stopped Bakery' });
    seedNotification({ userSub: REP_A, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(html).toContain('Stopped Bakery');
    expect(html).toContain(en['dashboard.notification.opt_out_received']);
  });

  it('hides notifications addressed to another user, and read notifications', async () => {
    const leadId = seedLead({ storeUrl: 'hidden.jp', state: 'Stopped', tradeName: 'Hidden Notice Shop' });
    seedNotification({ userSub: REP_B, leadId, kind: 'opt_out_received', dueOn: '2026-12-10' });
    seedNotification({ userSub: REP_A, leadId, kind: 'follow_up_due', dueOn: '2026-12-10', readAt: NOW_JST });
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(html).not.toContain('Hidden Notice Shop');
    expect(html).toContain(en['dashboard.notifications.empty']);
  });

  it('shows the meeting cancellation notice with its own label', async () => {
    const leadId = seedLead({ storeUrl: 'meet.jp', state: 'Stopped', tradeName: 'Meeting Shop' });
    seedNotification({ userSub: REP_A, leadId, kind: 'meeting_cancel_required', dueOn: '2026-12-10' });
    const html = await (await get(DASHBOARD_PATH, REP_A)).text();
    expect(html).toContain(en['dashboard.notification.meeting_cancel_required']);
  });
});

describe('dashboard: rendering rules', () => {
  it('escapes store names rendered from user input', async () => {
    seedLead({ storeUrl: 'xss.jp', state: 'Replied', tradeName: '<img src=x onerror=alert(1)>' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('renders no inline style attributes (CSP blocks them)', async () => {
    seedLead({ storeUrl: 'a.jp', state: 'Contacted', nextDueOn: '2026-12-10' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).not.toMatch(/\sstyle=/);
  });

  it('shows the register button to a Rep only', async () => {
    const repHtml = await (await get(DASHBOARD_PATH, REP_A)).text();
    const ownerHtml = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(repHtml).toContain(`href="/workspaces/${W1}/leads/new"`);
    expect(ownerHtml).not.toContain(`href="/workspaces/${W1}/leads/new"`);
  });

  it('the sidebar Dashboard link points at the current workspace', async () => {
    const html = await (await get(`/workspaces/${W1}/leads`, OWNER)).text();
    expect(html).toContain(`href="${DASHBOARD_PATH}"`);
  });

  it('the bare /dashboard address sends a signed-in user to the workspace chooser', async () => {
    const res = await get('/dashboard', OWNER);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/workspaces');
  });
});

function seedContact(leadId: string, kind: 'sent_initial' | 'sent_follow_up' | 'reply_recorded', channel: string, occurredOn: string): void {
  counter += 1;
  db.prepare('INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on) VALUES (?, ?, ?, ?, ?)').run(
    `ce-${counter}`,
    leadId,
    kind,
    channel,
    occurredOn,
  );
}

function seedClassification(
  leadId: string,
  row: { intent: string; confidence: number | null; stopProbability: number | null; classifiedAt?: string; model?: string },
): void {
  counter += 1;
  db.prepare(
    `INSERT INTO reply_classifications (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(`rc-${counter}`, leadId, row.intent, row.confidence, row.stopProbability, row.model ?? 'jev-1.13.0', row.model === 'manual' ? 1 : 0, row.classifiedAt ?? NOW_JST);
}

/** The table row of a due-today lead, found by its store name. */
function dueRowOf(html: string, storeName: string): string {
  const rows = html.split('<tr').filter((row) => row.includes(storeName));
  if (rows.length !== 1) throw new Error(`expected one due row for ${storeName}, found ${rows.length}`);
  return rows[0] ?? '';
}

/** The list item of a reply waiting for confirmation, found by its store name. */
function replyItemOf(html: string, storeName: string): string {
  const items = html.split('<li ').filter((item) => item.includes(storeName));
  if (items.length !== 1) throw new Error(`expected one reply item for ${storeName}, found ${items.length}`);
  return items[0] ?? '';
}

describe('dashboard: next action and channel of follow-ups due today (requirements 6.2, 11.5)', () => {
  it('shows Follow-up 1 for a Contacted lead and Follow-up 2 for a FollowedUp1 lead', async () => {
    seedLead({ storeUrl: 'first.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'First Step Store' });
    seedLead({ storeUrl: 'second.jp', state: 'FollowedUp1', nextDueOn: '2026-12-10', tradeName: 'Second Step Store' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).toContain(en['dashboard.due.nextAction']);
    expect(dueRowOf(html, 'First Step Store')).toContain('data-next-action="follow_up_1"');
    expect(dueRowOf(html, 'First Step Store')).toContain(en['dashboard.due.nextAction.follow_up_1']);
    expect(dueRowOf(html, 'Second Step Store')).toContain('data-next-action="follow_up_2"');
    expect(dueRowOf(html, 'Second Step Store')).toContain(en['dashboard.due.nextAction.follow_up_2']);
  });

  it('shows the channel of the latest send, ignoring replies, and a dash when no send is recorded', async () => {
    const sent = seedLead({ storeUrl: 'sent.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'Sent Channel Store' });
    seedContact(sent, 'sent_initial', 'email', '2026-12-03');
    seedContact(sent, 'sent_follow_up', 'instagram_dm', '2026-12-05');
    seedContact(sent, 'reply_recorded', 'phone_visit', '2026-12-09');
    seedLead({ storeUrl: 'nosend.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'No Send Store' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(dueRowOf(html, 'Sent Channel Store')).toContain('data-channel="instagram_dm"');
    expect(dueRowOf(html, 'Sent Channel Store')).toContain(en['leads.detail.channel.instagram_dm']);
    expect(dueRowOf(html, 'No Send Store')).toContain('data-channel=""');
  });

  it('shows the industry and municipality under the store name', async () => {
    seedLead({ storeUrl: 'meta.jp', state: 'Contacted', nextDueOn: '2026-12-10', tradeName: 'Meta Store', municipality: 'Setagaya' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(html).toContain(`${en['leads.industry.restaurant']} · Setagaya`);
  });
});

describe('dashboard: reason for a reply waiting for confirmation (requirements 7, 11.5)', () => {
  it('a stop probability of 0.3 or more is a possible stop request, with the next step', async () => {
    const id = seedLead({ storeUrl: 'stopprob.jp', state: 'Replied', tradeName: 'Stop Probability Cafe' });
    seedClassification(id, { intent: 'considering', confidence: 0.9, stopProbability: 0.3 });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    const item = replyItemOf(html, 'Stop Probability Cafe');
    expect(item).toContain('data-reply-reason="possible_stop_request"');
    expect(item).toContain(en['dashboard.replies.reason.possible_stop_request']);
    expect(item).toContain(en['dashboard.replies.next.possible_stop_request']);
  });

  it('the stop intent is a possible stop request even with a low stop probability', async () => {
    const id = seedLead({ storeUrl: 'stopintent.jp', state: 'Replied', tradeName: 'Stop Intent Cafe' });
    seedClassification(id, { intent: 'stop', confidence: 0.95, stopProbability: 0.1 });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(replyItemOf(html, 'Stop Intent Cafe')).toContain('data-reply-reason="possible_stop_request"');
  });

  it('a confidence below 0.7 is low confidence', async () => {
    const id = seedLead({ storeUrl: 'lowconf.jp', state: 'Replied', tradeName: 'Low Confidence Cafe' });
    seedClassification(id, { intent: 'interested', confidence: 0.6, stopProbability: 0.05 });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    const item = replyItemOf(html, 'Low Confidence Cafe');
    expect(item).toContain('data-reply-reason="low_confidence"');
    expect(item).toContain(en['dashboard.replies.reason.low_confidence']);
    expect(item).toContain(en['dashboard.replies.next.low_confidence']);
  });

  it('a reply with no classification is unclassified', async () => {
    seedLead({ storeUrl: 'none.jp', state: 'Replied', tradeName: 'Unclassified Cafe' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(replyItemOf(html, 'Unclassified Cafe')).toContain('data-reply-reason="unclassified"');
    expect(replyItemOf(html, 'Unclassified Cafe')).toContain(en['dashboard.replies.reason.unclassified']);
  });

  // Issue 75: a reply classified as other has a classification; it is not shown as "not classified yet".
  it('a reply Jev confidently classified as other shows the other reason, not unclassified', async () => {
    const other = seedLead({ storeUrl: 'other.jp', state: 'Replied', tradeName: 'Other Intent Cafe' });
    seedClassification(other, { intent: 'other', confidence: 0.9, stopProbability: 0.05 });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    const item = replyItemOf(html, 'Other Intent Cafe');
    expect(item).toContain('data-reply-reason="other"');
    expect(item).toContain(en['dashboard.replies.reason.other']);
    expect(item).toContain(en['dashboard.replies.next.other']);
    expect(item).not.toContain(en['dashboard.replies.reason.unclassified']);
  });

  it('a confident decline waiting for confirmation shows the decline reason', async () => {
    const id = seedLead({ storeUrl: 'decline.jp', state: 'Replied', tradeName: 'Decline Cafe' });
    seedClassification(id, { intent: 'decline', confidence: 0.9, stopProbability: 0.05 });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(replyItemOf(html, 'Decline Cafe')).toContain('data-reply-reason="decline"');
  });

  it('a manual decline (no confidence, no stop probability) shows the decline reason', async () => {
    const id = seedLead({ storeUrl: 'mandecline.jp', state: 'Replied', tradeName: 'Manual Decline Cafe' });
    seedClassification(id, { intent: 'decline', confidence: null, stopProbability: null, model: 'manual' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(replyItemOf(html, 'Manual Decline Cafe')).toContain('data-reply-reason="decline"');
  });

  it('a manual other (no confidence) is other, since it is classified (issue 75)', async () => {
    const id = seedLead({ storeUrl: 'manother.jp', state: 'Replied', tradeName: 'Manual Other Cafe' });
    seedClassification(id, { intent: 'other', confidence: null, stopProbability: null, model: 'manual' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(replyItemOf(html, 'Manual Other Cafe')).toContain('data-reply-reason="other"');
  });

  it('uses the latest classification of the lead', async () => {
    const id = seedLead({ storeUrl: 'latest.jp', state: 'Replied', tradeName: 'Latest Classification Cafe' });
    seedClassification(id, { intent: 'interested', confidence: 0.6, stopProbability: 0.05, classifiedAt: '2026-12-09T10:00:00+09:00' });
    seedClassification(id, { intent: 'stop', confidence: 0.9, stopProbability: 0.8, classifiedAt: '2026-12-10T08:00:00+09:00' });
    const html = await (await get(DASHBOARD_PATH, OWNER)).text();
    expect(replyItemOf(html, 'Latest Classification Cafe')).toContain('data-reply-reason="possible_stop_request"');
  });
});

describe('replyReasonOf (pure, injected thresholds)', () => {
  const thresholds = { stopProbabilityThreshold: 0.5, confidenceThreshold: 0.8 };
  const reason = (intent: string, confidence: number | null, stopProbability: number | null) =>
    replyReasonOf({ intent, confidence, stopProbability } as never, thresholds);

  it('no classification is unclassified', () => {
    expect(replyReasonOf(null, thresholds)).toBe('unclassified');
  });
  it('a confidence exactly at the threshold is not low confidence; just under is', () => {
    expect(reason('interested', 0.8, 0.1)).toBe('unclassified');
    expect(reason('interested', 0.79, 0.1)).toBe('low_confidence');
  });
  it('a stop probability just under the threshold is not a stop request; at it is', () => {
    expect(reason('interested', 0.9, 0.49)).not.toBe('possible_stop_request');
    expect(reason('interested', 0.9, 0.5)).toBe('possible_stop_request');
  });
  it('manual classifications (null confidence) decide on intent', () => {
    expect(reason('decline', null, null)).toBe('decline');
    expect(reason('stop', null, null)).toBe('possible_stop_request');
    expect(reason('other', null, null)).toBe('other');
    expect(reason('interested', null, null)).toBe('unclassified');
  });
  it('an other intent is other, after the stop and confidence checks (issue 75)', () => {
    expect(reason('other', 0.9, 0.05)).toBe('other');
    expect(reason('other', 0.9, 0.5)).toBe('possible_stop_request');
    expect(reason('other', 0.6, 0.05)).toBe('low_confidence');
  });
});

describe('dashboard config (requirements 11.5, thresholds in config/)', () => {
  it('reads positive integer list limits and rejects anything else', () => {
    const valid = loadDashboardConfig({ list: { maxRows: 50 }, notifications: { maxRows: 20 } });
    expect(valid.list.maxRows).toBe(50);
    expect(valid.notifications.maxRows).toBe(20);
    expect(() => loadDashboardConfig({ list: { maxRows: 0 }, notifications: { maxRows: 20 } })).toThrow(/dashboard_config_invalid/);
    expect(() => loadDashboardConfig({ list: { maxRows: 5 } })).toThrow(/dashboard_config_invalid/);
  });
});

describe('dashboard conventions', () => {
  it('the dashboard view has no hardcoded user-facing text and no style attributes', () => {
    const file = 'src/app/views/dashboard.tsx';
    const source = readFileSync(resolve(ROOT, file), 'utf8');
    expect(findHardcodedStrings(file, source)).toEqual([]);
    expect(source).not.toMatch(/\sstyle=/);
  });

  it('no view uses an inline style attribute', () => {
    const files = listFiles(resolve(ROOT, 'src/app/views'), ['.tsx']);
    const hits = scan(ROOT, ['src/app/views'], ['.tsx'], (file, source) =>
      /\sstyle=/.test(source) ? [{ file, line: 0, rule: 'inline-style', text: 'style=' }] : [],
    );
    expect(files.length).toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });

  it('every lead state has an en.json label used by the dashboard', () => {
    for (const state of LEAD_STATES) expect(Object.keys(en)).toContain(`leads.state.${state}`);
  });
});
