import { describe, expect, it } from 'vitest';
import type { D1Like, D1Statement } from '../../../../src/app/adapters/d1/database';
import { D1DashboardRepository } from '../../../../src/app/adapters/d1/dashboard';

// No fallbacks (CLAUDE.md 1): a COUNT(*) query always returns one row, so a missing row is a broken
// database answer and must surface as an error, never as a silent zero.

function emptyD1(): D1Like {
  const statement: D1Statement = {
    bind: () => statement,
    first: async <T>() => null as T | null,
    all: async <T>() => ({ results: [] as T[] }),
    run: async () => ({}),
  };
  return { prepare: () => statement, batch: async () => [] };
}

describe('D1DashboardRepository: a missing COUNT row is an error', () => {
  const repo = new D1DashboardRepository(emptyD1());

  it('meetingsScheduledBetween throws', async () => {
    await expect(repo.meetingsScheduledBetween('ws', null, '2026-12-07', '2026-12-14')).rejects.toThrow('count_row_missing');
  });

  it('a lead list count throws', async () => {
    await expect(repo.repliesToConfirm('ws', null, 5)).rejects.toThrow('count_row_missing');
  });

  it('the unread notification count throws', async () => {
    await expect(repo.unreadNotifications('ws', 'sub', 5)).rejects.toThrow('count_row_missing');
  });
});
