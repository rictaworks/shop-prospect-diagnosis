// Signed-out sessions (migration 0012). A session token stays valid until its exp, so sign-out records the
// token's sid here and every authenticated request looks it up. A row is needed only until that exp.
// Errors from D1 are not caught: a failed lookup fails the request and never signs anyone in.
import type { D1Like } from './database';

export class D1RevokedSessions {
  constructor(private readonly db: D1Like) {}

  /** Records the sid until expiresAt and drops the rows whose token has already expired, in one batch. */
  async revoke(sid: string, expiresAt: number, nowSeconds: number): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM revoked_sessions WHERE expires_at <= ?').bind(nowSeconds),
      this.db.prepare('INSERT OR IGNORE INTO revoked_sessions (sid, expires_at) VALUES (?, ?)').bind(sid, expiresAt),
    ]);
  }

  async isRevoked(sid: string): Promise<boolean> {
    const row = await this.db.prepare('SELECT sid FROM revoked_sessions WHERE sid = ?').bind(sid).first<{ sid: string }>();
    return row !== null;
  }
}
