import type { FC } from 'hono/jsx';
import type { Shell } from './render';
import { AppPage } from './render';

// Generic message page for refused or failed requests. Copy is passed in already translated.
export const StatusPage: FC<{ shell: Shell; title: string; body: string; actionHref: string; actionLabel: string }> = ({
  shell,
  title,
  body,
  actionHref,
  actionLabel,
}) => (
  <AppPage title={title} shell={shell}>
    <section class="error-page">
      <h1>{title}</h1>
      <p>{body}</p>
      <a class="button" href={actionHref}>
        {actionLabel}
      </a>
    </section>
  </AppPage>
);
