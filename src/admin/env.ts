import type { AccessEnv } from './access';

/** Bindings of the admin Worker (wrangler.admin.toml plus the Access settings). */
export interface AdminEnv extends AccessEnv {
  readonly DB: D1Database;
  /** Admin-only secret: read-only Workers Observability permission. */
  readonly CF_OBSERVABILITY_API_TOKEN?: string;
  readonly CF_ACCOUNT_ID?: string;
}

export type AdminContext = {
  Bindings: AdminEnv;
  Variables: { requestId: string };
};
