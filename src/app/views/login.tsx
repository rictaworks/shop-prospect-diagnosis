import type { FC } from 'hono/jsx';
import type { Shell } from './render';
import { AppPage, classes } from './render';

// Sign-in page (requirements 2). The only sign-in control is the Google button; no developer shortcut.
export const LoginPage: FC<{ shell: Shell; failed: boolean; nextPath: string | undefined }> = ({
  shell,
  failed,
  nextPath,
}) => {
  const t = shell.t;
  const href = nextPath === undefined ? '/auth/google' : `/auth/google?next=${encodeURIComponent(nextPath)}`;
  return (
    <AppPage title={t('login.title')} shell={shell}>
      <section class="card">
        <h1>{t('login.heading')}</h1>
        <div class="underline"></div>
        <p>{t('login.body')}</p>
        {failed ? (
          <p class="form-error" role="alert">
            {t('login.failed')}
          </p>
        ) : null}
        <a class="button" href={href}>
          <i class={classes('fa-brands', 'fa-google')} aria-hidden="true"></i>
          {t('login.button')}
        </a>
      </section>
    </AppPage>
  );
};
