// Settings routes (requirements 2, 4.5, 11.3, 11.5). Workspace sections are Owner-only: a non-member gets 404,
// a Rep gets 403 on every write. Every POST checks the same-origin guard first, as the other routes do.
import type { Context } from 'hono';
import { Hono } from 'hono';
import rawBannedPhrases from '../../../config/banned-phrases.json';
import rawRules from '../../../config/rules.json';
import { type Rules, loadBannedPhrases, loadRules } from '../../core/config';
import type { Instant, ServiceOffering } from '../../core/types';
import { D1LeadRepository, D1StoreRepository } from '../adapters/d1/leads';
import type { D1Like } from '../adapters/d1/database';
import { D1SettingsRepository } from '../adapters/d1/settings';
import { D1WorkspaceRepository } from '../adapters/d1/workspaces';
import type { AuthEnvironment } from '../auth/bindings';
import { isSameOriginRequest } from '../auth/csrf';
import { BYOK_CLIENT_SCRIPT } from '../static/byok-client';
import { recalculateServiceFit } from '../settings/service-fit';
import { recordFitJudgement } from '../adapters/d1/metrics';
import { SETTINGS_CONFIG } from '../settings/config';
import {
  parseBannedPhrase,
  parseSenderProfile,
  parseServiceDefinition,
  type FormInput,
  type SettingsLimits,
} from '../settings/validate';
import { htmlDocument } from '../views/render';
import { AiTermsPage, type AiTermsProvider, type SettingsFlash, SettingsPage } from '../views/settings';
import type { Shell } from '../views/render';
import { type AuthDeps, currentUser, nowJst, repositoryFor, shellOf, sessionWithSidebar } from './shared';
import { errorResponse, type ErrorKind } from './workspace';

const rules: Rules = loadRules(rawRules);
const DEFAULT_PHRASES: readonly string[] = Object.values(loadBannedPhrases(rawBannedPhrases)).flat();
const LIMITS: SettingsLimits = SETTINGS_CONFIG;
const FLASHES: readonly SettingsFlash[] = ['service', 'sender', 'phrase'];
const AI_TERMS_PROVIDERS: readonly AiTermsProvider[] = ['gemini', 'jev'];

function flashFrom(value: string | undefined): SettingsFlash | undefined {
  return FLASHES.find((flash) => flash === value);
}

type WriteGuard = { denied: Response } | { workspaceId: string; shell: Shell };

// Same-origin, then membership (404 for a non-member), then Owner (403 for a Rep).
async function ownerWrite(c: Context<AuthEnvironment>): Promise<WriteGuard> {
  const user = currentUser(c);
  const shell = shellOf(c, user);
  const workspaceId = c.req.param('id') ?? '';
  if (!isSameOriginRequest(c.req.raw)) return { denied: await errorResponse(c, shell, 'forbidden') };
  const repo = repositoryFor(c);
  const membership = await repo.getActiveMembership(workspaceId, user.sub);
  const workspace = membership === null ? null : await repo.getWorkspace(workspaceId);
  if (membership === null || workspace === null) return { denied: await errorResponse(c, shell, 'notFound') };
  if (membership.role !== 'Owner') return { denied: await errorResponse(c, shell, 'forbidden') };
  return { workspaceId, shell };
}

async function refused(c: Context<AuthEnvironment>, shell: Shell, kind: ErrorKind): Promise<Response> {
  return await errorResponse(c, shell, kind);
}

