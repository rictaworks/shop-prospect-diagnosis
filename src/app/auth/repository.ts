// D1 access for sign-in, workspaces, memberships and invitations (requirements 2, 11.4, 12).
// Existing tables go through D1WorkspaceRepository; invitations are SQL here. Every value is bound.
import type { D1Like } from '../adapters/d1/database';
import { D1WorkspaceRepository, type MembershipRole } from '../adapters/d1/workspaces';

export type InvitationRecord = {
  id: string;
  workspaceId: string;
  tokenHash: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedBy: string | null;
};

export type MemberRow = { sub: string; displayName: string; role: MembershipRole; joinedAt: string };

export class AuthRepository {
  private readonly workspaces: D1WorkspaceRepository;

  constructor(private readonly db: D1Like) {
    this.workspaces = new D1WorkspaceRepository(db);
  }

  upsertUser(sub: string, displayName: string): Promise<void> {
    return this.workspaces.upsertUser({ sub, displayName });
  }

  getWorkspace(id: string) {
    return this.workspaces.getWorkspace(id);
  }

  /** Creates the workspace and its Owner membership in one batch. */
  async createWorkspaceWithOwner(input: {
    workspaceId: string;
    name: string;
    membershipId: string;
    ownerSub: string;
    nowJst: string;
  }): Promise<void> {
    await this.db.batch([
      this.db
        .prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)')
        .bind(input.workspaceId, input.name, input.nowJst),
      this.db
        .prepare("INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, 'Owner', ?)")
        .bind(input.membershipId, input.workspaceId, input.ownerSub, input.nowJst),
    ]);
  }

  async listUserWorkspaces(sub: string): Promise<{ id: string; name: string; role: MembershipRole }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT w.id AS id, w.name AS name, m.role AS role
           FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
          WHERE m.user_sub = ? AND m.left_at IS NULL
          ORDER BY w.created_at, w.id`,
      )
      .bind(sub)
      .all<{ id: string; name: string; role: MembershipRole }>();
    return results;
  }

  getUser(sub: string) {
    return this.workspaces.getUser(sub);
  }

  async getActiveMembership(workspaceId: string, sub: string): Promise<{ role: MembershipRole } | null> {
    return this.db
      .prepare('SELECT role FROM memberships WHERE workspace_id = ? AND user_sub = ? AND left_at IS NULL')
      .bind(workspaceId, sub)
      .first<{ role: MembershipRole }>();
  }

  async listActiveMembers(workspaceId: string): Promise<MemberRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT m.user_sub AS sub, u.display_name AS displayName, m.role AS role, m.joined_at AS joinedAt
           FROM memberships m JOIN users u ON u.sub = m.user_sub
          WHERE m.workspace_id = ? AND m.left_at IS NULL
          ORDER BY m.joined_at, m.user_sub`,
      )
      .bind(workspaceId)
      .all<MemberRow>();
    return results;
  }

  /** Sets left_at on the active membership only (requirements 2: Owner removes a member). */
  async leaveWorkspace(workspaceId: string, sub: string, leftAt: string): Promise<void> {
    await this.db
      .prepare('UPDATE memberships SET left_at = ? WHERE workspace_id = ? AND user_sub = ? AND left_at IS NULL')
      .bind(leftAt, workspaceId, sub)
      .run();
  }

  async createInvitation(invitation: InvitationRecord): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO invitations (id, workspace_id, role, token_hash, created_by, created_at, expires_at) VALUES (?, ?, 'Rep', ?, ?, ?, ?)",
      )
      .bind(
        invitation.id,
        invitation.workspaceId,
        invitation.tokenHash,
        invitation.createdBy,
        invitation.createdAt,
        invitation.expiresAt,
      )
      .run();
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<(InvitationRecord & { role: string }) | null> {
    const row = await this.db
      .prepare(
        `SELECT id, workspace_id AS workspaceId, token_hash AS tokenHash, created_by AS createdBy,
                created_at AS createdAt, expires_at AS expiresAt, used_at AS usedAt, used_by AS usedBy, role
           FROM invitations WHERE token_hash = ?`,
      )
      .bind(tokenHash)
      .first<InvitationRecord & { role: string }>();
    return row;
  }

  /**
   * Single-use accept in one batch: the first statement claims the invitation only while it is unused and
   * unexpired; the second adds the membership only if this user holds the claim. Returns true when the
   * user is now an active member of the invitation's workspace.
   */
  async acceptInvitation(input: {
    tokenHash: string;
    userSub: string;
    membershipId: string;
    nowJst: string;
  }): Promise<boolean> {
    await this.db.batch([
      this.db
        .prepare(
          'UPDATE invitations SET used_at = ?, used_by = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
        )
        .bind(input.nowJst, input.userSub, input.tokenHash, input.nowJst),
      this.db
        .prepare(
          `INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at)
           SELECT ?, workspace_id, ?, role, ? FROM invitations
            WHERE token_hash = ? AND used_by = ? AND used_at = ?`,
        )
        .bind(input.membershipId, input.userSub, input.nowJst, input.tokenHash, input.userSub, input.nowJst),
    ]);
    const row = await this.db
      .prepare(
        `SELECT m.id AS id FROM memberships m JOIN invitations i ON i.workspace_id = m.workspace_id
          WHERE i.token_hash = ? AND m.user_sub = ? AND m.id = ?`,
      )
      .bind(input.tokenHash, input.userSub, input.membershipId)
      .first<{ id: string }>();
    return row !== null;
  }
}
