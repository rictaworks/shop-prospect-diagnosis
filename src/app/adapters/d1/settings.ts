// D1 access for the Settings screen: service definition, banned phrases and the draft invalidation
// that follows a service change (requirements 4.5, 5.3, 11.5). Every value is bound.
import type { Axis, Instant, ServiceOffering } from '../../../core/types';
import { type D1Like, type D1Statement, assertJstInstant, axisToDb } from './database';

export class D1SettingsRepository {
  constructor(private readonly db: D1Like) {}

  async listCustomBannedPhrases(workspaceId: string): Promise<string[]> {
    const { results } = await this.db
      .prepare('SELECT phrase FROM workspace_banned_phrases WHERE workspace_id = ? ORDER BY created_at, phrase')
      .bind(workspaceId)
      .all<{ phrase: string }>();
    return results.map((row) => row.phrase);
  }

  async addCustomBannedPhrase(input: {
    workspaceId: string;
    phrase: string;
    createdBy: string;
    createdAt: Instant;
  }): Promise<void> {
    await this.db
      .prepare('INSERT INTO workspace_banned_phrases (workspace_id, phrase, created_by, created_at) VALUES (?, ?, ?, ?)')
      .bind(input.workspaceId, input.phrase, input.createdBy, assertJstInstant(input.createdAt, 'createdAt'))
      .run();
  }

  /** Enabled axes are upserted and disabled axes are removed, in one batch. */
  async replaceServiceDefinition(
    workspaceId: string,
    enabled: readonly ServiceOffering[],
    disabled: readonly Axis[],
  ): Promise<void> {
    const statements: D1Statement[] = [];
    for (const offering of enabled) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (workspace_id, axis) DO UPDATE SET
               priority = excluded.priority,
               description = excluded.description`,
          )
          .bind(offering.id, workspaceId, axisToDb(offering.axis), offering.priority, offering.description),
      );
    }
    for (const axis of disabled) {
      statements.push(
        this.db
          .prepare('DELETE FROM service_offerings WHERE workspace_id = ? AND axis = ?')
          .bind(workspaceId, axisToDb(axis)),
      );
    }
    if (statements.length > 0) await this.db.batch(statements);
  }

  /** A changed service definition voids unsent drafts of the workspace (4.5). Rows are kept; sent drafts are untouched. */
  async voidUnsentDrafts(workspaceId: string): Promise<void> {
    await this.db
      .prepare(
        "UPDATE drafts SET status = 'voided' WHERE sent_at IS NULL AND status = 'active' AND lead_id IN (SELECT id FROM leads WHERE workspace_id = ?)",
      )
      .bind(workspaceId)
      .run();
  }
}