export function createSettingsRoutes(deps: AuthDeps): Hono<AuthEnvironment> {
  const router = new Hono<AuthEnvironment>();
  const session = sessionWithSidebar(deps);

  // The browser script for the personal keys. It is public, holds no secret, and makes no network call.
  router.get('/assets/byok-client.js', (c) =>
    c.body(BYOK_CLIENT_SCRIPT, 200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    }),
  );

  // Provider data-use pages (11.3). Any signed-in user may read them; an unknown provider is a 404.
  router.get('/settings/ai-terms/:provider', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const provider = AI_TERMS_PROVIDERS.find((name) => name === c.req.param('provider'));
    if (provider === undefined) return await refused(c, shell, 'notFound');
    return htmlDocument(c, 200, AiTermsPage({ shell, provider }));
  });

  // Opens the first workspace; a user without one goes to the workspace list.
  router.get('/settings', session, async (c) => {
    const user = currentUser(c);
    const workspaces = await repositoryFor(c).listUserWorkspaces(user.sub);
    const first = workspaces[0];
    return c.redirect(first === undefined ? '/workspaces' : `/workspaces/${first.id}/settings`, 303);
  });

  router.get('/workspaces/:id/settings', session, async (c) => {
    const user = currentUser(c);
    const shell = shellOf(c, user);
    const repo = repositoryFor(c);
    const id = c.req.param('id');
    const membership = await repo.getActiveMembership(id, user.sub);
    const workspace = membership === null ? null : await repo.getWorkspace(id);
    if (membership === null || workspace === null) return await refused(c, shell, 'notFound');

    const isOwner = membership.role === 'Owner';
    let owner = null;
    if (isOwner) {
      const db = c.env.DB as unknown as D1Like;
      const workspaces = new D1WorkspaceRepository(db);
      owner = {
        offerings: await workspaces.listServiceOfferings(id),
        sender: await workspaces.getSenderProfile(id),
        customPhrases: await new D1SettingsRepository(db).listCustomBannedPhrases(id),
        members: await repo.listActiveMembers(id),
      };
    }
    return htmlDocument(
      c,
      200,
      SettingsPage({
        shell,
        workspace: { id: workspace.id, name: workspace.name },
        isOwner,
        owner,
        flash: flashFrom(c.req.query('saved')),
        defaultPhrases: DEFAULT_PHRASES,
      }),
    );
  });

  router.post('/workspaces/:id/settings/service', session, async (c) => {
    const guard = await ownerWrite(c);
    if ('denied' in guard) return guard.denied;
    const { workspaceId, shell } = guard;
    const parsed = parseServiceDefinition((await c.req.parseBody()) as FormInput, LIMITS);
    if (!parsed.ok) return refused(c, shell, 'badRequest');

    const db = c.env.DB as unknown as D1Like;
    const workspaces = new D1WorkspaceRepository(db);
    const settings = new D1SettingsRepository(db);
    // Existing offering rows keep their id; a new axis gets a new id.
    const existing = await workspaces.listServiceOfferings(workspaceId);
    const enabled: ServiceOffering[] = parsed.value.enabled.map((entry) => ({
      id: existing.find((row) => row.axis === entry.axis)?.id ?? crypto.randomUUID(),
      axis: entry.axis,
      priority: entry.priority,
      description: entry.description,
    }));
    await settings.replaceServiceDefinition(workspaceId, enabled, parsed.value.disabled);

    // 4.5: unsent drafts are voided first, so a failure in the recalculation cannot leave stale drafts active;
    // then every lead's fit is recalculated with the new catalog.
    await settings.voidUnsentDrafts(workspaceId);
    const catalog = await workspaces.listServiceOfferings(workspaceId);
    await recalculateServiceFit(
      {
        leads: new D1LeadRepository(db),
        stores: new D1StoreRepository(db),
        recordFit: (workspace, leadId, fit, occurredAt) => recordFitJudgement(db, { workspaceId: workspace, leadId, fit, occurredAt }),
      },
      { workspaceId, catalog, rules, createdAt: nowJst(deps) as Instant, newId: () => crypto.randomUUID() },
    );
    return c.redirect(`/workspaces/${workspaceId}/settings?saved=service`, 303);
  });

  router.post('/workspaces/:id/settings/sender', session, async (c) => {
    const guard = await ownerWrite(c);
    if ('denied' in guard) return guard.denied;
    const { workspaceId, shell } = guard;
    const parsed = parseSenderProfile((await c.req.parseBody()) as FormInput, LIMITS);
    if (!parsed.ok) return refused(c, shell, 'badRequest');
    await new D1WorkspaceRepository(c.env.DB as unknown as D1Like).upsertSenderProfile(workspaceId, parsed.value);
    return c.redirect(`/workspaces/${workspaceId}/settings?saved=sender`, 303);
  });

  router.post('/workspaces/:id/settings/banned-phrases', session, async (c) => {
    const guard = await ownerWrite(c);
    if ('denied' in guard) return guard.denied;
    const { workspaceId, shell } = guard;
    const parsed = parseBannedPhrase((await c.req.parseBody()) as FormInput, LIMITS);
    if (!parsed.ok) return refused(c, shell, 'badRequest');

    const db = c.env.DB as unknown as D1Like;
    const settings = new D1SettingsRepository(db);
    const custom = await settings.listCustomBannedPhrases(workspaceId);
    if (DEFAULT_PHRASES.includes(parsed.value) || custom.includes(parsed.value)) {
      return refused(c, shell, 'conflict');
    }
    if (custom.length >= LIMITS.bannedPhrase.maxCustomCount) return refused(c, shell, 'badRequest');
    await settings.addCustomBannedPhrase({
      workspaceId,
      phrase: parsed.value,
      createdBy: currentUser(c).sub,
      createdAt: nowJst(deps) as Instant,
    });
    return c.redirect(`/workspaces/${workspaceId}/settings?saved=phrase`, 303);
  });

  return router;
}
