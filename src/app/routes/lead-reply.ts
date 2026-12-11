// Lead detail, reply handling (requirements 6.2, 6.3, 7, 14.2).
//  - POST .../reply/classify  JSON { replyText } with the Jev key in the X-Jev-Key header. The text is passed to
//    Jev for this one call. It is never stored, logged, echoed or kept in a session. Only intent, confidence, stop
//    probability, model, time and the human-confirmed flag are saved.
//  - POST .../reply/resolve   the rep's explicit choice (never defaulted): Engaged, Declined, Stopped or "I handle it".
//  - POST .../stop            stop contact from any state, with an explicit confirmation field.
// Jev failures stop with an explicit error; the rep may classify by hand. There is no other classifier.
import { Hono } from 'hono';
import rawLeads from '../../../config/leads.json';
import rawRules from '../../../config/rules.json';
import { loadRules, type Rules } from '../../core/config';
import { toJstCalendarDate, transitionLead } from '../../core/lead-state';
import { processOptOut } from '../../core/opt-out';
import type { AiFailureKind, ReplyClassifier } from '../../core/ports';
import { decideReplyAction } from '../../core/reply-policy';
import {
  CHANNELS,
  type Axis,
  type Channel,
  type Lead,
  type OptOutEntry,
  type ReplyAction,
  type ReplyIntent,
} from '../../core/types';
import { JEV_MODEL } from '../adapters/jev';
import type { D1Like } from '../adapters/d1/database';
import { D1LeadRepository } from '../adapters/d1/leads';
import { latestSentPrimaryAxis, recordMetricEvent } from '../adapters/d1/metrics';
import { D1OptOutNotifier } from '../adapters/d1/opt-out-notifier';
import { D1WorkspaceRepository } from '../adapters/d1/workspaces';
import type { AuthEnvironment } from '../auth/bindings';
import { REPLY_STATES } from '../views/lead-detail/reply';
import { REPLY_KEY_HEADER } from '../static/byok-client';
import { allows, detailUrl, guardRepAction, guardRepActionJson, jsonFailure, pageFailure, transitionFailure } from './lead-flow';
import { type AuthDeps, nowJst, sessionWithSidebar } from './shared';

const RULES: Rules = loadRules(rawRules);
export const REPLY_CHOICES = [
  'interested',
  'question',
  'considering',
  'decline',
  'stop',
  'auto_reply',
  'handle_myself',
] as const;
export type ReplyChoice = (typeof REPLY_CHOICES)[number];
const POSITIVE_CHOICES: readonly ReplyChoice[] = ['interested', 'question', 'considering'];
const STOP_CONFIRMATION = 'yes';

function replyMaxLength(): number {
  const value = (rawLeads as { reply?: { maxLength?: unknown } }).reply?.maxLength;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    throw new TypeError('leads_config_invalid:reply.maxLength');
  return value;
}
const REPLY_MAX_LENGTH = replyMaxLength();

const FAILURE_STATUS: Readonly<Record<AiFailureKind, 400 | 401 | 429 | 502>> = {
  key_missing: 400,
  unsupported_model: 400,
  auth_failed: 401,
  quota_exceeded: 429,
  provider_error: 502,
};

function isReplyChoice(value: unknown): value is ReplyChoice {
  return typeof value === 'string' && (REPLY_CHOICES as readonly string[]).includes(value);
}

/** The intent a rep's choice stands for in the reply counts. "I handle it" is not a stop request: other. */
const CHOICE_INTENT: Readonly<Record<ReplyChoice, ReplyIntent>> = {
  interested: 'interested',
  question: 'question',
  considering: 'considering',
  decline: 'decline',
  stop: 'stop',
  auto_reply: 'auto_reply',
  handle_myself: 'other',
};

/**
 * 11.6: the contact channel and the primary axis a reply is counted under. The channel is that of the newest first
 * or follow-up contact with the store (a message, or a phone or visit contact), and the axis that of the lead's 'sent'
 * measurement, so sends and replies stay on the same axis even after a service change re-diagnosed the lead (4.5).
 * A reply without either is an inconsistent lead and is refused with an explicit error, never recorded with a guessed
 * value.
 */
