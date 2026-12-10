import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { createSessionToken } from '../../src/app/auth/session';
import type { AppEnvironment } from '../../src/app/env';
import { createLeadDetailRoutes } from '../../src/app/routes/lead-detail';
import { createLeadDraftRoutes } from '../../src/app/routes/lead-draft';
import { createLeadMeetingRoutes } from '../../src/app/routes/lead-meeting';
import { createLeadReplyRoutes } from '../../src/app/routes/lead-reply';
import type { MessageDrafter, ReplyClassifier } from '../../src/core/ports';
import {
  ORIGIN,
  SESSION_COOKIE,
  SESSION_SECRET,
  createTestApp,
  createTestDb,
  testEnv,
  type TestEnv,
} from './auth/harness';

// Shared fixtures for the reply and meeting tests (issue 18). In-memory SQLite behind the D1 shape; a signed
// cookie signs the caller in. The clock is fixed at 2026-12-10 09:00 JST.

export const NOW = new Date('2026-12-10T09:00:00+09:00');
export const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
export const NOW_JST = '2026-12-10T09:00:00+09:00';
export const OWNER = 'owner-sub';
export const REP_A = 'rep-a-sub';
export const REP_B = 'rep-b-sub';
export const OUTSIDER = 'outsider-sub';
export const W1 = 'ws-1';
export const W2 = 'ws-2';
export { ORIGIN };

export interface Fixture {
  readonly db: DatabaseSync;
  readonly env: TestEnv;
  seedLead(options?: SeedOptions): string;
  app(classifier?: ReplyClassifier): Hono<AppEnvironment>;
}

export interface SeedOptions {
  workspaceId?: string;
  repSub?: string;
  state?: string;
  storeUrl?: string;
  nextDueOn?: string | null;
  dormantCount?: number;
  /** Past Candidate, a lead is diagnosed by default (its first message needed one); false leaves it undiagnosed. */
  diagnosed?: boolean;
}

const DIAGNOSIS_AXES = {
  discovery: { axis: 'discovery', severity: 'high', evidence: ['D1', 'D2'] },
  selection: { axis: 'selection', severity: 'medium', evidence: ['C1'] },
  action: { axis: 'action', severity: 'none', evidence: [] },
  return: { axis: 'return', severity: 'cannot_assess', evidence: [] },
};

/** Stores one fit diagnosis (primary axis discovery) for a lead, replacing the one the lead already has. */
function storeDiagnosis(db: DatabaseSync, leadId: string): void {
  db.prepare(
    `INSERT OR REPLACE INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at)
     VALUES (?, ?, ?, 'discovery', 'fit', '2027-01-07', ?)`,
  ).run(
    `dg-${leadId}`,
    leadId,
    JSON.stringify({ industry: 'hair_salon', diagnosedOn: '2026-12-08', axes: DIAGNOSIS_AXES }),
    NOW_JST,
  );
}

const UNUSED_CLASSIFIER: ReplyClassifier = {
  classify: () => Promise.reject(new Error('classifier must not be called')),
};

// The phone or visit route is on the draft router, which never calls a drafter on that path.
const UNUSED_DRAFTER: MessageDrafter = {
  draft: () => Promise.reject(new Error('drafter must not be called')),
};

