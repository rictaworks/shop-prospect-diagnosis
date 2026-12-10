import type { FC } from 'hono/jsx';
import { AUTH_CONFIG } from '../auth/config';
import type { Shell } from './render';
import { AppPage, classes } from './render';

// Invitation acceptance page (requirements 2, 11.1). Turnstile is required before the accept button works.
export const InvitePage: FC<{ shell: Shell; workspaceName: string; token: string; siteKey: string }> = ({
  shell,
  workspaceName,
  token,
  siteKey,
}) => {
  const t = shell.t;
  return (
    <AppPage title={t('invite.title')} shell={shell}>
      <section class={classes('card', 'stack')}>
        <h1>{t('invite.heading')}</h1>
        <div class="underline"></div>
        <p>
          {t('invite.body')} <strong>{workspaceName}</strong>
        </p>
        <form method="post" action={`/invite/${token}/accept`} class="stack">
          <div class="cf-turnstile" data-sitekey={siteKey}></div>
          <div>
            <button type="submit" class="button">
              {t('invite.button')}
            </button>
          </div>
        </form>
      </section>
      <script src={AUTH_CONFIG.turnstile.scriptUrl} async defer></script>
    </AppPage>
  );
};

export const AlreadyMemberPage: FC<{ shell: Shell; workspaceId: string; workspaceName: string }> = ({
  shell,
  workspaceId,
  workspaceName,
}) => {
  const t = shell.t;
  return (
    <AppPage title={t('invite.title')} shell={shell}>
      <section class={classes('card', 'stack')}>
        <h1>{workspaceName}</h1>
        <div class="underline"></div>
        <p>{t('invite.alreadyMember')}</p>
        <div>
          <a class="button" href={`/workspaces/${workspaceId}`}>
            {t('invite.openWorkspace')}
          </a>
        </div>
      </section>
    </AppPage>
  );
};
