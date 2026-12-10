import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { D1LeadRepository, D1StoreRepository, type LeadStatusPatch } from '../../../../src/app/adapters/d1/leads';
import { recordMetricEvent } from '../../../../src/app/adapters/d1/metrics';
import { D1WeeklyAggregateSource } from '../../../../src/app/adapters/d1/weekly-source';
import { D1WorkspaceRepository } from '../../../../src/app/adapters/d1/workspaces';
import { d1Over } from '../../auth/harness';

// Requirements 9: the production weekly aggregate source over D1, and the writers that stamp recorded_at.
const MIGRATION = [
  '0001_init.sql',
  '0002_meeting_next_on.sql',
  '0003_notifications.sql',
  '0005_notifications_recipient_unique.sql',
  '0007_weekly_retroactive.sql',
  '0008_reply_manual_classification.sql',
  '0009_draft_ai_body.sql',

  '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql',
]
  .map((name) => readFileSync(resolve(__dirname, '../../../../migrations', name), 'utf8'))
  .join('\n');

const WEEK = '2026-12-07';
const NEXT = '2026-12-14';
let db: DatabaseSync;
let clock: { now: Date };
let leads: D1LeadRepository;
let source: D1WeeklyAggregateSource;

function at(iso: string): void {
  clock.now = new Date(iso);
}

async function addLead(id: string, rep = 'rep-1', url = `https://${id}.example.jp/`, workspace = 'ws-1') {
  await new D1StoreRepository(d1Over(db)).upsertStore(workspace, {
    normalizedUrl: url,
    tradeName: id,
    industry: 'hair_salon',
    municipality: 'City',
  });
  await leads.createLead({
    id,
    workspaceId: workspace,
    storeUrl: url,
    repId: rep,
    state: 'Contacted',
    optOutTokenHash: `hash-${id}`,
  });
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  db.exec(MIGRATION);
  clock = { now: new Date('2026-12-08T10:00:00+09:00') };
  const handle = d1Over(db);
  leads = new D1LeadRepository(handle, () => clock.now);
  source = new D1WeeklyAggregateSource(handle);
  const workspaces = new D1WorkspaceRepository(handle);
  await workspaces.upsertUser({ sub: 'rep-1', displayName: 'R1' });
  await workspaces.upsertUser({ sub: 'rep-2', displayName: 'R2' });
  await workspaces.createWorkspace({ id: 'ws-1', name: 'One', createdAt: '2026-12-01T09:00:00+09:00' });
  await workspaces.createWorkspace({ id: 'ws-2', name: 'Two', createdAt: '2026-12-01T09:00:00+09:00' });
});

afterEach(() => {
  db.close();
});

describe('writers stamp recorded_at with the injected clock (UTC)', () => {
  it('stamps leads, contact events and meetings', async () => {
    await addLead('l1');
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c1',
      kind: 'sent_initial',
      channel: 'email',
      occurredOn: '2026-12-01',
    });
    await leads.createMeeting('ws-1', 'l1', { id: 'm1', scheduledOn: '2026-12-20' });
    await leads.setMeetingOutcome('ws-1', 'm1', { result: 'won' });
    const stamp = '2026-12-08T01:00:00.000Z';
    expect(db.prepare('SELECT recorded_at FROM leads').get()).toEqual({ recorded_at: stamp });
    expect(db.prepare('SELECT recorded_at FROM contact_events').get()).toEqual({ recorded_at: stamp });
    expect(db.prepare('SELECT recorded_at, outcome_recorded_at FROM meetings').get()).toEqual({
      recorded_at: stamp,
      outcome_recorded_at: stamp,
    });
  });

  it('stamps eligibility_at only when a status patch carries an eligibility result', async () => {
    await addLead('l1');
    await leads.updateLeadStatus('ws-1', 'l1', {
      state: 'HQRoute',
      eligibility: 'hq_route',
      lockUntil: null,
      nextDueOn: null,
      dormantCount: 0,
    });
    expect(db.prepare('SELECT eligibility_at FROM leads').get()).toEqual({
      eligibility_at: '2026-12-08T01:00:00.000Z',
    });
  });
});

