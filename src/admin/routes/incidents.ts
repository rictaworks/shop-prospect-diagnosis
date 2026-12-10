// Incident lookup (requirements 11.1): structured-log summary by request ID and recent error counts.
// Only whitelisted log fields are kept. Free text, keys and reply bodies are dropped here, before any view.
import { Hono } from 'hono';
import type { AdminContext, AdminEnv } from '../env';
import { incidentsPage } from '../views/incidents';

export const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/** One structured log line as the log store returns it. Extra keys are ignored. */
export interface LogEntry {
  readonly requestId: string;
  readonly ts: string;
  readonly level: string;
  readonly event: string;
  readonly method?: string;
  readonly path?: string;
  readonly code?: string;
  readonly status?: number;
  readonly durationMs?: number;
}

export interface LogTimelineItem {
  readonly ts: string;
  readonly level: string;
  readonly event: string;
  readonly method?: string;
  readonly path?: string;
  readonly code?: string;
  readonly status?: number;
  readonly durationMs?: number;
}

export interface LogSummary {
  readonly count: number;
  readonly levels: Readonly<Record<string, number>>;
  readonly codes: Readonly<Record<string, number>>;
  /** Entries with no code. They are counted, never dropped, so an error is not shown as "no errors". */
  readonly uncoded: number;
  readonly timeline: readonly LogTimelineItem[];
}

/** Port to the structured-log store. Implementations must not return reply bodies or keys. */
export interface LogReader {
  findByRequestId(requestId: string): Promise<readonly LogEntry[]>;
  recentErrors(): Promise<readonly LogEntry[]>;
}

export type LogReaderResolver = (env: AdminEnv) => LogReader | null;

function pick(entry: LogEntry): LogTimelineItem {
  return {
    ts: entry.ts,
    level: entry.level,
    event: entry.event,
    ...(entry.method === undefined ? {} : { method: entry.method }),
    ...(entry.path === undefined ? {} : { path: entry.path }),
    ...(entry.code === undefined ? {} : { code: entry.code }),
    ...(entry.status === undefined ? {} : { status: entry.status }),
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
  };
}

export function summarizeLogEntries(entries: readonly LogEntry[]): LogSummary {
  const levels: Record<string, number> = {};
  const codes: Record<string, number> = {};
  let uncoded = 0;
  for (const entry of entries) {
    levels[entry.level] = (levels[entry.level] ?? 0) + 1;
    if (entry.code === undefined) {
      uncoded += 1;
    } else {
      codes[entry.code] = (codes[entry.code] ?? 0) + 1;
    }
  }
  return { count: entries.length, levels, codes, uncoded, timeline: entries.map(pick) };
}

export function createIncidentRoutes(resolveLogReader: LogReaderResolver): Hono<AdminContext> {
  const routes = new Hono<AdminContext>();
  routes.get('/incidents', async (c) => {
    const requestId = c.req.query('requestId');
    if (requestId !== undefined && !REQUEST_ID_PATTERN.test(requestId)) {
      return c.text('request_id_invalid', 400);
    }
    const reader = resolveLogReader(c.env);
    if (reader === null) return c.text('log_source_not_configured', 503);
    const timeline = requestId === undefined ? undefined : summarizeLogEntries(await reader.findByRequestId(requestId));
    const recent = summarizeLogEntries(await reader.recentErrors());

    return c.html(incidentsPage({ requestId, timeline, recent }));
  });
  return routes;
}
