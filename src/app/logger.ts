import type { MiddlewareHandler } from 'hono';
import type { AppEnvironment } from './env';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

export type Logger = {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
};

export type LoggerOptions = {
  requestId: string;
  now?: () => Date;
  sink?: (line: string, level: LogLevel) => void;
};

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// Timestamps are JST (Asia/Tokyo) ISO-8601 strings with an explicit +09:00 offset.
export function formatJst(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().replace('Z', '+09:00');
}

// Keys that may hold secrets, reply text, or personal data. Their values are dropped entirely.
const SENSITIVE_KEY =
  /api.?key|key$|token|secret|password|authorization|cookie|reply|body|text|message|content|draft|prompt|email|phone|tel|address|owner|trade.?name|display.?name|^sub$/i;

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE = /\d{2,4}-\d{2,4}-\d{3,4}/g;

function maskText(value: string): string {
  return value.replace(EMAIL, '[redacted]').replace(PHONE, '[redacted]');
}

const INVITE_SEGMENT = /^(\/invite\/)[^/?#]+/;
const QUERY_OR_FRAGMENT = /[?#].*$/s;
const REDACTED = '[redacted]';

// Request paths can carry secrets: the /invite/<token> segment, and query values such as next=,
// code=, state= and token=. The whole query string and fragment are dropped; only the path is logged.
export function redactPath(path: string): string {
  return path.replace(QUERY_OR_FRAGMENT, '').replace(INVITE_SEGMENT, `$1${REDACTED}`);
}

export function redactFields(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SENSITIVE_KEY.test(key)) continue;
    out[key] = typeof value === 'string' ? maskText(value) : value;
  }
  return out;
}

function defaultSink(line: string, level: LogLevel): void {
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

export function createLogger(options: LoggerOptions): Logger {
  const now = options.now ?? (() => new Date());
  const sink = options.sink ?? defaultSink;
  const write = (level: LogLevel, event: string, fields: LogFields = {}): void => {
    // Fixed keys come last so a caller cannot overwrite level, time, request id or event.
    const entry = {
      ...redactFields(fields),
      level,
      ts: formatJst(now()),
      requestId: options.requestId,
      event,
    };
    sink(JSON.stringify(entry), level);
  };
  return {
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
  };
}

// Creates a request-scoped logger with a fresh request id and logs one line per request.
export function requestLogger(): MiddlewareHandler<AppEnvironment> {
  return async (c, next) => {
    const requestId = crypto.randomUUID();
    const log = createLogger({ requestId });
    const started = performance.now();
    c.set('requestId', requestId);
    c.set('log', log);
    await next();
    c.res.headers.set('X-Request-Id', requestId);
    log.info('request.completed', {
      method: c.req.method,
      path: redactPath(`${c.req.path}${new URL(c.req.url).search}`),
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
    });
  };
}
