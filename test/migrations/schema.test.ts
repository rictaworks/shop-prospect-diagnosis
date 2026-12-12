import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Requirements 12 (ER), 6.1 (lead states), 11.4 (personal data).
// The D1 migration is plain SQLite SQL, so it is applied to an in-memory SQLite DB here.
const ROOT = resolve(__dirname, '../..');
// Migrations are applied in order, as D1 does.
const MIGRATION = [
  '0001_init.sql',
  '0002_meeting_next_on.sql',
  '0003_notifications.sql',
  '0004_invitations.sql',
  '0005_notifications_recipient_unique.sql',
  '0006_banned_phrases.sql',
  '0007_weekly_retroactive.sql',
  '0008_reply_manual_classification.sql',
  '0009_draft_ai_body.sql',

  '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql',
  '0012_revoked_sessions.sql',
]
  .map((name) => readFileSync(resolve(ROOT, 'migrations', name), 'utf8'))
  .join('\n');

const TABLES = [
  'users',
  'workspaces',
  'memberships',
  'service_offerings',
  'sender_profiles',
  'stores',
  'workspace_store_profiles',
  'leads',
  'observations',
  'diagnoses',
  'drafts',
  'contact_events',
  'reply_classifications',
  'meetings',
  'opt_outs',
  'weekly_reports',
  'metric_events',
  'notifications',
  'invitations',
  'workspace_banned_phrases',
  'lead_state_history',
  'revoked_sessions',
] as const;

const LEAD_STATES = [
  'Candidate',
  'OnHold',
  'Excluded',
  'HQRoute',
  'NotFit',
  'Ready',
  'Contacted',
  'FollowedUp1',
  'FollowedUp2',
  'Dormant',
  'Replied',
  'Engaged',
  'MeetingSet',
  'MeetingDone',
  'Won',
  'Lost',
  'Declined',
  'Stopped',
];

const AXES = ['discovery', 'selection', 'action', 'repeat'];
const CHANNELS = ['email', 'contact_form', 'instagram_dm', 'phone_visit'];
const ROLES = ['Owner', 'Rep'];
const OBSERVATION_ITEMS = [
  'E1',
  'E2',
  'E3',
  'M1',
  'M2',
  'M3',
  'D1',
  'D2',
  'D3',
  'D4',
  'C1',
  'C2',
  'C3',
  'A1',
  'A2',
  'A3',
  'R1',
];
const REPLY_INTENTS = ['interested', 'question', 'considering', 'decline', 'stop', 'auto_reply', 'other'];

let db: DatabaseSync;