async function replyMeasurement(
  db: D1Like,
  repo: D1LeadRepository,
  workspaceId: string,
  leadId: string,
): Promise<{ channel: Channel; primaryAxis: Axis }> {
  const events = await repo.listContactEvents(workspaceId, leadId);
  const channel = events
    .filter((event) => event.kind === 'sent_initial' || event.kind === 'sent_follow_up')
    .map((event) => event.channel)
    .filter((value): value is Channel => value !== null && (CHANNELS as readonly string[]).includes(value))
    .at(-1);
  if (channel === undefined) throw new TypeError('replied_without_sent_channel');
  const primaryAxis = await latestSentPrimaryAxis(db, workspaceId, leadId);
  if (primaryAxis === null) throw new TypeError('replied_without_sent_measurement');
  return { channel, primaryAxis };
}

/** 11.6: a reply the system settles by itself (no human step) is reply_reviewed with humanConfirmed false. */
const SETTLED_WITHOUT_HUMAN: readonly ReplyAction[] = ['mark_engaged', 'keep_followups'];

/** 11.6: the rep answered the reply (a choice on the reply screen): reply_reviewed with humanConfirmed true. */
async function recordHumanReview(db: D1Like, workspaceId: string, leadId: string, now: string): Promise<void> {
  await recordMetricEvent(db, {
    id: crypto.randomUUID(),
    workspaceId,
    leadId,
    event: { name: 'reply_reviewed', payload: { humanConfirmed: true } },
    occurredAt: now,
  });
}

/**
 * Records the rep's decision in the reply counts. When the newest Jev classification is still unconfirmed and says the
 * same intent, that row is confirmed. Otherwise a manual row is stored (model 'manual', no scores, confirmed), so a
 * hand classification never disappears from the counts and the Jev row is never rewritten.
 */
async function recordDecision(
  repo: D1LeadRepository,
  workspaceId: string,
  leadId: string,
  intent: ReplyIntent,
  now: string,
  allowManualRow: boolean,
): Promise<void> {
  const latest = await repo.latestReplyClassification(workspaceId, leadId);
  if (latest !== null && !latest.humanConfirmed && latest.intent === intent) {
    await repo.confirmLatestReplyClassification(workspaceId, leadId);
    return;
  }
  if (!allowManualRow) return;
  await repo.saveReplyClassification(workspaceId, leadId, crypto.randomUUID(), {
    intent,
    confidence: null,
    stopProbability: null,
    model: 'manual',
    classifiedAt: now,
    humanConfirmed: true,
  });
}

/**
 * Stops contact with the store: stop ledger first (the store is protected even if a later write fails), then the
 * cancel notice for a MeetingSet lead (rep and every Owner), then the lead state. A lead already in a terminal state
 * keeps its state; the ledger is still written (6.3).
 */
async function stopContact(db: D1Like, lead: Lead, now: string, asReply: boolean): Promise<void> {
  const repo = new D1LeadRepository(db);
  const ownerSubs = await new D1WorkspaceRepository(db).listOwnerSubs(lead.workspaceId);
  const outcome = await processOptOut({ lead, now, rules: RULES, ownerSubs });
  const ledger: OptOutEntry = { ...outcome.ledger, source: 'reply_classification' };
  await repo.recordOptOut(ledger);
  if (outcome.outcome === 'stopped') {
    if (outcome.notifyMeetingCancellation) {
      const recipients = [...new Set([lead.repId, ...ownerSubs])];
      await new D1OptOutNotifier(db).notify(
        lead.workspaceId,
        lead.id,
        now,
        recipients.map((userSub) => ({ kind: 'meeting_cancel_required', userSub })),
      );
    }
    await repo.stopLead(lead.workspaceId, lead.id, {
      state: outcome.lead.state,
      lockUntil: outcome.lead.lockUntil,
      nextDueOn: outcome.lead.nextDueOn,
      dormantCount: outcome.lead.dormantCount,
    });
    await recordMetricEvent(db, {
      id: crypto.randomUUID(),
      workspaceId: lead.workspaceId,
      leadId: lead.id,
      event: { name: 'opt_out_stopped', payload: { source: 'reply_classification' } },
      occurredAt: now,
    });
  }
  await recordDecision(repo, lead.workspaceId, lead.id, 'stop', now, asReply);
}

