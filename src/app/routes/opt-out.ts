// Public stop-contact routes (requirements.md 10, 14.3, 11.6). Mounted by the App Worker.
//   GET  /opt-out?token=...   the form (no login). The token is read from the query string.
//   POST /opt-out             token (hidden field) and the Turnstile response (form body).
// Logs never carry the token: the request logger drops the whole query string from the logged path, and the
// POST body is never logged. Only the token hash is looked up or stored (10).
import { Hono } from 'hono';
import rulesJson from '../../../config/rules.json';
import { loadRules, type Rules } from '../../core/config';
import { hashOptOutToken, isWellFormedOptOutToken, processOptOut } from '../../core/opt-out';
import type { Lead } from '../../core/types';
import type { D1Like } from '../adapters/d1/database';
import { D1LeadRepository } from '../adapters/d1/leads';
import { recordMetricEvent } from '../adapters/d1/metrics';
import { D1OptOutNotifier } from '../adapters/d1/opt-out-notifier';
import { D1WorkspaceRepository } from '../adapters/d1/workspaces';
import { type TurnstileVerifyInput, verifyTurnstile } from '../adapters/turnstile';
import { footerContactEmail } from '../contact-email';
import type { AppEnv, AppEnvironment, Bindings } from '../env';
import { type Logger, formatJst } from '../logger';
import { resolveSiteBaseUrl } from '../site-links';
import { type OptOutPageProps, OptOutPage } from '../views/opt-out';

/** Renders the page to HTML. The page components are synchronous, so the string is available at once. */
const renderPage = (props: OptOutPageProps): string => String(OptOutPage(props));

const RULES: Rules = loadRules(rulesJson);
const OPT_OUT_PATH = '/opt-out';

export type OptOutBindings = Bindings & {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
};

export type OptOutRouteOptions = {
  /** Injected for tests. Defaults to the global fetch. */
  readonly fetch?: typeof fetch;
};

type OptOutEnvironment = { Bindings: OptOutBindings; Variables: AppEnvironment['Variables'] };

function nonEmpty(value: string | undefined): value is string {
  return value !== undefined && value !== '';
}

/**
 * Where a language change from the stop page returns to (issue #186). The switch sends the bare path and the token in
 * its own field, so the page is the same for every token. Only a well-formed token is kept in the return path, so the
 * stop form still works after the change.
 */
export function stopPageReturnPath(next: string, token: string | undefined): string {
  if (next !== OPT_OUT_PATH || token === undefined || !isWellFormedOptOutToken(token, RULES)) return next;
  return `${OPT_OUT_PATH}?${new URLSearchParams({ token }).toString()}`;
}

/** Site key for the widget. Missing in production is an explicit failure; development renders no widget. */
function siteKeyOf(env: OptOutBindings, appEnv: string): string | undefined {
  if (nonEmpty(env.TURNSTILE_SITE_KEY)) return env.TURNSTILE_SITE_KEY;
  if (appEnv === 'development') return undefined;
  throw new Error('TURNSTILE_SITE_KEY_MISSING');
}

// The footer's contact address (issue #198). A missing or invalid value never stops a stop request (issue #200): the
// footer then shows no address, and the error code goes to the log.
function footerContactOf(env: Bindings, appEnv: AppEnv, log: Logger): string | undefined {
  const result = footerContactEmail(env.CONTACT_EMAIL, appEnv);
  if ('code' in result) {
    log.error('opt_out.contact_email_unavailable', { code: result.code });
    return undefined;
  }
  return result.email;
}

