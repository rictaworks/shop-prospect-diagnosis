// Stop audit (requirements 6.3, 10, 14.3): the stop ledger (opt_outs) by source, per JST day.
// Only counts and times are read. Tokens, reply bodies, contact details and store URLs are not selected.
import { Hono } from 'hono';
import type { AdminContext } from '../env';
import { stopsPage } from '../views/stops';

export const STOP_SOURCES = ['opt_out_page', 'reply'] as const;
export type StopSource = (typeof STOP_SOURCES)[number];

export interface StopAuditRow {
  readonly day: string;
  readonly source: string;
  readonly count: number;
  readonly firstAt: string;
  readonly lastAt: string;
}

export interface StopAuditDay {
  readonly day: string;
  readonly source: StopSource;
  readonly count: number;
  readonly firstAt: string;
  readonly lastAt: string;
}

export interface StopAuditSummary {
  readonly totalsBySource: Readonly<Record<StopSource, number>>;
  readonly days: readonly StopAuditDay[];
}

function isStopSource(value: string): value is StopSource {
  return (STOP_SOURCES as readonly string[]).includes(value);
}

/** Totals per source and the daily rows. An unknown source is an explicit error. */
export function summarizeStopRows(rows: readonly StopAuditRow[]): StopAuditSummary {
  const totalsBySource: Record<StopSource, number> = { opt_out_page: 0, reply: 0 };
  const days: StopAuditDay[] = rows.map((row) => {
    if (!isStopSource(row.source)) throw new Error('stop_source_unknown');
    totalsBySource[row.source] += row.count;
    return { day: row.day, source: row.source, count: row.count, firstAt: row.firstAt, lastAt: row.lastAt };
  });
  return { totalsBySource, days };
}

const STOP_AUDIT_SQL = `
  SELECT substr(created_at, 1, 10) AS day,
         source,
         COUNT(*) AS count,
         MIN(created_at) AS firstAt,
         MAX(created_at) AS lastAt
  FROM opt_outs
  GROUP BY day, source
  ORDER BY day DESC, source ASC`;

export async function loadStopRows(db: D1Database): Promise<StopAuditRow[]> {
  const result = await db.prepare(STOP_AUDIT_SQL).all<StopAuditRow>();
  return [...result.results];
}

export function createStopRoutes(): Hono<AdminContext> {
  const routes = new Hono<AdminContext>();
  routes.get('/stops', async (c) => {
    const summary = summarizeStopRows(await loadStopRows(c.env.DB));
    return c.html(stopsPage(summary));
  });
  return routes;
}
