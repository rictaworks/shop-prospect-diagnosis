// Reads what the lower half of the lead detail needs (latest reply classification, stored diagnosis, meetings) and
// renders the reply section and the meeting brief with the meeting record. Every read is scoped to the workspace.
import type { Child } from 'hono/jsx';
import rawLeads from '../../../config/leads.json';
import rawRules from '../../../config/rules.json';
import { loadRules } from '../../core/config';
import { buildMeetingBrief, MeetingBriefError } from '../../core/meeting-brief';
import { decideReplyAction } from '../../core/reply-policy';
import type { CalendarDate, MeetingBrief, ObservationSet, ReplyAction, ReplyClassification, ServiceCatalog } from '../../core/types';
import type { D1Like } from '../adapters/d1/database';
import { listLeadHistory } from '../adapters/d1/history';
import { D1LeadRepository } from '../adapters/d1/leads';
import { latestNoProgressLostReason } from '../adapters/d1/metrics';
import { HISTORY_STYLES, HistoryPanel } from '../views/lead-detail/history';
import { BRIEF_STATES, MEETING_STYLES, MeetingPanel } from '../views/lead-detail/meeting';
import { REPLY_STYLES, ReplyPanel } from '../views/lead-detail/reply';
import type { Shell } from '../views/render';
import type { Access } from './lead-detail';

const RULES = loadRules(rawRules);
/** Messages the redirects after an action can ask for. Anything else in the query is ignored. */
const NOTICE_KEYS = ['classified', 'resolved', 'stopped', 'autoReply', 'scheduled', 'held', 'outcome'] as const;

export interface LowerHalfInput {
  readonly db: D1Like;
  readonly shell: Shell;
  readonly access: Access;
  readonly observations: ObservationSet;
  readonly catalog: ServiceCatalog;
  readonly today: CalendarDate;
  /** The phone or visit channel is usable and a valid diagnosis is stored (4.6): only then the contact form is shown. */
  readonly phoneVisitUsable: boolean;
  /** The `notice` query value of the page request, if any. */
  readonly notice: string | undefined;
}

function replyMaxLength(): number {
  const value = (rawLeads as { reply?: { maxLength?: unknown } }).reply?.maxLength;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new TypeError('leads_config_invalid:reply.maxLength');
  return value;
}

/** The branch of a Jev classification (7). A manual one has no scores, so it has no branch. */
function branchOf(classification: ReplyClassification | null): ReplyAction | null {
  if (classification === null || classification.model === 'manual') return null;
  const { intent, confidence, stopProbability } = classification;
  if (confidence === null || stopProbability === null) return null;
  return decideReplyAction({ intent, confidence, stopProbability, model: classification.model }, RULES.reply);
}

async function briefOf(input: LowerHalfInput, repo: D1LeadRepository): Promise<MeetingBrief | null> {
  const { access, observations, catalog } = input;
  const diagnosis = await repo.latestDiagnosis(access.workspace.id, access.lead.id);
  if (diagnosis === null) return null;
  try {
    return buildMeetingBrief({ diagnosis, services: catalog, observations, municipality: access.store.municipality });
  } catch (error) {
    // A diagnosis without a primary axis or with unconfirmed evidence has no brief. Anything else is a real failure.
    if (error instanceof MeetingBriefError) return null;
    throw error;
  }
}

export async function renderLowerHalf(input: LowerHalfInput): Promise<Child> {
  const { db, shell, access, today, notice, phoneVisitUsable } = input;
  const t = shell.t;
  const repo = new D1LeadRepository(db);
  const workspaceId = access.workspace.id;
  const { lead } = access;
  const base = `/workspaces/${workspaceId}/leads/${lead.id}`;
  const classification = await repo.latestReplyClassification(workspaceId, lead.id);
  const history = await listLeadHistory(db, workspaceId, lead.id);
  const meetings = [...(await repo.listMeetings(workspaceId, lead.id))].sort((a, b) =>
    (a.scheduledOn ?? '').localeCompare(b.scheduledOn ?? ''),
  );
  const noProgressReason = lead.state === 'Lost' ? await latestNoProgressLostReason(db, workspaceId, lead.id) : null;
  const showBrief = BRIEF_STATES.includes(lead.state);
  const brief = showBrief ? await briefOf(input, repo) : null;
  const canAct = access.role === 'Rep';
  const noticeKey = (NOTICE_KEYS as readonly string[]).includes(notice ?? '') ? notice : undefined;
  return (
    <>
      <style nonce={shell.nonce} dangerouslySetInnerHTML={{ __html: `${REPLY_STYLES}${MEETING_STYLES}${HISTORY_STYLES}` }} />
      {noticeKey !== undefined ? (
        <p class="notice" role="status">
          {t(`notice.${noticeKey}`)}
        </p>
      ) : null}
      <div class="lower-row">
        <ReplyPanel
          shell={shell}
          canAct={canAct}
          state={lead.state}
          classification={classification}
          action={branchOf(classification)}
          paths={{
            classify: `${base}/reply/classify`,
            resolve: `${base}/reply/resolve`,
            stop: `${base}/stop`,
            done: `${base}?notice=classified`,
          }}
          maxLength={replyMaxLength()}
        />
        <HistoryPanel shell={shell} events={history} />
        <MeetingPanel
          shell={shell}
          canAct={canAct}
          state={lead.state}
          today={today}
          brief={brief}
          showBrief={showBrief}
          phoneVisitUsable={phoneVisitUsable}
          meetings={meetings}
          noProgressReason={noProgressReason}
          paths={{
            schedule: `${base}/meeting/schedule`,
            held: `${base}/meeting/held`,
            outcome: `${base}/meeting/outcome`,
            contact: `${base}/contact/phone-visit`,
          }}
        />
      </div>
      {canAct && REPLY_NEEDS_SCRIPT.includes(lead.state) ? <script defer src="/assets/byok-client.js"></script> : null}
    </>
  );
}

const REPLY_NEEDS_SCRIPT = ['Contacted', 'FollowedUp1', 'FollowedUp2', 'Replied'];
