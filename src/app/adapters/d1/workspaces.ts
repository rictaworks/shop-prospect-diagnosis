// Repository adapter for users, workspaces, memberships, sender profiles and service offerings
// (requirements 2, 4.6, 11.4, 12). Every query binds its values as parameters.
import type { Instant, SenderProfile, ServiceCatalog, ServiceOffering } from '../../../core/types';
import { type D1Like, assertJstInstant, axisFromDb, axisToDb } from './database';

export interface WorkspaceRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: Instant;
}

export interface UserRecord {
  readonly sub: string;
  readonly displayName: string;
}

export type MembershipRole = 'Owner' | 'Rep';

export interface MembershipRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly userSub: string;
  readonly role: MembershipRole;
  readonly joinedAt: Instant;
  readonly leftAt: Instant | null;
}

interface WorkspaceRow {
  id: string;
  name: string;
  created_at: string;
}
interface UserRow {
  sub: string;
  display_name: string;
}
interface MembershipRow {
  id: string;
  workspace_id: string;
  user_sub: string;
  role: MembershipRole;
  joined_at: string;
  left_at: string | null;
}
interface SenderRow {
  business_name: string;
  address_or_url: string;
  contact_url: string;
}
interface OfferingRow {
  id: string;
  axis: string;
  priority: number;
  description: string | null;
}

export class D1WorkspaceRepository {
  constructor(private readonly db: D1Like) {}

  async createWorkspace(workspace: WorkspaceRecord): Promise<void> {
    await this.db
      .prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)')
      .bind(workspace.id, workspace.name, assertJstInstant(workspace.createdAt, 'createdAt'))
      .run();
  }

  async getWorkspace(id: string): Promise<WorkspaceRecord | null> {
    const row = await this.db
      .prepare('SELECT id, name, created_at FROM workspaces WHERE id = ?')
      .bind(id)
      .first<WorkspaceRow>();
    return row === null ? null : { id: row.id, name: row.name, createdAt: row.created_at };
  }

  async upsertUser(user: UserRecord): Promise<void> {
    await this.db
      .prepare(
        'INSERT INTO users (sub, display_name) VALUES (?, ?) ON CONFLICT (sub) DO UPDATE SET display_name = excluded.display_name',
      )
      .bind(user.sub, user.displayName)
      .run();
  }

  async getUser(sub: string): Promise<UserRecord | null> {
    const row = await this.db.prepare('SELECT sub, display_name FROM users WHERE sub = ?').bind(sub).first<UserRow>();
    return row === null ? null : { sub: row.sub, displayName: row.display_name };
  }

  async addMembership(membership: Omit<MembershipRecord, 'leftAt'>): Promise<void> {
    await this.db
      .prepare('INSERT INTO memberships (id, workspace_id, user_sub, role, joined_at) VALUES (?, ?, ?, ?, ?)')
      .bind(
        membership.id,
        membership.workspaceId,
        membership.userSub,
        membership.role,
        assertJstInstant(membership.joinedAt, 'joinedAt'),
      )
      .run();
  }

  /** Sets left_at on the active membership only. A rejoin is a new membership row. */
  async leaveWorkspace(workspaceId: string, userSub: string, leftAt: Instant): Promise<void> {
    await this.db
      .prepare('UPDATE memberships SET left_at = ? WHERE workspace_id = ? AND user_sub = ? AND left_at IS NULL')
      .bind(assertJstInstant(leftAt, 'leftAt'), workspaceId, userSub)
      .run();
  }

  /** User subs of the active Owners of a workspace, in join order. */
  async listOwnerSubs(workspaceId: string): Promise<string[]> {
    const { results } = await this.db
      .prepare(
        "SELECT user_sub FROM memberships WHERE workspace_id = ? AND role = 'Owner' AND left_at IS NULL ORDER BY joined_at, id",
      )
      .bind(workspaceId)
      .all<{ user_sub: string }>();
    return results.map((row) => row.user_sub);
  }

  async listActiveMemberships(userSub: string): Promise<MembershipRecord[]> {
    const { results } = await this.db
      .prepare(
        'SELECT id, workspace_id, user_sub, role, joined_at, left_at FROM memberships WHERE user_sub = ? AND left_at IS NULL ORDER BY joined_at',
      )
      .bind(userSub)
      .all<MembershipRow>();
    return results.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      userSub: row.user_sub,
      role: row.role,
      joinedAt: row.joined_at,
      leftAt: row.left_at,
    }));
  }

  async upsertSenderProfile(workspaceId: string, profile: SenderProfile): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO sender_profiles (workspace_id, business_name, address_or_url, contact_url) VALUES (?, ?, ?, ?)
         ON CONFLICT (workspace_id) DO UPDATE SET
           business_name = excluded.business_name,
           address_or_url = excluded.address_or_url,
           contact_url = excluded.contact_url`,
      )
      .bind(workspaceId, profile.businessName, profile.addressOrSourceUrl, profile.contactUrl)
      .run();
  }

  async getSenderProfile(workspaceId: string): Promise<SenderProfile | null> {
    const row = await this.db
      .prepare('SELECT business_name, address_or_url, contact_url FROM sender_profiles WHERE workspace_id = ?')
      .bind(workspaceId)
      .first<SenderRow>();
    return row === null
      ? null
      : { businessName: row.business_name, addressOrSourceUrl: row.address_or_url, contactUrl: row.contact_url };
  }

  /** One offering per axis in a workspace (UNIQUE (workspace_id, axis)). */
  async upsertServiceOffering(workspaceId: string, offering: ServiceOffering): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO service_offerings (id, workspace_id, axis, priority, description) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, axis) DO UPDATE SET
           id = excluded.id,
           priority = excluded.priority,
           description = excluded.description`,
      )
      .bind(offering.id, workspaceId, axisToDb(offering.axis), offering.priority, offering.description)
      .run();
  }

  async listServiceOfferings(workspaceId: string): Promise<ServiceCatalog> {
    const { results } = await this.db
      .prepare('SELECT id, axis, priority, description FROM service_offerings WHERE workspace_id = ? ORDER BY priority')
      .bind(workspaceId)
      .all<OfferingRow>();
    return results.map((row) => ({
      id: row.id,
      axis: axisFromDb(row.axis),
      priority: row.priority,
      description: row.description ?? '',
    }));
  }
}
