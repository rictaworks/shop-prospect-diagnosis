// Invitation routes (requirements 2, 11.1). The token is random, single-use and expiring; only its hash is looked up.
// Unknown, used and expired invitations all return the same 404 so they cannot be told apart.
import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireBinding, type AuthEnvironment } from '../auth/bindings';
import { AUTH_CONFIG } from '../auth/config';
import { isSameOriginRequest } from '../auth/csrf';
import { sha256Hex } from '../auth/crypto';
import { evaluateInvitation } from '../auth/invitations';
import { verifyTurnstile } from '../auth/turnstile';
import { htmlDocument } from '../views/render';
import type { Shell } from '../views/render';
import { AlreadyMemberPage, InvitePage } from '../views/invite';
import { StatusPage } from '../views/status';
import {
  type AuthDeps,
  currentUser,
  ensureDevelopmentUser,
  nowJst,
  repositoryFor,
  shellOf,
  sessionWithSidebar,
} from './shared';

const TOKEN_LENGTH = Math.ceil((AUTH_CONFIG.invitation.tokenBytes * 4) / 3);
// The length comes from config and is compared as a number; the character class is a fixed literal, so no RegExp
// is built from a config value.
const TOKEN_CHARS = /^[A-Za-z0-9_-]+$/;

export function isWellFormedToken(token: string): boolean {
  return token.length === TOKEN_LENGTH && TOKEN_CHARS.test(token);
}

function notFound(c: Context<AuthEnvironment>, shell: Shell) {
  const t = c.get('t');
  return htmlDocument(
    c,
    404,
    StatusPage({ shell: shell, title: t('error.notFound.title'), body: t('error.notFound.body'), actionHref: "/workspaces", actionLabel: t('workspaces.title') }),
  );
}

export function createInviteRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps, { keepNext: true });

  router.get('/invite/:token', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const token = c.req.param('token');
    if (!isWellFormedToken(token)) return notFound(c, shell);

    const repo = repositoryFor(c);
    const invitation = await repo.findInvitationByTokenHash(await sha256Hex(token));
    if (invitation === null || evaluateInvitation(invitation, nowJst(deps)) !== 'valid') {
      return notFound(c, shell);
    }
    const workspace = await repo.getWorkspace(invitation.workspaceId);
    if (workspace === null) return notFound(c, shell);

    if ((await repo.getActiveMembership(invitation.workspaceId, user.sub)) !== null) {
      return htmlDocument(
        c,
        200,
        AlreadyMemberPage({ shell: shell, workspaceId: workspace.id, workspaceName: workspace.name }),
      );
    }
    const siteKey = requireBinding(c.env.TURNSTILE_SITE_KEY, 'TURNSTILE_SITE_KEY');
    return htmlDocument(
      c,
      200,
      InvitePage({ shell: shell, workspaceName: workspace.name, token: token, siteKey: siteKey }),
    );
  });

  router.post('/invite/:token/accept', session, async (c) => {
    const t = c.get('t');
    const user = currentUser(c);
    const shell = shellOf(c, user);
    if (!isSameOriginRequest(c.req.raw)) {
      return htmlDocument(
        c,
        403,
        StatusPage({ shell: shell, title: t('status.forbidden.title'), body: t('status.forbidden.body'), actionHref: "/workspaces", actionLabel: t('workspaces.title') }),
      );
    }
    const token = c.req.param('token');
    if (!isWellFormedToken(token)) return notFound(c, shell);

    const repo = repositoryFor(c);
    const tokenHash = await sha256Hex(token);
    const invitation = await repo.findInvitationByTokenHash(tokenHash);
    if (invitation === null || evaluateInvitation(invitation, nowJst(deps)) !== 'valid') {
      return notFound(c, shell);
    }
    if ((await repo.getActiveMembership(invitation.workspaceId, user.sub)) !== null) {
      return htmlDocument(
        c,
        409,
        StatusPage({ shell: shell, title: t('status.conflict.title'), body: t('status.conflict.body'), actionHref: `/workspaces/${invitation.workspaceId}`, actionLabel: t('invite.openWorkspace') }),
      );
    }

    // Turnstile is required on this page (requirements 11.1). A missing token or a failed check is refused.
    const form = await c.req.parseBody();
    const response = typeof form['cf-turnstile-response'] === 'string' ? form['cf-turnstile-response'] : '';
    if (response.length === 0) return htmlDocument(c, 403, TurnstileFailed({ shell: shell }));
    const secret = requireBinding(c.env.TURNSTILE_SECRET_KEY, 'TURNSTILE_SECRET_KEY');
    if (!(await verifyTurnstile({ secret, response, fetch: deps.fetch }))) {
      return htmlDocument(c, 403, TurnstileFailed({ shell: shell }));
    }

    await ensureDevelopmentUser(repo, user);
    const accepted = await repo.acceptInvitation({
      tokenHash,
      userSub: user.sub,
      membershipId: crypto.randomUUID(),
      nowJst: nowJst(deps),
    });
    if (!accepted) return notFound(c, shell);
    return c.redirect(`/workspaces/${invitation.workspaceId}`, 303);
  });

  return router;
}

const TurnstileFailed = ({ shell }: { shell: Shell }) => (
  StatusPage({ shell: shell, title: shell.t('status.forbidden.title'), body: shell.t('invite.turnstileFailed'), actionHref: "/workspaces", actionLabel: shell.t('workspaces.title') })
);
