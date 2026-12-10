// Log source for incident lookup (requirements 11.1): Cloudflare Workers Logs, read through the
// Workers Observability Telemetry API with a read-only token. Only allow-listed fields of the app's
// structured log are kept; raw messages and every other field are dropped here.
import settings from '../../../config/admin.json';
import type { AdminEnv } from '../env';
import type { LogEntry, LogReader } from '../routes/incidents';

const API_BASE = 'https://api.cloudflare.com/client/v4/accounts';
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export class LogQueryError extends Error {
  readonly code = 'log_query_failed';
  readonly status = 502;
  constructor() {
    super('log_query_failed');
  }
}

type Fetch = typeof fetch;

interface TelemetryEvent {
  readonly timestamp?: number;
  readonly source?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function two(value: number): string {
  return String(value).padStart(2, '0');
}

/** Unix ms to an ISO-8601 string in Asia/Tokyo (+09:00). */
export function toJstIso(ms: number): string {
  const d = new Date(ms + JST_OFFSET_MS);
  const date = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  return `${date}T${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}+09:00`;
}

function str(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

function num(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function parseSource(source: unknown): Record<string, unknown> | null {
  if (isRecord(source)) return source;
  if (typeof source !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(source);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Allow-list mapping. Returns null for events that are not the app's structured log lines. */
export function toLogEntry(event: TelemetryEvent): LogEntry | null {
  const source = parseSource(event.source);
  if (source === null || typeof event.timestamp !== 'number') return null;
  const requestId = str(source, 'requestId');
  const level = str(source, 'level');
  const name = str(source, 'event');
  if (requestId === undefined || level === undefined || name === undefined) return null;
  const method = str(source, 'method');
  const path = str(source, 'path');
  const status = num(source, 'status');
  const durationMs = num(source, 'durationMs');
  const code = str(source, 'code');
  return {
    requestId,
    ts: toJstIso(event.timestamp),
    level,
    event: name,
    ...(method === undefined ? {} : { method }),
    ...(path === undefined ? {} : { path }),
    ...(status === undefined ? {} : { status }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(code === undefined ? {} : { code }),
  };
}

function leaf(key: string, operation: string, value: string): Record<string, string> {
  return { kind: 'filter', key, operation, type: 'string', value };
}

export class WorkersLogsReader implements LogReader {
  private readonly accountId: string;
  private readonly token: string;

  constructor(accountId: string, token: string) {
    this.accountId = accountId;
    this.token = token;
  }

  findByRequestId(requestId: string): Promise<readonly LogEntry[]> {
    return this.query([leaf('requestId', 'eq', requestId)], settings.incidents.requestEventLimit);
  }

  recentErrors(): Promise<readonly LogEntry[]> {
    return this.query([leaf('level', 'eq', 'error')], settings.incidents.recentErrorLimit);
  }

  private async query(extraFilters: readonly Record<string, string>[], limit: number): Promise<readonly LogEntry[]> {
    const doFetch: Fetch = fetch;
    const to = Date.now();
    const from = to - settings.incidents.lookbackHours * 60 * 60 * 1000;
    const body = {
      queryId: 'admin-incident-lookup',
      view: 'events',
      limit,
      dry: true,
      timeframe: { from, to },
      parameters: {
        filters: [leaf('$metadata.service', 'eq', settings.incidents.appWorkerName), ...extraFilters],
        filterCombination: 'and',
      },
    };
    let response: Response;
    try {
      response = await doFetch(`${API_BASE}/${this.accountId}/workers/observability/telemetry/query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(settings.incidents.queryTimeoutMs),
      });
    } catch {
      throw new LogQueryError();
    }
    if (!response.ok) throw new LogQueryError();
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new LogQueryError();
    }
    if (!isRecord(payload) || payload['success'] !== true) throw new LogQueryError();
    const result = payload['result'];
    const events = isRecord(result) && isRecord(result['events']) ? result['events']['events'] : [];
    if (!Array.isArray(events)) throw new LogQueryError();
    return events.flatMap((event: unknown) => {
      const entry = isRecord(event) ? toLogEntry(event) : null;
      return entry === null ? [] : [entry];
    });
  }
}

/** Null (explicit 503 upstream) when the token or account is not configured. */
export function resolveWorkersLogsReader(env: AdminEnv): LogReader | null {
  const token = env.CF_OBSERVABILITY_API_TOKEN ?? '';
  const accountId = env.CF_ACCOUNT_ID ?? '';
  if (token === '' || accountId === '') return null;
  return new WorkersLogsReader(accountId, token);
}
