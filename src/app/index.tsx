// App Worker entry (end users). Routes are added by later issues. `scheduled` runs the daily Cron jobs.
import { Hono } from 'hono';
import { raw } from 'hono/html';
import { NONCE, secureHeaders } from 'hono/secure-headers';
import geminiJson from '../../config/gemini.json';
import rulesJson from '../../config/rules.json';
import { loadRules } from '../core/config';
import { D1WeeklyAggregateSource } from './adapters/d1/weekly-source';
import type { D1Like } from './adapters/d1/database';
import { createGeminiAdapter, parseGeminiConfig } from './adapters/gemini';
import { JevReplyClassifier } from './adapters/jev';
import { handleScheduled, type ScheduledController } from './scheduled';
import { type AppEnvironment, type Bindings, resolveAnalyticsToken, resolveAppEnv, resolveCurrentUser } from './env';
import { createAuthRoutes } from './routes/auth';
import { createInviteRoutes } from './routes/invite';
import { createOptOutRoutes } from './routes/opt-out';
import { createSettingsRoutes } from './routes/settings';
import { createWeeklyReportRoutes } from './routes/weekly-report';
import { createWorkspaceRoutes } from './routes/workspace';
import { createLeadRoutes } from './routes/leads';
import { createDashboardRoutes } from './routes/dashboard';
import { createLeadDetailRoutes } from './routes/lead-detail';
import { createLeadMeetingRoutes } from './routes/lead-meeting';
import { createLeadReplyRoutes } from './routes/lead-reply';
import { createLeadDraftRoutes } from './routes/lead-draft';
import { redactPath, requestLogger } from './logger';
import { localeMiddleware } from './i18n/middleware';
import { createLanguageRoutes } from './routes/language';
import { ErrorPage } from './views/errors';

const CODE_PROPERTY = /^[a-z_]{1,64}$/;
const CODE_MESSAGE = /^[A-Z][A-Z0-9_]{2,63}$/;

/**
 * Identifying code of an unhandled error, for the 500 log line (requirements 11.1). Only fixed codes are
 * returned, never the message text: an error's `code` (qualified by its name), else the upper-snake code
 * that starts its message (for example TURNSTILE_SECRET_KEY_MISSING), else the error name.
 */
export function failureCodeOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && CODE_PROPERTY.test(code)) return `${error.name}.${code}`;
  const head = error.message.split(':', 1)[0] ?? '';
  if (CODE_MESSAGE.test(head)) return head;
  return error.name;
}

export function createApp(): Hono<AppEnvironment> {
  const app = new Hono<AppEnvironment>();

  // Production uses the platform fetch and the real clock. Tests build the routers with their own mocks.
  const authDeps = { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init), now: () => new Date() };

  app.use('*', requestLogger());
  // Language of the request (lang cookie, English by default). Before the other middleware, so error pages have it too.
  app.use('*', localeMiddleware);

  // Same-origin only, plus the third-party hosts the layout loads: Font Awesome (cdnjs), Google Fonts,
  // Cloudflare Web Analytics and Turnstile. The inline stylesheet is allowed by a per-request nonce.
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", NONCE, 'https://static.cloudflareinsights.com', 'https://challenges.cloudflare.com'],
        styleSrc: ["'self'", NONCE, 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'https://cloudflareinsights.com'],
        frameSrc: ['https://challenges.cloudflare.com'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
      xContentTypeOptions: 'nosniff',
      referrerPolicy: 'strict-origin-when-cross-origin',
    }),
  );

  // Resolves APP_ENV for every request. An invalid value throws and is rendered as the 500 page.
  app.use('*', async (c, next) => {
    const appEnv = resolveAppEnv(c.env.APP_ENV);
    c.set('appEnv', appEnv);
    c.set('user', resolveCurrentUser(appEnv, c.env.DEV_AUTH_AS));
    await next();
  });

  // Public stop-contact page (F10). No login; Turnstile is verified server-side and fails closed.
  app.route('/', createOptOutRoutes({}));

  // Language switch (POST /language). Public: it only stores the lang cookie.
  app.route('/', createLanguageRoutes());

  // Sign-in, workspaces and invitations. Each router guards its own pages (the dev bypass applies when APP_ENV=development).
  app.route('/', createAuthRoutes(authDeps));
  app.route('/', createWorkspaceRoutes(authDeps));
  app.route('/', createInviteRoutes(authDeps));
  app.route('/', createSettingsRoutes(authDeps));
  app.route('/', createLeadRoutes(authDeps));
  app.route('/', createDashboardRoutes(authDeps));

  // Weekly report (F9). Counts come from D1 per request; the summary is written by Gemini with the key the
  // browser sends with the request (BYOK). Limits come from config/rules.json, the Gemini settings from config/gemini.json.
  const rules = loadRules(rulesJson);
  const gemini = createGeminiAdapter({ config: parseGeminiConfig(geminiJson), fetch: (input, init) => fetch(input, init) });
  app.route(
    '/',
    createWeeklyReportRoutes(
      authDeps,
      (db: D1Like) => new D1WeeklyAggregateSource(db),
      {
        writer: gemini,
        limits: rules.weeklyReport,
        narrativeMaxChars: rules.weeklyReport.narrativeMaxChars,
      },
    ),
  );
  app.route('/', createLeadDetailRoutes(authDeps));
  // Message drafting on the lead detail (F4, F5). Gemini is the only drafter; the key comes from the browser per request.
  app.route('/', createLeadDraftRoutes(authDeps, { drafter: gemini }));

  // Reply classification (F7) and meeting records (F8): Jev classifies with the key the browser sends (BYOK); the reply
  // text is used for that one call only. There is no other classifier: a Jev failure is shown and the rep classifies by hand.
  app.route(
    '/',
    createLeadReplyRoutes(authDeps, new JevReplyClassifier({ fetch: (input, init) => fetch(input, init), timeoutMs: rules.ai.jevTimeoutMs })),
  );
  app.route('/', createLeadMeetingRoutes(authDeps));

  app.notFound((c) =>
    c.html(
      <>
        {raw('<!DOCTYPE html>')}
        <ErrorPage
          kind="notFound"
          t={c.get('t')}
          locale={c.get('locale')}
          user={c.get('user') ?? null}
          requestId={c.get('requestId')}
          nonce={c.get('secureHeadersNonce')}
          analyticsToken={resolveAnalyticsToken(c.env.WEB_ANALYTICS_TOKEN)}
        />
      </>,
      404,
    ),
  );

  app.onError((error, c) => {
    c.get('log').error('request.failed', {
      method: c.req.method,
      path: redactPath(c.req.path),
      errorName: error.name,
      code: failureCodeOf(error),
    });
    return c.html(
      <>
        {raw('<!DOCTYPE html>')}
        <ErrorPage
          kind="internal"
          t={c.get('t')}
          locale={c.get('locale')}
          user={c.get('user') ?? null}
          requestId={c.get('requestId')}
          nonce={c.get('secureHeadersNonce')}
          analyticsToken={resolveAnalyticsToken(c.env?.WEB_ANALYTICS_TOKEN)}
        />
      </>,
      500,
    );
  });

  return app;
}

const worker = createApp();

export default {
  fetch: worker.fetch,
  async scheduled(controller: ScheduledController, env: Bindings): Promise<void> {
    await handleScheduled(controller, env);
  },
};