export function createFixture(): Fixture {
  const db = createTestDb();
  const env = testEnv(db);
  let counter = 0;
  for (const [sub, name] of [
    [OWNER, 'Owner Person'],
    [REP_A, 'Rep A Person'],
    [REP_B, 'Rep B Person'],
    [OUTSIDER, 'Outsider Person'],
  ] as const) {
    db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run(sub, name);
  }
  for (const id of [W1, W2]) {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(id, `Workspace ${id}`, NOW_JST);
  }
  const member = (workspaceId: string, sub: string, role: 'Owner' | 'Rep'): void => {
    counter += 1;
    db.prepare('INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)').run(
      `m-${counter}`,
      workspaceId,
      sub,
      role,
      NOW_JST,
    );
  };
  member(W1, OWNER, 'Owner');
  member(W1, REP_A, 'Rep');
  member(W1, REP_B, 'Rep');
  member(W2, OUTSIDER, 'Owner');
  for (const [axis, description, priority] of [
    ['discovery', 'Discovery service', 1],
    ['selection', 'Selection service', 2],
  ] as const) {
    db.prepare(
      'INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES (?, ?, ?, ?, ?)',
    ).run(`svc-${axis}`, W1, axis, priority, description);
  }

  return {
    db,
    env,
    seedLead(options = {}) {
      counter += 1;
      const id = `lead-${counter}`;
      const storeUrl = options.storeUrl ?? 'aoba-hair.example';
      db.prepare('INSERT OR IGNORE INTO stores (normalized_url) VALUES (?)').run(storeUrl);
      db.prepare(
        'INSERT OR IGNORE INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?, ?)',
      ).run(options.workspaceId ?? W1, storeUrl, 'Aoba Hair', 'hair_salon', 'Setagaya');
      db.prepare(
        `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, next_due_on, dormant_count, optout_token_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        options.workspaceId ?? W1,
        storeUrl,
        options.repSub ?? REP_A,
        options.state ?? 'Contacted',
        options.nextDueOn === undefined ? '2026-12-14' : options.nextDueOn,
        options.dormantCount ?? 0,
        `hash-${id}`,
      );
      // A lead past Candidate has been contacted and diagnosed (requirements 6.2, 11.6). The reply measurement
      // reads the channel of that first message and the primary axis of its sent measurement, so both are stored.
      if ((options.state ?? 'Contacted') !== 'Candidate') {
        db.prepare(
          `INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on, recorded_at)
           VALUES (?, ?, 'sent_initial', 'email', '2026-12-08', ?)`,
        ).run(`ce-${id}`, id, NOW_JST);
        if (options.diagnosed !== false) {
          storeDiagnosis(db, id);
          // The first send is measured with the primary axis it was sent under (11.6); replies are counted under it.
          db.prepare(
            `INSERT INTO metric_events (id, lead_id, name, payload, occurred_at)
             VALUES (?, ?, 'sent', '{"channel":"email","primaryAxis":"discovery"}', '2026-12-08T09:00:00+09:00')`,
          ).run(`me-sent-${id}`, id);
        }
      }
      return id;
    },
    app(classifier = UNUSED_CLASSIFIER) {
      const deps = { fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => NOW };
      const built = createTestApp(deps);
      built.route('/', createLeadDetailRoutes(deps));
      built.route('/', createLeadReplyRoutes(deps, classifier));
      built.route('/', createLeadMeetingRoutes(deps));
      built.route('/', createLeadDraftRoutes(deps, { drafter: UNUSED_DRAFTER }));
      return built;
    },
  };
}

export async function cookieFor(sub: string): Promise<string> {
  return `${SESSION_COOKIE}=${await createSessionToken(sub, SESSION_SECRET, NOW_SECONDS)}`;
}

export function detailPath(leadId: string, workspaceId = W1): string {
  return `/workspaces/${workspaceId}/leads/${leadId}`;
}

export async function getAs(
  fixture: Fixture,
  path: string,
  sub: string,
  classifier?: ReplyClassifier,
): Promise<Response> {
  return fixture.app(classifier).request(path, { headers: { cookie: await cookieFor(sub) } }, fixture.env);
}

export async function postFormAs(
  fixture: Fixture,
  path: string,
  sub: string,
  form: Record<string, string>,
  origin: string | null = ORIGIN,
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    cookie: await cookieFor(sub),
  };
  if (origin !== null) headers.origin = origin;
  return fixture
    .app()
    .request(path, { method: 'POST', headers, body: new URLSearchParams(form).toString() }, fixture.env);
}

export async function postJsonAs(
  fixture: Fixture,
  path: string,
  sub: string,
  body: unknown,
  options: { classifier?: ReplyClassifier; key?: string | null; origin?: string | null } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', cookie: await cookieFor(sub) };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.key !== null) headers['x-jev-key'] = options.key ?? 'test-jev-key';
  return fixture
    .app(options.classifier)
    .request(path, { method: 'POST', headers, body: JSON.stringify(body) }, fixture.env);
}

export function leadRow(fixture: Fixture, id: string): { state: string; next_due_on: string | null } {
  return fixture.db.prepare('SELECT state, next_due_on FROM leads WHERE id = ?').get(id) as {
    state: string;
    next_due_on: string | null;
  };
}

export function rowsOf(fixture: Fixture, table: string): Record<string, unknown>[] {
  return fixture.db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
}

/** Every stored value of every table as one string, to prove a text was never written anywhere. */
export function wholeDatabaseText(fixture: Fixture): string {
  const tables = fixture.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  return tables.map(({ name }) => JSON.stringify(rowsOf(fixture, name))).join('\n');
}

/** Stores a valid stored diagnosis with a Discovery primary issue, and the observations it cites. */
export function seedDiagnosis(fixture: Fixture, leadId: string): void {
  storeDiagnosis(fixture.db, leadId);
  const observed: [string, string][] = [
    ['D1', '"no"'],
    ['D2', '6'],
    ['C1', '38'],
  ];
  for (const [item, value] of observed) {
    fixture.db
      .prepare(
        'INSERT INTO observations (id, lead_id, item_id, value, evidence_url, observed_on) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(`${leadId}:${item}`, leadId, item, value, 'https://maps.google.com/?cid=1', '2026-12-08');
  }
}