export function createOptOutRoutes(options: OptOutRouteOptions = {}): Hono<OptOutEnvironment> {
  const fetchImpl = options.fetch ?? fetch;
  const app = new Hono<OptOutEnvironment>();

  // The URL carries the token, so the page must not be cached or stored by intermediaries.
  app.use(OPT_OUT_PATH, async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get(OPT_OUT_PATH, async (c) => {
    const t = c.get('t');
    // Resolved first: a missing or invalid SITE_BASE_URL is an explicit error before anything is written.
    const siteBaseUrl = resolveSiteBaseUrl(c.env.SITE_BASE_URL, c.get('appEnv'));
    const token = c.req.query('token') ?? '';
    const db = c.env.DB as unknown as D1Like;
    if (isWellFormedOptOutToken(token, RULES)) {
      const lead = await new D1LeadRepository(db).getLeadByOptOutTokenHash(await hashOptOutToken(token));
      // Views are measured only for a real lead, so a guessed token writes nothing.
      if (lead !== null) {
        await recordMetricEvent(db, {
          id: crypto.randomUUID(),
          workspaceId: lead.workspaceId,
          leadId: lead.id,
          event: { name: 'opt_out_page_viewed', payload: {} },
          occurredAt: formatJst(new Date()),
        });
      }
    }
    return c.html(
      renderPage({
        t,
        locale: c.get('locale'),
        nonce: c.get('secureHeadersNonce'),
        token,
        siteKey: siteKeyOf(c.env, c.get('appEnv')),
        showLanguageSwitch: true,
        done: false,
        siteBaseUrl,
        contactEmail: footerContactOf(c.env, c.get('appEnv'), c.get('log')),
      }),
    );
  });

  app.post(OPT_OUT_PATH, async (c) => {
    const t = c.get('t');
    const body = await c.req.parseBody();
    const token = typeof body.token === 'string' ? body.token : '';
    const response = typeof body['cf-turnstile-response'] === 'string' ? body['cf-turnstile-response'] : '';
    const appEnv = c.get('appEnv');
    const siteBaseUrl = resolveSiteBaseUrl(c.env.SITE_BASE_URL, appEnv);
    const siteKey = siteKeyOf(c.env, appEnv);
    const log = c.get('log');

    // Turnstile comes first and fails closed. The only bypass is APP_ENV=development with no secret.
    if (nonEmpty(c.env.TURNSTILE_SECRET_KEY)) {
      const input: TurnstileVerifyInput = {
        secret: c.env.TURNSTILE_SECRET_KEY,
        response,
        remoteIp: c.req.header('CF-Connecting-IP'),
      };
      const passed = response !== '' && (await verifyTurnstile(input, fetchImpl));
      if (!passed) {
        log.warn('opt_out.turnstile_not_passed');
        return c.html(
          renderPage({
            t,
            locale: c.get('locale'),
            nonce: c.get('secureHeadersNonce'),
            token,
            siteKey,
            verificationFailed: true,
            showLanguageSwitch: true,
            done: false,
            siteBaseUrl,
            contactEmail: footerContactOf(c.env, appEnv, log),
          }),
          403,
        );
      }
    } else if (appEnv === 'development') {
      log.warn('opt_out.turnstile_bypassed_development');
    } else {
      throw new Error('TURNSTILE_SECRET_KEY_MISSING');
    }

    const db = c.env.DB as unknown as D1Like;
    if (isWellFormedOptOutToken(token, RULES)) {
      const lead = await new D1LeadRepository(db).getLeadByOptOutTokenHash(await hashOptOutToken(token));
      if (lead === null) {
        log.info('opt_out.unknown_token');
      } else {
        await stopLead(db, lead, log);
      }
    } else {
      log.info('opt_out.malformed_token');
    }

    // Same response for every case above, so the reply never reveals whether a token exists.
    return c.html(
      renderPage({
        t,
        locale: c.get('locale'),
        nonce: c.get('secureHeadersNonce'),
        siteKey,
        done: true,
        siteBaseUrl,
        contactEmail: footerContactOf(c.env, appEnv, log),
      }),
    );
  });

  return app;
}

/**
 * Applies the stop: ledger first (the store is protected even if a later write fails), then the lead,
 * then the measurement, and the notices last. A retry sees a terminal lead and plans no notice, so it
 * cannot notify again without a state change (UNIQUE (lead, kind, due_on) also guards the same day). Every write is idempotent for a repeated request.
 */
async function stopLead(
  db: D1Like,
  lead: Lead,
  log: {
    info(event: string, fields?: Record<string, unknown>): void;
    warn(event: string, fields?: Record<string, unknown>): void;
  },
): Promise<void> {
  const repo = new D1LeadRepository(db);
  const now = formatJst(new Date());
  const outcome = await processOptOut({
    lead,
    now,
    rules: RULES,
    ownerSubs: await new D1WorkspaceRepository(db).listOwnerSubs(lead.workspaceId),
  });

  await repo.recordOptOut(outcome.ledger);
  if (outcome.outcome === 'stopped') {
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
      event: { name: 'opt_out_stopped', payload: { source: 'opt_out_page' } },
      occurredAt: now,
    });
  }
  const { notMembers } = await new D1OptOutNotifier(db).notify(lead.workspaceId, lead.id, now, outcome.notices);
  // A Rep who left the workspace cannot be notified; the Owners still are. Logged explicitly (count only).
  if (notMembers > 0) log.warn('opt_out.notice_recipient_not_member', { leadId: lead.id, count: notMembers });
  log.info('opt_out.processed', { outcome: outcome.outcome });
}