describe('confirmWeeklyReport (atomic)', () => {
  const record = (id: string, narrative: string | null) => ({
    id,
    repSub: 'rep-1',
    weekStart: WEEK,
    aggregates: { marker: id } as never,
    narrative,
    status: 'confirmed' as const,
    retroactiveRecorded: 2,
  });

  it('writes once and refuses the second confirmation, keeping the first values', async () => {
    expect(await leads.confirmWeeklyReport('ws-1', record('r1', 'first'))).toBe(true);
    expect(await leads.confirmWeeklyReport('ws-1', record('r2', 'second'))).toBe(false);
    const stored = await leads.getWeeklyReport('ws-1', 'rep-1', WEEK);
    expect(stored?.id).toBe('r1');
    expect(stored?.narrative).toBe('first');
    expect(stored?.retroactiveRecorded).toBe(2);
    expect(stored?.confirmedAt).toBe('2026-12-08T01:00:00.000Z');
  });
});

describe('D1WeeklyAggregateSource', () => {
  it('returns all zeros for a week with no activity', async () => {
    const result = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(result.retroactiveRecorded).toBe(0);
    expect(result.aggregates.newLeads).toBe(0);
    expect(result.aggregates.sentByChannel).toEqual({ email: 0, contact_form: 0, instagram_dm: 0, phone_visit: 0 });
  });

  it('counts registrations, sends, follow-ups and states of this rep and workspace only', async () => {
    await addLead('l1');
    await addLead('l2', 'rep-2');
    await addLead('l3', 'rep-1', 'https://l3.example.jp/', 'ws-2');
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c1',
      kind: 'sent_initial',
      channel: 'email',
      occurredOn: '2026-12-08',
    });
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c2',
      kind: 'sent_follow_up',
      channel: 'email',
      occurredOn: '2026-12-09',
    });
    await leads.appendContactEvent('ws-1', 'l2', {
      id: 'c3',
      kind: 'sent_initial',
      channel: 'email',
      occurredOn: '2026-12-08',
    });
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.newLeads).toBe(1);
    expect(aggregates.sentByChannel.email).toBe(1);
    expect(aggregates.followUps).toBe(1);
    expect(aggregates.leadsByState.Contacted).toBe(1);
  });

  it('counts phone visits in the by-channel count and rejects a send without a channel', async () => {
    await addLead('l1');
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c1',
      kind: 'sent_initial',
      channel: 'phone_visit',
      occurredOn: '2026-12-08',
    });
    const counted = (await source.aggregate('ws-1', 'rep-1', WEEK)).aggregates.sentByChannel;
    expect(counted.phone_visit).toBe(1);
    expect(counted.email).toBe(0);
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c2',
      kind: 'sent_initial',
      channel: null,
      occurredOn: '2026-12-08',
    });
    await expect(source.aggregate('ws-1', 'rep-1', WEEK)).rejects.toThrow('contact_event_without_channel');
  });

  it('counts a past-dated send recorded after the week was confirmed as a retroactive record in the recording week', async () => {
    await addLead('l1');
    // Week 2026-12-07 confirmed on Sunday 12-13.
    at('2026-12-13T18:00:00+09:00');
    await leads.confirmWeeklyReport('ws-1', {
      id: 'r1',
      repSub: 'rep-1',
      weekStart: WEEK,
      aggregates: {} as never,
      narrative: null,
      status: 'confirmed',
      retroactiveRecorded: 0,
    });
    // On Tuesday 12-15 the rep enters a send that happened on 12-10.
    at('2026-12-15T10:00:00+09:00');
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c1',
      kind: 'sent_initial',
      channel: 'email',
      occurredOn: '2026-12-10',
    });
    const confirmedWeek = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(confirmedWeek.aggregates.sentByChannel.email).toBe(0);
    const nextWeek = await source.aggregate('ws-1', 'rep-1', NEXT);
    expect(nextWeek.aggregates.sentByChannel.email).toBe(1);
    expect(nextWeek.retroactiveRecorded).toBe(1);
  });

  it('counts a past-dated send recorded before the confirmation in its own week', async () => {
    await addLead('l1');
    at('2026-12-12T10:00:00+09:00');
    await leads.appendContactEvent('ws-1', 'l1', {
      id: 'c1',
      kind: 'sent_initial',
      channel: 'email',
      occurredOn: '2026-12-08',
    });
    at('2026-12-13T18:00:00+09:00');
    await leads.confirmWeeklyReport('ws-1', {
      id: 'r1',
      repSub: 'rep-1',
      weekStart: WEEK,
      aggregates: {} as never,
      narrative: null,
      status: 'confirmed',
      retroactiveRecorded: 0,
    });
    const week = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(week.aggregates.sentByChannel.email).toBe(1);
    expect(week.retroactiveRecorded).toBe(0);
  });

  it('counts confirmed reply intents, declines, meetings and lost reasons', async () => {
    await addLead('l1');
    await leads.saveReplyClassification('ws-1', 'l1', 'rc1', {
      intent: 'decline',
      confidence: 0.9,
      stopProbability: 0.1,
      model: 'jev',
      humanConfirmed: true,
      classifiedAt: '2026-12-09T10:00:00+09:00',
    } as never);
    await leads.saveReplyClassification('ws-1', 'l1', 'rc2', {
      intent: 'interested',
      confidence: 0.5,
      stopProbability: 0.1,
      model: 'jev',
      humanConfirmed: false,
      classifiedAt: '2026-12-09T10:00:00+09:00',
    } as never);
    await leads.createMeeting('ws-1', 'l1', { id: 'm1', scheduledOn: '2026-12-20' });
    await leads.setMeetingOutcome('ws-1', 'm1', { result: 'lost', reason: 'budget' });
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.repliesByIntent.decline).toBe(1);
    expect(aggregates.repliesByIntent.interested).toBe(0);
    expect(aggregates.declines).toBe(1);
    expect(aggregates.meetingsSet).toBe(1);
    expect(aggregates.meetingsHeld).toBe(1);
    expect(aggregates.outcomes.lost).toBe(1);
    expect(aggregates.lostByReason.budget).toBe(1);
  });

  it('counts a high-confidence engaged intent that the system applied itself, but not one still waiting for the rep', async () => {
    await addLead('l1');
    await addLead('l2');
    const row = { model: 'jev', humanConfirmed: false, classifiedAt: '2026-12-09T10:00:00+09:00' };
    await leads.saveReplyClassification('ws-1', 'l1', 'rc1', {
      ...row,
      intent: 'interested',
      confidence: 0.9,
      stopProbability: 0.05,
    } as never);
    await leads.saveReplyClassification('ws-1', 'l2', 'rc2', {
      ...row,
      intent: 'question',
      confidence: 0.9,
      stopProbability: 0.4,
    } as never);
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.repliesByIntent.interested).toBe(1);
    expect(aggregates.repliesByIntent.question).toBe(0);
  });

  it('counts exclusions by reason, not-fit by reason, head office routes and stop requests', async () => {
    await addLead('l1');
    await leads.updateLeadStatus('ws-1', 'l1', {
      state: 'HQRoute',
      eligibility: 'hq_route',
      lockUntil: null,
      nextDueOn: null,
      dormantCount: 0,
    });
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e1', 'l1', 'excluded', '{\"reason\":\"duplicate\"}', '2026-12-08T09:00:00+09:00')",
    ).run();
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e2', 'l1', 'not_fit', '{\"reason\":\"no_candidate\"}', '2026-12-08T09:00:00+09:00')",
    ).run();
    await leads.recordOptOut({
      workspaceId: 'ws-1',
      storeUrl: 'https://l1.example.jp/',
      source: 'opt_out_page',
      createdAt: '2026-12-09T09:00:00+09:00',
    });
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e5', 'l1', 'opt_out_stopped', '{\"source\":\"opt_out_page\"}', '2026-12-09T09:00:00+09:00')",
    ).run();
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.hqRoute).toBe(1);
    expect(aggregates.excludedByReason.duplicate).toBe(1);
    expect(aggregates.notFitByReason.no_candidate).toBe(1);
    expect(aggregates.stopRequests).toBe(1);
  });

  it('counts a confirmed decline as a decline only, never as a stop request', async () => {
    await addLead('l1');
    await leads.saveReplyClassification('ws-1', 'l1', 'rc1', {
      intent: 'decline',
      confidence: 0.9,
      stopProbability: 0.1,
      model: 'jev',
      humanConfirmed: true,
      classifiedAt: '2026-12-09T10:00:00+09:00',
    } as never);
    // A decline is written to the stop ledger (6.3) but never measured as a stop: no opt_out_stopped event.
    await leads.recordOptOut({
      workspaceId: 'ws-1',
      storeUrl: 'https://l1.example.jp/',
      source: 'reply_classification',
      createdAt: '2026-12-09T10:00:00+09:00',
    });
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.declines).toBe(1);
    expect(aggregates.stopRequests).toBe(0);
  });

  it('counts a reply-classification stop that reached Stopped, once, and not a bare ledger row', async () => {
    await addLead('l1');
    await addLead('l2', 'rep-1', 'https://l2.example.jp/');
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e6', 'l1', 'opt_out_stopped', '{\"source\":\"reply_classification\"}', '2026-12-09T11:00:00+09:00')",
    ).run();
    await leads.recordOptOut({
      workspaceId: 'ws-1',
      storeUrl: 'https://l2.example.jp/',
      source: 'reply_classification',
      createdAt: '2026-12-09T11:00:00+09:00',
    });
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.stopRequests).toBe(1);
  });

  it('counts a minor-issue not-fit event that carries its axis and rejects one without an axis', async () => {
    await addLead('l1');
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e3', 'l1', 'not_fit', '{\"reason\":\"minor_issue\",\"primaryAxis\":\"return\"}', '2026-12-08T09:00:00+09:00')",
    ).run();
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.notFitByReason.minor_issue).toBe(1);
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e4', 'l1', 'not_fit', '{\"reason\":\"minor_issue\"}', '2026-12-08T10:00:00+09:00')",
    ).run();
    await expect(source.aggregate('ws-1', 'rep-1', WEEK)).rejects.toThrow('metric_event:invalid_axis');
  });

  it('counts the primary axis of the latest diagnosis per lead', async () => {
    await addLead('l1');
    db.prepare(
      "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES ('d9', 'l1', '{}', 'repeat', 'fit', '2026-12-31', '2026-12-09T09:00:00+09:00')",
    ).run();
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.primaryAxisCounts.return).toBe(1);
  });
  // Issue 24 (DEBUG 1): state and primary axis are those held at the end of the report week.
  it('leaves out leads registered after the report week from the state and axis tables', async () => {
    await addLead('l1');
    db.prepare(
      "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES ('d1', 'l1', '{}', 'discovery', 'fit', '2026-12-31', '2026-12-08T09:00:00+09:00')",
    ).run();
    const before = await source.aggregate('ws-1', 'rep-1', '2020-02-03');
    expect(Object.values(before.aggregates.leadsByState).every((n) => n === 0)).toBe(true);
    expect(Object.values(before.aggregates.primaryAxisCounts).every((n) => n === 0)).toBe(true);
    const during = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(during.aggregates.leadsByState.Contacted).toBe(1);
    expect(during.aggregates.primaryAxisCounts.discovery).toBe(1);
  });

  it('counts a lead registered on the last day of the week and leaves out one registered at the next Monday 00:00', async () => {
    await addLead('l1');
    db.prepare("UPDATE leads SET recorded_at = '2026-12-13T14:59:59.999Z' WHERE id = 'l1'").run();
    await addLead('l2');
    db.prepare("UPDATE leads SET recorded_at = '2026-12-13T15:00:00.000Z' WHERE id = 'l2'").run();
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.leadsByState.Contacted).toBe(1);
  });

  it('ignores a diagnosis made after the end of the report week when picking the primary axis', async () => {
    await addLead('l1');
    db.prepare(
      "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES ('d1', 'l1', '{}', 'discovery', 'fit', '2027-12-31', '2026-12-08T09:00:00+09:00')",
    ).run();
    db.prepare(
      "INSERT INTO diagnoses (id, lead_id, axis_severities, primary_axis, fit, valid_until, created_at) VALUES ('d2', 'l1', '{}', 'repeat', 'fit', '2027-12-31', '2026-12-14T00:00:00+09:00')",
    ).run();
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.primaryAxisCounts.discovery).toBe(1);
    expect(aggregates.primaryAxisCounts.return).toBe(0);
  });
});