function columnsOf(table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

function expectRejected(sql: string, params: (string | number | null)[] = []): void {
  expect(() => db.prepare(sql).run(...params)).toThrow();
}

// Seeds the parent rows needed by leads and returns the workspace and lead ids.
function seedLead(overrides: { state?: string; token?: string } = {}): { ws: string; lead: string } {
  db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run('sub-owner', 'Owner');
  db.prepare('INSERT INTO users (sub, display_name) VALUES (?, ?)').run('sub-rep', 'Rep');
  db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(
    'ws1',
    'WS',
    '2026-12-10T09:00:00+09:00',
  );
  db.prepare('INSERT INTO stores (normalized_url, trade_name, industry, municipality) VALUES (?, ?, ?, ?)').run(
    'https://shop.example.jp/',
    'Shop',
    'cafe',
    'Shibuya',
  );
  db.prepare(
    `INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    'lead1',
    'ws1',
    'https://shop.example.jp/',
    'sub-rep',
    overrides.state ?? 'Candidate',
    overrides.token ?? 'hash-1',
  );
  return { ws: 'ws1', lead: 'lead1' };
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(MIGRATION);
});

afterEach(() => {
  db.close();
});

describe('migrations/0001_init.sql: tables and columns (ER 12)', () => {
  it('creates every table in the ER diagram', () => {
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
      (r) => r.name,
    );
    for (const table of TABLES) expect(names).toContain(table);
  });

  it('defines the ER columns for the core tables', () => {
    expect(columnsOf('users')).toEqual(expect.arrayContaining(['sub', 'display_name']));
    expect(columnsOf('workspaces')).toEqual(expect.arrayContaining(['id', 'name', 'created_at']));
    expect(columnsOf('memberships')).toEqual(
      expect.arrayContaining(['workspace_id', 'user_sub', 'role', 'joined_at', 'left_at']),
    );
    expect(columnsOf('service_offerings')).toEqual(
      expect.arrayContaining(['id', 'workspace_id', 'axis', 'priority', 'description']),
    );
    expect(columnsOf('sender_profiles')).toEqual(
      expect.arrayContaining(['workspace_id', 'business_name', 'address_or_url', 'contact_url']),
    );
    expect(columnsOf('stores')).toEqual(
      expect.arrayContaining(['normalized_url', 'trade_name', 'industry', 'municipality']),
    );
    expect(columnsOf('leads')).toEqual(
      expect.arrayContaining([
        'id',
        'workspace_id',
        'store_url',
        'rep_sub',
        'state',
        'eligibility',
        'lock_until',
        'next_due_on',
        'dormant_count',
        'optout_token_hash',
      ]),
    );
  });

  it('defines the ER columns for the event and record tables', () => {
    expect(columnsOf('observations')).toEqual(
      expect.arrayContaining(['id', 'lead_id', 'item_id', 'value', 'evidence_url', 'observed_on']),
    );
    expect(columnsOf('diagnoses')).toEqual(
      expect.arrayContaining(['id', 'lead_id', 'axis_severities', 'primary_axis', 'fit', 'valid_until', 'created_at']),
    );
    expect(columnsOf('drafts')).toEqual(
      expect.arrayContaining(['id', 'lead_id', 'channel', 'body', 'claims', 'validation', 'edit_ratio', 'sent_at']),
    );
    expect(columnsOf('contact_events')).toEqual(
      expect.arrayContaining(['id', 'lead_id', 'kind', 'channel', 'occurred_on']),
    );
    expect(columnsOf('reply_classifications')).toEqual(
      expect.arrayContaining([
        'id',
        'lead_id',
        'intent',
        'confidence',
        'stop_probability',
        'model',
        'human_confirmed',
        'classified_at',
      ]),
    );
    expect(columnsOf('meetings')).toEqual(
      expect.arrayContaining(['id', 'lead_id', 'scheduled_on', 'outcome', 'lost_reason', 'next_on']),
    );
    expect(columnsOf('opt_outs')).toEqual(
      expect.arrayContaining(['workspace_id', 'store_url', 'source', 'created_at']),
    );
    expect(columnsOf('weekly_reports')).toEqual(
      expect.arrayContaining(['id', 'workspace_id', 'rep_sub', 'week_start', 'aggregates', 'narrative', 'status']),
    );
    expect(columnsOf('metric_events')).toEqual(
      expect.arrayContaining(['id', 'lead_id', 'name', 'payload', 'occurred_at']),
    );
    expect(columnsOf('notifications')).toEqual([
      'id',
      'workspace_id',
      'user_sub',
      'kind',
      'lead_id',
      'due_on',
      'created_at',
      'read_at',
    ]);
  });
});

describe('migrations/0003_notifications.sql', () => {
  const insert =
    'INSERT INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)';

  it('accepts the four kinds and rejects any other kind, a bad date or an unknown lead', () => {
    const { ws, lead } = seedLead();
    const kinds = ['follow_up_due', 'diagnosis_expired', 'opt_out_received', 'meeting_cancel_required'];
    kinds.forEach((kind, i) => {
      db.prepare(insert).run(`n${i}`, ws, 'sub-rep', kind, lead, '2026-12-10', '2026-12-10T09:00:00+09:00');
    });
    expectRejected(insert, ['nx', ws, 'sub-rep', 'other', lead, '2026-12-11', '2026-12-10T09:00:00+09:00']);
    expectRejected(insert, ['ny', ws, 'sub-rep', 'follow_up_due', lead, '2026/12/11', '2026-12-10T09:00:00+09:00']);
    expectRejected(insert, ['nz', ws, 'sub-rep', 'follow_up_due', 'nolead', '2026-12-11', '2026-12-10T09:00:00+09:00']);
  });

  it('is unique per lead, kind, due date and recipient so the daily job is idempotent and each recipient gets a row (6.3)', () => {
    const { ws, lead } = seedLead();
    db.prepare(insert).run('n1', ws, 'sub-rep', 'follow_up_due', lead, '2026-12-10', '2026-12-10T09:00:00+09:00');
    expectRejected(insert, ['n2', ws, 'sub-rep', 'follow_up_due', lead, '2026-12-10', '2026-12-10T09:00:00+09:00']);
    db.prepare(insert).run('n3', ws, 'sub-rep', 'follow_up_due', lead, '2026-12-17', '2026-12-17T09:00:00+09:00');
    db.prepare(insert).run('n4', ws, 'sub-owner', 'follow_up_due', lead, '2026-12-10', '2026-12-10T09:00:00+09:00');
  });
});

describe('migrations/0005_notifications_recipient_unique.sql', () => {
  it('keeps existing rows (including read_at) when rebuilding the table, and keeps the index', () => {
    const old = new DatabaseSync(':memory:');
    old.exec('PRAGMA foreign_keys = ON');
    const read = (name: string) => readFileSync(resolve(__dirname, '../../migrations', name), 'utf8');
    old.exec(['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql'].map(read).join('\n'));
    old.exec(`INSERT INTO users (sub, display_name) VALUES ('u1', 'U');
      INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'W', '2026-12-10T09:00:00+09:00');
      INSERT INTO stores (normalized_url) VALUES ('shop.example.jp');
      INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES ('l1', 'w1', 'shop.example.jp', 'u1', 'Engaged', 'h');
      INSERT INTO notifications (id, workspace_id, user_sub, kind, lead_id, due_on, created_at, read_at)
        VALUES ('n1', 'w1', 'u1', 'follow_up_due', 'l1', '2026-12-10', '2026-12-10T09:00:00+09:00', '2026-12-10T10:00:00+09:00');`);
    old.exec(read('0005_notifications_recipient_unique.sql'));
    expect(old.prepare('SELECT id, read_at FROM notifications').all()).toEqual([
      { id: 'n1', read_at: '2026-12-10T10:00:00+09:00' },
    ]);
    const index = old.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'notifications_unread'").all();
    expect(index).toHaveLength(1);
    old.close();
  });
});

// Issue #53: store details move from the shared stores row to a per-workspace profile.
describe('migrations/0010_workspace_store_profiles.sql (issue #53, requirements 2)', () => {
  it('creates the profile table keyed by workspace and store URL', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(MIGRATION);
    const columns = db.prepare('PRAGMA table_info(workspace_store_profiles)').all() as { name: string; pk: number }[];
    expect(columns.filter((c) => c.pk > 0).map((c) => c.name)).toEqual(['workspace_id', 'store_url']);
    expect(columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(['workspace_id', 'store_url', 'trade_name', 'industry', 'municipality']),
    );
    db.close();
  });

  it('copies the existing details of each lead store into that lead workspace, then clears the shared columns', () => {
    const old = new DatabaseSync(':memory:');
    const read = (name: string) => readFileSync(resolve(__dirname, '../../migrations', name), 'utf8');
    const before = [
      '0001_init.sql',
      '0002_meeting_next_on.sql',
      '0003_notifications.sql',
      '0004_invitations.sql',
      '0005_notifications_recipient_unique.sql',
      '0006_banned_phrases.sql',
      '0007_weekly_retroactive.sql',
      '0008_reply_manual_classification.sql',
      '0009_draft_ai_body.sql',
    ];
    old.exec(before.map(read).join('\n'));
    old.exec(`INSERT INTO users (sub, display_name) VALUES ('u1', 'U');
      INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'W1', '2026-12-10T09:00:00+09:00'), ('w2', 'W2', '2026-12-10T09:00:00+09:00');
      INSERT INTO stores (normalized_url, trade_name, industry, municipality) VALUES ('shop.example.jp', 'Shop', 'restaurant', 'Shibuya');
      INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES ('l1', 'w1', 'shop.example.jp', 'u1', 'Candidate', 'h1');
      INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES ('l2', 'w2', 'shop.example.jp', 'u1', 'Candidate', 'h2');`);
    old.exec(read('0010_workspace_store_profiles.sql'));
    expect(
      old.prepare('SELECT workspace_id, store_url, trade_name, industry, municipality FROM workspace_store_profiles ORDER BY workspace_id').all(),
    ).toEqual([
      { workspace_id: 'w1', store_url: 'shop.example.jp', trade_name: 'Shop', industry: 'restaurant', municipality: 'Shibuya' },
      { workspace_id: 'w2', store_url: 'shop.example.jp', trade_name: 'Shop', industry: 'restaurant', municipality: 'Shibuya' },
    ]);
    expect(old.prepare('SELECT trade_name, industry, municipality FROM stores').all()).toEqual([
      { trade_name: null, industry: null, municipality: null },
    ]);
    old.close();
  });

  it('rejects an industry outside the closed set', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(MIGRATION);
    db.exec(
      "INSERT INTO workspaces (id, name, created_at) VALUES ('ws-1', 'W', '2026-12-10T09:00:00+09:00'); INSERT INTO stores (normalized_url) VALUES ('shop.example.jp');",
    );
    expect(() =>
      db
        .prepare("INSERT INTO workspace_store_profiles (workspace_id, store_url, trade_name, industry, municipality) VALUES ('ws-1', 'shop.example.jp', 'S', 'gym', 'X')")
        .run(),
    ).toThrow();
    db.close();
  });
});

describe('migrations/0007_weekly_retroactive.sql (requirements 9)', () => {
  it('keeps existing rows and gives them the epoch recorded_at, with no confirmation time', () => {
    const old = new DatabaseSync(':memory:');
    const read = (name: string) => readFileSync(resolve(__dirname, '../../migrations', name), 'utf8');
    old.exec(['0001_init.sql', '0002_meeting_next_on.sql', '0003_notifications.sql', '0005_notifications_recipient_unique.sql'].map(read).join('\n'));
    old.exec(`INSERT INTO users (sub, display_name) VALUES ('u1', 'U');
      INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'W', '2026-12-10T09:00:00+09:00');
      INSERT INTO stores (normalized_url) VALUES ('shop.example.jp');
      INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES ('l1', 'w1', 'shop.example.jp', 'u1', 'Engaged', 'h');
      INSERT INTO contact_events (id, lead_id, kind, channel, occurred_on) VALUES ('c1', 'l1', 'sent_initial', 'email', '2026-12-08');
      INSERT INTO weekly_reports (id, workspace_id, rep_sub, week_start, aggregates, status) VALUES ('r1', 'w1', 'u1', '2026-12-07', '{}', 'draft');`);
    old.exec(read('0007_weekly_retroactive.sql'));
    expect(old.prepare('SELECT recorded_at FROM contact_events').all()).toEqual([{ recorded_at: '1970-01-01T00:00:00.000Z' }]);
    expect(old.prepare('SELECT recorded_at, eligibility_at FROM leads').all()).toEqual([
      { recorded_at: '1970-01-01T00:00:00.000Z', eligibility_at: null },
    ]);
    expect(old.prepare('SELECT confirmed_at, retroactive_recorded FROM weekly_reports').all()).toEqual([
      { confirmed_at: null, retroactive_recorded: 0 },
    ]);
    old.close();
  });
});

describe('migrations/0001_init.sql: enumerations as CHECK constraints', () => {
  it('accepts all 18 lead states of 6.1 and rejects any other value', () => {
    const { ws } = seedLead();
    LEAD_STATES.forEach((state, i) => {
      db.prepare(
        'INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(`s${i}`, ws, 'https://shop.example.jp/', 'sub-rep', state, `h${i}`);
    });
    expect(LEAD_STATES).toHaveLength(18);
    expectRejected(
      'INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, ?, ?, ?)',
      ['bad', ws, 'https://shop.example.jp/', 'sub-rep', 'Archived', 'hx'],
    );
  });

  it('restricts memberships.role to Owner and Rep', () => {
    seedLead();
    const insert = 'INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)';
    db.prepare(insert).run('m-owner', 'ws1', 'sub-owner', 'Owner', '2026-12-10T09:00:00+09:00');
    db.prepare(insert).run('m-rep', 'ws1', 'sub-rep', 'Rep', '2026-12-10T09:00:00+09:00');
    expect(ROLES).toEqual(['Owner', 'Rep']);
    expectRejected(insert, ['m-bad', 'ws1', 'sub-owner', 'Admin', '2026-12-10T09:00:00+09:00']);
  });

  it('restricts axes to the four 4.3 axes (discovery, selection, action, repeat)', () => {
    seedLead();
    const insert =
      'INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES (?, ?, ?, ?, ?)';
    for (const [i, axis] of AXES.entries()) db.prepare(insert).run(`so${i}`, 'ws1', axis, i, 'desc');
    expectRejected(insert, ['so-bad', 'ws1', 'price', 9, 'desc']);
  });

  it('restricts draft and opt-out channels to the four 4.6 channels', () => {
    const { lead } = seedLead();
    const insert = 'INSERT INTO drafts (id, lead_id, channel, body) VALUES (?, ?, ?, ?)';
    for (const channel of CHANNELS) db.prepare(insert).run(`d-${channel}`, lead, channel, 'text');
    expectRejected(insert, ['d-bad', lead, 'sms', 'text']);
  });

  it('restricts observation item IDs to the 4.1 items', () => {
    const { lead } = seedLead();
    const insert = 'INSERT INTO observations (id, lead_id, item_id, value, observed_on) VALUES (?, ?, ?, ?, ?)';
    for (const [i, item] of OBSERVATION_ITEMS.entries()) {
      db.prepare(insert).run(`o${i}`, lead, item, 'yes', '2026-12-10');
    }
    expectRejected(insert, ['o-bad', lead, 'Z9', 'yes', '2026-12-10']);
  });

  it('restricts reply intents to the 7 intents of section 7', () => {
    const { lead } = seedLead();
    const insert = `INSERT INTO reply_classifications
      (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    for (const [i, intent] of REPLY_INTENTS.entries()) {
      db.prepare(insert).run(`r${i}`, lead, intent, 0.9, 0.1, 'jev-1.13.0', 0, '2026-12-10T10:00:00+09:00');
    }
    expectRejected(insert, ['r-bad', lead, 'angry', 0.9, 0.1, 'jev-1.13.0', 0, '2026-12-10T10:00:00+09:00']);
  });

  it('accepts a manual classification (no scores, confirmed) and rejects inconsistent manual rows', () => {
    const { lead } = seedLead();
    const insert = `INSERT INTO reply_classifications
      (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    db.prepare(insert).run('rm', lead, 'question', null, null, 'manual', 1, '2026-12-10T10:00:00+09:00');
    expectRejected(insert, ['rm2', lead, 'question', 0.5, 0.1, 'manual', 1, '2026-12-10T10:00:00+09:00']);
    expectRejected(insert, ['rm3', lead, 'question', null, null, 'manual', 0, '2026-12-10T10:00:00+09:00']);
    expectRejected(insert, ['rm4', lead, 'question', null, null, 'jev-1.13.0', 0, '2026-12-10T10:00:00+09:00']);
  });

  it('restricts weekly report status and meeting outcome / lost reason to their lists', () => {
    seedLead();
    const report =
      'INSERT INTO weekly_reports (id, workspace_id, rep_sub, week_start, aggregates, status) VALUES (?, ?, ?, ?, ?, ?)';
    db.prepare(report).run('wr1', 'ws1', 'sub-rep', '2026-12-07', '{}', 'draft');
    db.prepare(report).run('wr2', 'ws1', 'sub-rep', '2026-12-14', '{}', 'confirmed');
    expectRejected(report, ['wr3', 'ws1', 'sub-rep', '2026-12-21', '{}', 'published']);

    const meeting = 'INSERT INTO meetings (id, lead_id, scheduled_on, outcome, lost_reason) VALUES (?, ?, ?, ?, ?)';
    db.prepare('INSERT INTO meetings (id, lead_id, scheduled_on) VALUES (?, ?, ?)').run('mt0', 'lead1', '2026-12-15');
    db.prepare(meeting).run('mt1', 'lead1', '2026-12-15', 'lost', 'budget');
    expectRejected(meeting, ['mt2', 'lead1', '2026-12-15', 'maybe', null]);
    expectRejected(meeting, ['mt3', 'lead1', '2026-12-15', 'lost', 'because']);
  });

  it('keeps meetings.next_on nullable and restricted to YYYY-MM-DD (migration 0002)', () => {
    seedLead();
    const insert = 'INSERT INTO meetings (id, lead_id, outcome, next_on) VALUES (?, ?, ?, ?)';
    db.prepare(insert).run('mn1', 'lead1', 'continued', '2027-01-15');
    db.prepare(insert).run('mn2', 'lead1', null, null);
    expectRejected(insert, ['mn3', 'lead1', 'continued', '2027/01/15']);
    expectRejected(insert, ['mn4', 'lead1', 'continued', 'next week']);
  });

  it('restricts diagnosis fit and primary axis to their allowed values', () => {
    const { lead } = seedLead();
    const insert = `INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`;
    db.prepare(insert).run('dg1', lead, '{}', 'discovery', 'fit', '2027-01-09', '2026-12-10T10:00:00+09:00');
    expectRejected(insert, ['dg2', lead, '{}', 'discovery', 'maybe', '2027-01-09', '2026-12-10T10:00:00+09:00']);
    expectRejected(insert, ['dg3', lead, '{}', 'price', 'fit', '2027-01-09', '2026-12-10T10:00:00+09:00']);
  });
});

describe('migrations/0001_init.sql: keys and uniqueness (issue #2 acceptance)', () => {
  it('keeps one observation per lead and item (lead_id + item_id)', () => {
    const { lead } = seedLead();
    const insert = 'INSERT INTO observations (id, lead_id, item_id, value, observed_on) VALUES (?, ?, ?, ?, ?)';
    db.prepare(insert).run('o1', lead, 'D2', '12', '2026-12-10');
    expectRejected(insert, ['o2', lead, 'D2', '13', '2026-12-10']);
    db.prepare(insert).run('o3', lead, 'D3', 'yes', '2026-12-10');
  });

  it('rejects a duplicate stop ledger entry (workspace_id + store_url)', () => {
    seedLead();
    const insert = 'INSERT INTO opt_outs (workspace_id, store_url, source, created_at) VALUES (?, ?, ?, ?)';
    db.prepare(insert).run('ws1', 'https://shop.example.jp/', 'opt_out_page', '2026-12-10T10:00:00+09:00');
    expectRejected(insert, ['ws1', 'https://shop.example.jp/', 'reply', '2026-12-11T10:00:00+09:00']);
  });

  it('requires a unique opt-out token hash per lead', () => {
    const { ws } = seedLead({ token: 'same-hash' });
    expectRejected(
      'INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, ?, ?, ?)',
      ['lead2', ws, 'https://shop.example.jp/', 'sub-rep', 'Candidate', 'same-hash'],
    );
  });

  it('rejects a lead that points at a missing workspace, store or rep (FK)', () => {
    seedLead();
    const insert =
      'INSERT INTO leads (id, workspace_id, store_url, rep_sub, state, optout_token_hash) VALUES (?, ?, ?, ?, ?, ?)';
    expectRejected(insert, ['x1', 'no-ws', 'https://shop.example.jp/', 'sub-rep', 'Candidate', 'h-a']);
    expectRejected(insert, ['x2', 'ws1', 'https://none.example.jp/', 'sub-rep', 'Candidate', 'h-b']);
    expectRejected(insert, ['x3', 'ws1', 'https://shop.example.jp/', 'no-sub', 'Candidate', 'h-c']);
  });

  it('rejects a child row whose lead does not exist (FK)', () => {
    seedLead();
    expectRejected('INSERT INTO contact_events (id, lead_id, kind, occurred_on) VALUES (?, ?, ?, ?)', [
      'ce1',
      'missing-lead',
      'sent_initial',
      '2026-12-10',
    ]);
  });

  it('defines the primary keys of the ER diagram', () => {
    const pk = (table: string): string[] =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[])
        .filter((c) => c.pk > 0)
        .map((c) => c.name);
    expect(pk('users')).toEqual(['sub']);
    expect(pk('stores')).toEqual(['normalized_url']);
    expect(pk('leads')).toEqual(['id']);
    expect(pk('sender_profiles')).toEqual(['workspace_id']);
    expect(pk('opt_outs').sort()).toEqual(['store_url', 'workspace_id']);
    expect(pk('revoked_sessions')).toEqual(['sid']);
  });
});

describe('migrations/0001_init.sql: personal data (requirements 11.4)', () => {
  it('has no column for email address, phone number, free text or reply body', () => {
    const forbidden = /email|mail|phone|tel|reply_body|reply_text|message_body|memo|free_text|comment/i;
    for (const table of TABLES) {
      const offending = columnsOf(table).filter((c) => forbidden.test(c));
      expect(offending, `${table}`).toEqual([]);
    }
  });

  it('keeps reply_classifications to classification results only (no body column)', () => {
    const allowed = [
      'id',
      'lead_id',
      'intent',
      'confidence',
      'stop_probability',
      'model',
      'human_confirmed',
      'classified_at',
    ];
    expect(columnsOf('reply_classifications').sort()).toEqual([...allowed].sort());
  });

  it('keeps users to the Google sub and display name only', () => {
    expect(columnsOf('users').sort()).toEqual(['display_name', 'sub']);
  });
});

describe('SPEC/er.md (implemented schema)', () => {
  const spec = readFileSync(resolve(ROOT, 'SPEC/er.md'), 'utf8');
  // \r?\n: a Windows checkout (core.autocrlf) stores SPEC/er.md with CRLF line endings.
  const diagram = spec.match(/```mermaid\r?\n(erDiagram[\s\S]*?)```/)?.[1] ?? '';

  it('contains a Mermaid erDiagram', () => {
    expect(diagram.length).toBeGreaterThan(0);
  });

  it('documents exactly the tables created by the migration', () => {
    const documented = [...diagram.matchAll(/^ {4}(\w+) \{$/gm)].map((m) => m[1]).sort();
    expect(documented).toEqual([...TABLES].sort());
  });

  it('documents every column the migration creates', () => {
    for (const table of TABLES) {
      const block = diagram.match(new RegExp(`^ {4}${table} \\{\\r?\\n([\\s\\S]*?)^ {4}\\}`, 'm'))?.[1] ?? '';
      const documented = [...block.matchAll(/^ {8}\w+ (\w+)/gm)].map((m) => m[1]);
      expect(documented.sort(), table).toEqual(columnsOf(table).sort());
    }
  });
});
