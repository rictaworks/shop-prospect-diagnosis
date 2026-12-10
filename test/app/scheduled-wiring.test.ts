import { describe, expect, it } from 'vitest';
import worker from '../../src/app/index';
import { ScheduledRunError } from '../../src/app/scheduled';

// The Worker's default export exposes `scheduled`, which runs the daily jobs (requirements 11.1).
describe('App Worker scheduled export', () => {
  it('runs the daily handler against the DB binding and keeps the fetch export', async () => {
    const seen: string[] = [];
    const db = {
      prepare(sql: string) {
        seen.push(sql.slice(0, 20));
        const statement = {
          bind: () => statement,
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => ({}),
        };
        return statement;
      },
      batch: async () => [],
    };
    const controller = {
      scheduledTime: Date.parse('2026-12-10T00:05:00+09:00'),
      cron: '5 15 * * *',
      noRetry: () => undefined,
    };

    await worker.scheduled(controller as never, { DB: db, APP_ENV: 'production' } as never);

    expect(seen.length).toBeGreaterThan(0);
    expect(typeof worker.fetch).toBe('function');
  });

  it('fails explicitly when the daily run has a failing job', async () => {
    const db = {
      prepare() {
        throw new Error('simulated D1 failure');
      },
      batch: async () => [],
    };
    const controller = {
      scheduledTime: Date.parse('2026-12-10T00:05:00+09:00'),
      cron: '5 15 * * *',
      noRetry: () => undefined,
    };

    await expect(
      worker.scheduled(controller as never, { DB: db, APP_ENV: 'production' } as never),
    ).rejects.toBeInstanceOf(ScheduledRunError);
  });
});