// Issue #71: states are counted as they were at Sunday 24:00 JST (requirements 9), and Eligible/Fit come from the
// judgement events of the week.
describe('D1WeeklyAggregateSource: state at the end of the week and Eligible / Fit (issue #71)', () => {
  const patch = (state: LeadStatusPatch['state']): LeadStatusPatch => ({
    state,
    lockUntil: null,
    nextDueOn: null,
    dormantCount: 0,
  });

  it('counts the state a lead had at Sunday 24:00 JST, not the state it has now', async () => {
    await addLead('l1');
    at('2026-12-09T10:00:00+09:00');
    await leads.updateLeadStatus('ws-1', 'l1', patch('Replied'));
    at('2026-12-14T09:00:00+09:00');
    await leads.updateLeadStatus('ws-1', 'l1', patch('Won'));
    const reported = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(reported.aggregates.leadsByState.Replied).toBe(1);
    expect(reported.aggregates.leadsByState.Won).toBe(0);
    const next = await source.aggregate('ws-1', 'rep-1', NEXT);
    expect(next.aggregates.leadsByState.Won).toBe(1);
    expect(next.aggregates.leadsByState.Replied).toBe(0);
  });

  it('counts a change made at exactly Monday 00:00 JST in the following week', async () => {
    await addLead('l1');
    at('2026-12-14T00:00:00+09:00');
    await leads.updateLeadStatus('ws-1', 'l1', patch('Replied'));
    const reported = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(reported.aggregates.leadsByState.Contacted).toBe(1);
    expect(reported.aggregates.leadsByState.Replied).toBe(0);
  });

  it('writes one history row per change, and none for a stale write that changed nothing', async () => {
    await addLead('l1');
    at('2026-12-09T10:00:00+09:00');
    const changed = await leads.updateLeadStatusIfState('ws-1', 'l1', 'Contacted', patch('Replied'));
    const stale = await leads.updateLeadStatusIfState('ws-1', 'l1', 'Contacted', patch('Won'));
    expect(changed).toBe(true);
    expect(stale).toBe(false);
    const rows = db
      .prepare('SELECT state, changed_at FROM lead_state_history WHERE lead_id = ? ORDER BY changed_at, rowid')
      .all('l1');
    expect(rows).toEqual([
      { state: 'Contacted', changed_at: '2026-12-08T01:00:00.000Z' },
      { state: 'Replied', changed_at: '2026-12-09T01:00:00.000Z' },
    ]);
  });

  it('refuses a lead without any history row instead of counting a guessed state', async () => {
    await addLead('l1');
    db.exec('DELETE FROM lead_state_history');
    await expect(source.aggregate('ws-1', 'rep-1', WEEK)).rejects.toThrow('lead_state_history_missing:l1');
  });

  it('counts eligible and fit judgements of the week, and not those of other weeks', async () => {
    await addLead('l1');
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e1', 'l1', 'eligible', '{}', '2026-12-08T09:00:00+09:00')",
    ).run();
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e2', 'l1', 'fit', '{\"primaryAxis\":\"discovery\"}', '2026-12-08T09:00:00+09:00')",
    ).run();
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('e3', 'l1', 'fit', '{\"primaryAxis\":\"action\"}', '2026-12-15T09:00:00+09:00')",
    ).run();
    const reported = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(reported.aggregates.eligible).toBe(1);
    expect(reported.aggregates.fit).toBe(1);
    expect(reported.aggregates.notFitByReason).toEqual({ minor_issue: 0, no_candidate: 0 });
    const next = await source.aggregate('ws-1', 'rep-1', NEXT);
    expect(next.aggregates.fit).toBe(1);
    expect(next.aggregates.eligible).toBe(0);
  });
});

