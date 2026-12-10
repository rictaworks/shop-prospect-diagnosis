import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import type { AppEnvironment } from '../../src/app/env';
import { createLeadRoutes } from '../../src/app/routes/leads';
import { REP_A, W1, createFixture, cookieFor, type Fixture } from './lead-flow-harness';
import { ORIGIN, createTestApp } from './auth/harness';

// Requirements 11.6 (measurement): a registered lead is recorded as 'registered' so the funnel can count it.

const NOW = new Date('2026-12-10T09:00:00+09:00');

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => {
  fx.db.close();
});

function app(): Hono<AppEnvironment> {
  const deps = { fetch: (() => Promise.reject(new Error('unexpected fetch'))) as never, now: () => NOW };
  const built = createTestApp(deps);
  built.route('/', createLeadRoutes(deps));
  return built;
}

async function register(tradeName: string): Promise<Response> {
  const body = new URLSearchParams({
    ownSiteUrl: 'https://new-salon.example/',
    mapsUrl: '',
    tradeName,
    industry: 'hair_salon',
    municipality: 'Setagaya',
  }).toString();
  return app().request(
    `/workspaces/${W1}/leads/new`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: ORIGIN,
        cookie: await cookieFor(REP_A),
      },
      body,
    },
    fx.env,
  );
}

describe('registration measurement (requirements 11.6)', () => {
  it('a registered lead records a registered event for that lead, with no payload', async () => {
    const res = await register('New Salon');
    expect(res.status).toBe(303);
    const rows = fx.db.prepare('SELECT lead_id, name, payload FROM metric_events').all() as {
      lead_id: string;
      name: string;
      payload: string;
    }[];
    expect(rows.map((r) => ({ name: r.name, payload: r.payload }))).toEqual([{ name: 'registered', payload: '{}' }]);
    const [row] = rows;
    const lead = fx.db.prepare('SELECT id FROM leads WHERE id = ?').get(row?.lead_id ?? '');
    expect(lead).toBeDefined();
  });

  it('a refused registration (duplicate lock) records no registered event', async () => {
    await register('New Salon');
    const second = await register('New Salon');
    expect(second.status).toBe(409);
    expect(
      (fx.db.prepare("SELECT COUNT(*) AS n FROM metric_events WHERE name = 'registered'").get() as { n: number }).n,
    ).toBe(1);
  });
});