export function createLeadReplyRoutes(deps: AuthDeps, classifier: ReplyClassifier): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  router.post('/workspaces/:id/leads/:leadId/reply/classify', session, async (c) => {
    const guarded = await guardRepActionJson(c);
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId } = guarded;
    const failure = jsonFailure(c);
    if (!allows(REPLY_STATES, access.lead)) return failure('conflict');

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return failure('badRequest');
    }
    const replyText =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>).replyText : undefined;
    if (typeof replyText !== 'string' || replyText.trim() === '') return failure('badRequest');
    if (replyText.length > REPLY_MAX_LENGTH) return c.json({ status: 'too_long' }, 400);

    const result = await classifier.classify(replyText, {
      provider: 'jev',
      modelName: JEV_MODEL,
      apiKey: c.req.header(REPLY_KEY_HEADER) ?? '',
    });
    if (!result.ok) {
      c.get('log')?.warn('lead.reply.classify_failed', { failure: result.failure });
      return c.json({ status: 'error', reason: result.failure }, FAILURE_STATUS[result.failure]);
    }

    const output = result.value;
    const action = decideReplyAction(output, RULES.reply);
    const now = nowJst(deps);
    const today = toJstCalendarDate(now);
    const { lead } = access;
    let current = lead;
    let recordReply = false;
    try {
      if (action !== 'keep_followups') {
        if (current.state !== 'Replied') {
          current = transitionLead(current, { type: 'reply_recorded', recordedOn: today }, { now, rules: RULES }).lead;
          recordReply = true;
        }
        if (action === 'halt_followups_confirm_stop') {
          current = transitionLead(
            current,
            { type: 'stop_requested', source: 'reply_classification' },
            { now, rules: RULES },
          ).lead;
        }
        if (action === 'mark_engaged') {
          current = transitionLead(
            current,
            { type: 'reply_intent_confirmed', intent: output.intent },
            { now, rules: RULES },
          ).lead;
        }
      }
    } catch (error) {
      return transitionFailure(error, failure);
    }

    const db = c.env.DB as unknown as D1Like;
    const repo = new D1LeadRepository(db);
    const replied = recordReply ? await replyMeasurement(db, repo, workspaceId, lead.id) : null;
    await repo.saveReplyClassification(workspaceId, lead.id, crypto.randomUUID(), {
      intent: output.intent,
      confidence: output.confidence,
      stopProbability: output.stopProbability,
      model: output.model,
      classifiedAt: now,
      humanConfirmed: false,
    });
    if (recordReply) {
      await repo.appendContactEvent(workspaceId, lead.id, {
        id: crypto.randomUUID(),
        kind: 'reply_recorded',
        channel: null,
        occurredOn: today,
      });
    }
    if (current !== lead) {
      await repo.updateLeadStatus(workspaceId, lead.id, {
        state: current.state,
        lockUntil: current.lockUntil,
        nextDueOn: current.nextDueOn,
        dormantCount: current.dormantCount,
      });
    }
    if (replied !== null) {
      await recordMetricEvent(db, {
        id: crypto.randomUUID(),
        workspaceId,
        leadId: lead.id,
        event: { name: 'replied', payload: replied },
        occurredAt: now,
      });
    }
    if (SETTLED_WITHOUT_HUMAN.includes(action)) {
      await recordMetricEvent(db, {
        id: crypto.randomUUID(),
        workspaceId,
        leadId: lead.id,
        event: { name: 'reply_reviewed', payload: { humanConfirmed: false } },
        occurredAt: now,
      });
    }
    return c.json({ status: 'ok', action });
  });

  router.post('/workspaces/:id/leads/:leadId/reply/resolve', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId, shell } = guarded;
    const failure = pageFailure(c, shell);
    const form = await c.req.parseBody();
    const choice = form.choice;
    if (!isReplyChoice(choice)) return failure('badRequest');
    const { lead } = access;
    if (!allows(REPLY_STATES, lead)) return failure('conflict');
    const db = c.env.DB as unknown as D1Like;
    const now = nowJst(deps);
    const today = toJstCalendarDate(now);
    const repo = new D1LeadRepository(db);

    if (choice === 'stop') {
      await stopContact(db, lead, now, true);
      await recordHumanReview(db, workspaceId, lead.id, now);
      return c.redirect(detailUrl(workspaceId, lead.id, 'stopped'), 303);
    }
    if (choice === 'auto_reply') {
      // An automatic reply changes nothing: the follow-up schedule stays. It is not a reply once the lead is Replied.
      if (lead.state === 'Replied') return failure('conflict');
      await recordDecision(repo, workspaceId, lead.id, 'auto_reply', now, true);
      await recordHumanReview(db, workspaceId, lead.id, now);
      return c.redirect(detailUrl(workspaceId, lead.id, 'autoReply'), 303);
    }

    let current = lead;
    let recordReply = false;
    let declined = false;
    try {
      if (current.state !== 'Replied') {
        current = transitionLead(current, { type: 'reply_recorded', recordedOn: today }, { now, rules: RULES }).lead;
        recordReply = true;
      }
      if (POSITIVE_CHOICES.includes(choice)) {
        const intent = choice as ReplyIntent;
        current = transitionLead(current, { type: 'reply_intent_confirmed', intent }, { now, rules: RULES }).lead;
      } else if (choice === 'decline') {
        const result = transitionLead(current, { type: 'decline_confirmed' }, { now, rules: RULES });
        current = result.lead;
        declined = result.requiresStopLedger;
      }
    } catch (error) {
      return transitionFailure(error, failure);
    }

    const replied = recordReply ? await replyMeasurement(db, repo, workspaceId, lead.id) : null;
    if (recordReply) {
      await repo.appendContactEvent(workspaceId, lead.id, {
        id: crypto.randomUUID(),
        kind: 'reply_recorded',
        channel: null,
        occurredOn: today,
      });
    }
    if (declined) {
      await repo.recordOptOut({
        workspaceId,
        storeUrl: lead.storeUrl,
        source: 'reply_classification',
        createdAt: now,
      });
    }
    await repo.updateLeadStatus(workspaceId, lead.id, {
      state: current.state,
      lockUntil: current.lockUntil,
      nextDueOn: current.nextDueOn,
      dormantCount: current.dormantCount,
    });
    await recordDecision(repo, workspaceId, lead.id, CHOICE_INTENT[choice], now, true);
    if (replied !== null) {
      await recordMetricEvent(db, {
        id: crypto.randomUUID(),
        workspaceId,
        leadId: lead.id,
        event: { name: 'replied', payload: replied },
        occurredAt: now,
      });
    }
    await recordHumanReview(db, workspaceId, lead.id, now);
    return c.redirect(detailUrl(workspaceId, lead.id, 'resolved'), 303);
  });

  router.post('/workspaces/:id/leads/:leadId/stop', session, async (c) => {
    const guarded = await guardRepAction(c, (shell) => pageFailure(c, shell));
    if (guarded instanceof Response) return guarded;
    const { access, workspaceId, shell } = guarded;
    const form = await c.req.parseBody();
    if (form.confirm !== STOP_CONFIRMATION) return pageFailure(c, shell)('badRequest');
    await stopContact(c.env.DB as unknown as D1Like, access.lead, nowJst(deps), false);
    return c.redirect(detailUrl(workspaceId, access.lead.id, 'stopped'), 303);
  });

  return router;
}

export { STOP_CONFIRMATION, REPLY_MAX_LENGTH };
