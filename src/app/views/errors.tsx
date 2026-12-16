import type { FC } from 'hono/jsx';
import type { CurrentUser } from '../env';
import type { Translate } from '../i18n';
import type { Locale } from '../i18n/locale';
import { Layout } from './layout';

export type ErrorKind = 'notFound' | 'internal';

export type ErrorPageProps = {
  kind: ErrorKind;
  t: Translate;
  locale: Locale;
  user: CurrentUser | null;
  requestId: string;
  analyticsToken?: string | undefined;
  nonce?: string | undefined;
};

const ICONS: Record<ErrorKind, string> = {
  notFound: 'fa-circle-question',
  internal: 'fa-triangle-exclamation',
};

// The 500 page shows only fixed copy and the request id. Error messages and stacks are never rendered.
export const ErrorPage: FC<ErrorPageProps> = ({ kind, t, locale, user, requestId, analyticsToken, nonce }) => {
  const titleKey = kind === 'notFound' ? 'error.notFound.title' : 'error.internal.title';
  const bodyKey = kind === 'notFound' ? 'error.notFound.body' : 'error.internal.body';
  const title = t(titleKey);
  return (
    <Layout title={title} t={t} locale={locale} user={user} analyticsToken={analyticsToken} nonce={nonce}>
      <section class="error-page">
        <i class={['fa-solid', ICONS[kind], 'icon'].join(' ')} aria-hidden="true"></i>
        <h1>{title}</h1>
        <p>{t(bodyKey)}</p>
        <p class="request-id">
          {t('error.requestId')}: <code>{requestId}</code>
        </p>
        <a class="button" href="/dashboard">
          {t('error.backHome')}
        </a>
      </section>
    </Layout>
  );
};
