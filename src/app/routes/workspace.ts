// Workspace routes (requirements 2). Every workspace-scoped route checks membership first: a non-member gets 404,
// so existence is not revealed. Rep actions that need Owner return 403.
import { Hono } from 'hono';
import type { AuthEnvironment } from '../auth/bindings';
import { AUTH_CONFIG } from '../auth/config';
import { isSameOriginRequest } from '../auth/csrf';
import { createInvitationToken, formatJstSeconds, invitationExpiry } from '../auth/invitations';
import { sha256Hex } from '../auth/crypto';
import type { MembershipRole } from '../adapters/d1/workspaces';
import { htmlDocument } from '../views/render';
import { MembersPage, WorkspaceListPage, WorkspacePage } from '../views/workspace';
import { StatusPage } from '../views/status';
import { t } from '../i18n';
import {
  type AuthDeps,
  currentUser,
  ensureDevelopmentUser,
  nowJst,
  repositoryFor,
  shellOf,
  sessionWithSidebar,
} from './shared';
import type { Shell } from '../views/render';
import type { Context } from 'hono';

export type ErrorKind = 'notFound' | 'forbidden' | 'conflict' | 'badRequest';

// Fixed copy for refused requests (no error text or stack is shown).
export function errorResponse(c: Context<AuthEnvironment>, shell: Shell, kind: ErrorKind) {
  const messages: Record<ErrorKind, { status: 400 | 403 | 404 | 409; title: string; body: string }> = {
    notFound: { status: 404, title: t('error.notFound.title'), body: t('error.notFound.body') },
    forbidden: { status: 403, title: t('status.forbidden.title'), body: t('status.forbidden.body') },
    conflict: { status: 409, title: t('status.conflict.title'), body: t('status.conflict.body') },
    badRequest: { status: 400, title: t('status.badRequest.title'), body: t('status.badRequest.body') },
  };
  const message = messages[kind];
  return htmlDocument(
    c,
    message.status,
    StatusPage({ shell: shell, title: message.title, body: message.body, actionHref: "/workspaces", actionLabel: t('workspaces.title') }),
  );
}

export function createWorkspaceRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  router.get('/workspaces', session, async (c) => {
    const user = currentUser(c);
    const repo = repositoryFor(c);
    await ensureDevelopmentUser(repo, user);
    const workspaces = await repo.listUserWorkspaces(user.sub);
    return htmlDocument(c, 200, WorkspaceListPage({ shell: shellOf(c, user), workspaces: workspaces }));
  });

  router.post('/workspaces', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const form = await c.req.parseBody();
    const name = typeof form.name === 'string' ? form.name.trim() : '';
    if (name.length === 0 || name.length > AUTH_CONFIG.workspace.nameMaxLength) {
      return errorResponse(c, shell, 'badRequest');
    }
    const repo = repositoryFor(c);
    await ensureDevelopmentUser(repo, user);
    const workspaceId = crypto.randomUUID();
    await repo.createWorkspaceWithOwner({
      workspaceId,
      name,
      membershipId: crypto.randomUUID(),
      ownerSub: user.sub,
      nowJst: nowJst(deps),
    });
    return c.redirect(`/workspaces/${workspaceId}`, 303);
  });

  // Target of the sidebar selector: members go to that workspace's dashboard; anyone else gets 404 (existence is not revealed).
  router.get('/workspaces/switch', session, async (c) => {
    const user = currentUser(c);
    const target = c.req.query('ws') ?? '';
    const membership = target.length === 0 ? null : await repositoryFor(c).getActiveMembership(target, user.sub);
    if (membership === null) return errorResponse(c, shellOf(c, user), 'notFound');
    return c.redirect(`/workspaces/${encodeURIComponent(target)}/dashboard`, 303);
  });

  router.get('/workspaces/:id', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const repo = repositoryFor(c);
    const id = c.req.param('id');
    const membership = await repo.getActiveMembership(id, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(id);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');
    return htmlDocument(
      c,
      200,
      WorkspacePage({ shell: shell, workspace: { id: workspace.id, name: workspace.name }, role: membership.role }),
    );
  });

  router.get('/workspaces/:id/members', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const repo = repositoryFor(c);
    const id = c.req.param('id');
    const membership = await repo.getActiveMembership(id, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(id);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');
    const members = await repo.listActiveMembers(id);
    return htmlDocument(
      c,
      200,
      MembersPage({ shell: shell, workspace: { id: workspace.id, name: workspace.name }, viewerRole: membership.role, members: members }),
    );
  });

  // Owner only: issues a single-use invitation. The token is shown once; only its hash is stored.
  router.post('/workspaces/:id/invitations', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const repo = repositoryFor(c);
    const id = c.req.param('id');
    const membership = await repo.getActiveMembership(id, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(id);
    if (membership === null || workspace === null) return errorResponse(c, shell, 'notFound');
    if (membership.role !== 'Owner') return errorResponse(c, shell, 'forbidden');

    const token = createInvitationToken();
    const createdAt = deps.now();
    await repo.createInvitation({
      id: crypto.randomUUID(),
      workspaceId: id,
      tokenHash: await sha256Hex(token),
      createdBy: user.sub,
      createdAt: formatJstSeconds(createdAt),
      expiresAt: invitationExpiry(createdAt),
      usedAt: null,
      usedBy: null,
    });
    const members = await repo.listActiveMembers(id);
    return htmlDocument(
      c,
      200,
      MembersPage({ shell: shell, workspace: { id: workspace.id, name: workspace.name }, viewerRole: membership.role, members: members, invitationLink: new URL(`/invite/${token}`, c.req.url).toString() }),
    );
  });

  // Owner only. Sets left_at on an active Rep membership. An Owner cannot be removed here.
  router.post('/workspaces/:id/members/:sub/remove', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) return errorResponse(c, shell, 'forbidden');
    const repo = repositoryFor(c);
    const id = c.req.param('id');
    const membership = await repo.getActiveMembership(id, user.sub);
    if (membership === null) return errorResponse(c, shell, 'notFound');
    if (membership.role !== 'Owner') return errorResponse(c, shell, 'forbidden');

    const target: { role: MembershipRole } | null = await repo.getActiveMembership(id, c.req.param('sub'));
    if (target === null) return errorResponse(c, shell, 'notFound');
    if (target.role === 'Owner') return errorResponse(c, shell, 'conflict');
    await repo.leaveWorkspace(id, c.req.param('sub'), nowJst(deps));
    return c.redirect(`/workspaces/${id}/members`, 303);
  });

  return router;
}
