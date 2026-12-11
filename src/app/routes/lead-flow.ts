// Shared guards of the lead detail actions (reply classification, stop, meeting records). Every action runs
// in this order: same-origin header (403), membership and lead (404, a Rep sees only own leads), Rep role (403).
// An Owner reads the lead and never changes it. Failures are explicit pages or JSON; nothing is skipped quietly.
import type { Context } from 'hono';
import { LeadTransitionError } from '../../core/lead-state';
import type { Lead, LeadState } from '../../core/types';
import type { AuthEnvironment } from '../auth/bindings';
import { isSameOriginRequest } from '../auth/csrf';
import type { CurrentUser } from '../env';
import { htmlDocument, type Shell } from '../views/render';
import { currentUser, shellOf } from './shared';
import { errorResponse, type ErrorKind } from './leads';
import { type Access, resolveAccess } from './lead-detail';

export interface RepAction {
  readonly user: CurrentUser;
  readonly shell: Shell;
  readonly workspaceId: string;
  readonly access: Access;
}

/** The JSON endpoints answer with a status word and the same HTTP codes as the pages. */
export type Failure = (kind: ErrorKind) => Response;

export function pageFailure(c: Context<AuthEnvironment>, shell: Shell): Failure {
  return (kind) => errorResponse(c, shell, kind) as unknown as Response;
}

const JSON_STATUS: Readonly<Record<ErrorKind, 400 | 403 | 404 | 409>> = {
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
};

export function jsonFailure(c: Context<AuthEnvironment>): Failure {
  return (kind) => c.json({ status: kind }, JSON_STATUS[kind]);
}

/** The guards' result for a JSON endpoint: no page shell, so no page-link setting is read. */
export interface JsonRepAction {
  readonly user: CurrentUser;
  readonly workspaceId: string;
  readonly access: Access;
}

async function guardRep(c: Context<AuthEnvironment>, failure: Failure): Promise<JsonRepAction | Response> {
  const user = currentUser(c);
  if (!isSameOriginRequest(c.req.raw)) return failure('forbidden');
  const workspaceId = c.req.param('id') ?? '';
  const access = await resolveAccess(c, workspaceId, c.req.param('leadId') ?? '', user.sub);
  if (access === null) return failure('notFound');
  if (access.role !== 'Rep') return failure('forbidden');
  return { user, workspaceId, access };
}

/** Runs the guards for a JSON endpoint. Returns the acting Rep's context, or the JSON failure to send. */
export function guardRepActionJson(c: Context<AuthEnvironment>): Promise<JsonRepAction | Response> {
  return guardRep(c, jsonFailure(c));
}

/** Runs the guards for a page. Returns the acting Rep's context, or the failure page to send. */
export async function guardRepAction(
  c: Context<AuthEnvironment>,
  fail: (shell: Shell) => Failure,
): Promise<RepAction | Response> {
  const shell = shellOf(c, currentUser(c));
  const guarded = await guardRep(c, fail(shell));
  if (guarded instanceof Response) return guarded;
  return { ...guarded, shell };
}

export function allows(states: readonly LeadState[], lead: Lead): boolean {
  return states.includes(lead.state);
}

/** Maps a rejected transition to a page: a bad date is a bad request, any other rejection is a conflict. */
export function transitionFailure(error: unknown, failure: Failure): Response {
  if (error instanceof LeadTransitionError) return failure(error.code === 'invalid_date' ? 'badRequest' : 'conflict');
  throw error;
}

export function detailUrl(workspaceId: string, leadId: string, notice: string): string {
  return `/workspaces/${workspaceId}/leads/${leadId}?notice=${notice}`;
}

export { htmlDocument };