// Issue 75: an Engaged lead closed as lost without a meeting counts in lost-by-reason (9), not as a meeting outcome.
describe('D1WeeklyAggregateSource: no-progress losses (issue 75)', () => {
  async function noProgressLost(leadId: string, reason: 'timing' | 'budget', occurredAt: string): Promise<void> {
    await recordMetricEvent(d1Over(db), {
      id: `np-${leadId}`,
      workspaceId: 'ws-1',
      leadId,
      event: { name: 'no_progress_lost', payload: { reason } },
      occurredAt,
    });
  }

  it('counts a no-progress loss by its reason and not as a meeting outcome', async () => {
    await addLead('l1');
    await noProgressLost('l1', 'timing', '2026-12-09T10:00:00+09:00');
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.lostByReason.timing).toBe(1);
    expect(aggregates.outcomes.lost).toBe(0);
  });

  it('counts a meeting loss and a no-progress loss of the same week together', async () => {
    await addLead('l1');
    await addLead('l2');
    db.prepare("UPDATE leads SET state = 'MeetingDone' WHERE id = 'l1'").run();
    await leads.createMeeting('ws-1', 'l1', { id: 'mt-1', scheduledOn: '2026-12-08' });
    at('2026-12-09T09:00:00+09:00');
    expect(
      await leads.recordMeetingOutcome('ws-1', 'l1', 'mt-1', {
        expectedState: 'MeetingDone',
        outcome: { result: 'lost', reason: 'budget' },
        nextMeetingId: null,
        status: { state: 'Lost', lockUntil: null, nextDueOn: null, dormantCount: 0 },
      }),
    ).toBe(true);
    await noProgressLost('l2', 'timing', '2026-12-09T10:00:00+09:00');
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.lostByReason.budget).toBe(1);
    expect(aggregates.lostByReason.timing).toBe(1);
    expect(aggregates.outcomes.lost).toBe(1);
  });

  it('leaves out a no-progress loss of another rep or another week', async () => {
    await addLead('l1', 'rep-2');
    await addLead('l2');
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('np-x', 'l1', 'no_progress_lost', '{\"reason\":\"timing\"}', '2026-12-09T10:00:00+09:00')",
    ).run();
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('np-y', 'l2', 'no_progress_lost', '{\"reason\":\"timing\"}', '2026-12-15T10:00:00+09:00')",
    ).run();
    const { aggregates } = await source.aggregate('ws-1', 'rep-1', WEEK);
    expect(aggregates.lostByReason.timing).toBe(0);
  });

  it('rejects a stored no-progress loss with an unknown reason', async () => {
    await addLead('l1');
    db.prepare(
      "INSERT INTO metric_events (id, lead_id, name, payload, occurred_at) VALUES ('np-z', 'l1', 'no_progress_lost', '{\"reason\":\"weather\"}', '2026-12-09T10:00:00+09:00')",
    ).run();
    await expect(source.aggregate('ws-1', 'rep-1', WEEK)).rejects.toThrow(TypeError);
  });
});
