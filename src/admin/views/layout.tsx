import type { FC } from 'hono/jsx';
import { t } from './i18n';

export const Layout: FC<{ title: string; children?: unknown }> = ({ title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>{`${title} | ${t('app.name')}`}</title>
    </head>
    <body>
      <header>
        <h1>{t('app.name')}</h1>
        <nav>
          <a href="/stops">{t('nav.stops')}</a> <a href="/incidents">{t('nav.incidents')}</a>
        </nav>
      </header>
      <main>{children}</main>
      <footer>
        <p>{t('footer.readOnly')}</p>
      </footer>
    </body>
  </html>
);
