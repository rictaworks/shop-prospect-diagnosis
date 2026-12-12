// Admin Worker entry (developer console). Protected by Cloudflare Access (requirements 11.1).
// Every request is verified with the Cf-Access-Jwt-Assertion header, except when APP_ENV is exactly
// "development". The only other route is the read-only audit and incident lookup.
import { Hono } from 'hono';
import { AccessError, AccessVerifier, isDevelopmentEnv, parseAccessConfig } from './access';
import type { AdminContext, AdminEnv } from './env';
import { LogQueryError, resolveWorkersLogsReader } from './logs/workers-logs';
import { createIncidentRoutes, type LogReaderResolver } from './routes/incidents';
import { createStopRoutes } from './routes/stops';

export interface AdminAppOptions {
  readonly resolveLogReader?: LogReaderResolver;
}

export function createAdminApp(options: AdminAppOptions = {}): Hono<AdminContext> {
  const resolveLogReader = options.resolveLogReader ?? resolveWorkersLogsReader;
  const app = new Hono<AdminContext>();

  app.use('*', async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    // No includeSubDomains: this Worker is served under the operator's domain, whose other hosts are not ours to bind.
    c.header('Strict-Transport-Security', 'max-age=31536000');
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    await next();
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'request',
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
      }),
    );
  });

  app.use('*', async (c, next) => {
    if (!isDevelopmentEnv(c.env)) {
      await new AccessVerifier(parseAccessConfig(c.env)).verify(c.req.header('Cf-Access-Jwt-Assertion'));
    }
    await next();
  });

  app.route('/', createStopRoutes());
  app.route('/', createIncidentRoutes(resolveLogReader));

  app.all('*', (c) => (c.req.method === 'GET' ? c.text('not_found', 404) : c.text('method_not_allowed', 405)));

  app.onError((error, c) => {
    const requestId = c.get('requestId');
    const known = error instanceof AccessError || error instanceof LogQueryError;
    const code = known ? error.code : 'internal_error';
    const status = known ? error.status : 500;
    console.log(JSON.stringify({ level: 'error', event: 'request_failed', requestId, code, status }));
    return c.text(code, status);
  });

  return app;
}

export default createAdminApp();
export type { AdminEnv };
