import type { FC, PropsWithChildren } from 'hono/jsx';
import { raw } from 'hono/html';
import type { CurrentUser } from '../env';
import type { Translate } from '../i18n';

export type LayoutProps = {
  title: string;
  t: Translate;
  user: CurrentUser | null;
  activePath?: string | undefined;
  workspaceId?: string | undefined;
  analyticsToken?: string | undefined;
  nonce?: string | undefined;
};

type NavItem = { href: string; icon: string; labelKey: string; workspaceScoped?: boolean; scopedWhenInWorkspace?: boolean };

// Same order and icons as app-ui/Main.dc.html. Page routes are added by later issues.
const NAV_ITEMS: readonly NavItem[] = [
  { href: '/dashboard', icon: 'fa-table-cells-large', labelKey: 'nav.dashboard', workspaceScoped: true },
  { href: '/leads', icon: 'fa-list-check', labelKey: 'nav.leads', workspaceScoped: true },
  { href: '/weekly-report', icon: 'fa-chart-column', labelKey: 'nav.weeklyReport', workspaceScoped: true },
  { href: '/settings', icon: 'fa-gear', labelKey: 'nav.settings', scopedWhenInWorkspace: true },
];

// Leads live under a workspace. Inside one, the link goes to its list; elsewhere it goes to the
// workspace chooser, because there is no page at a bare /leads.
function navHref(item: NavItem, workspaceId: string | undefined): string {
  // Settings keeps its bare address (it resolves the first workspace) only where no workspace is in context.
  if (item.scopedWhenInWorkspace === true && workspaceId !== undefined) return `/workspaces/${encodeURIComponent(workspaceId)}${item.href}`;
  if (item.workspaceScoped !== true) return item.href;
  return workspaceId === undefined ? '/workspaces' : `/workspaces/${encodeURIComponent(workspaceId)}${item.href}`;
}

// Tokens from app-ui/README.md. Font names are escaped (Noto\ Sans\ JP) so the
// stylesheet has no multi-word text, which keeps it clear of the hardcoded-text convention.
const STYLES = `
:root { --navy: #0a1628; --navy-2: #122245; --navy-3: #0d1f3c; --navy-line: #1d3460; --light: #f5f7fa; --card: #ffffff; --border: #dde3ec; --accent: #f47c20; --muted: #4a5b78; --nav-text: #c8d4e8; --nav-dim: #7a90b0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Noto\\ Sans\\ JP, sans-serif; color: var(--navy); background: var(--light); line-height: 1.6; }
a { color: inherit; }
.app-shell { display: flex; flex-wrap: wrap; min-height: 100vh; }
.sidebar { flex: 1 1 220px; max-width: 260px; background: var(--navy); padding: 24px 16px; display: flex; flex-direction: column; gap: 4px; }
.brand { font-family: Barlow, sans-serif; font-weight: 800; font-size: 18px; color: #fff; letter-spacing: .02em; padding: 0 8px 16px; }
.nav-link { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-radius: 6px; color: var(--nav-text); text-decoration: none; font-size: 14px; min-height: 44px; }
.nav-link:hover { background: var(--navy-2); color: #fff; }
.nav-link[aria-current="page"] { background: var(--navy-2); color: #fff; box-shadow: inset 3px 0 0 var(--accent); }
.nav-link i { width: 18px; text-align: center; }
.sidebar-footer { margin-top: auto; padding: 16px 8px 0; border-top: 1px solid var(--navy-line); font-size: 13px; color: var(--nav-text); }
.signout-form { margin: 8px 0 0; }
.signout-button { width: 100%; border: 0; background: transparent; font: inherit; font-size: 14px; cursor: pointer; }
.content { flex: 999 1 480px; padding: 32px; min-width: 0; }
h1 { margin: 0 0 16px; font-family: Barlow, sans-serif; font-weight: 800; font-size: 32px; line-height: 1.2; }
.underline { width: 50px; height: 3px; background: var(--accent); margin-bottom: 24px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 24px; }
.error-page { max-width: 560px; margin: 48px auto; text-align: center; }
.error-page .icon { font-size: 48px; color: var(--accent); margin-bottom: 16px; }
.error-page p { color: var(--muted); }
.request-id { font-size: 13px; }
.button { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: 6px; background: var(--accent); color: var(--navy); font-weight: 700; font-size: 14px; text-decoration: none; }
@media (max-width: 720px) { .sidebar { max-width: none; } .content { padding: 20px; } }
`;

const FONT_STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Barlow:wght@600;700;800&family=Noto+Sans+JP:wght@400;500;700&display=swap';

// Pinned version with its SRI hash (sha512 from the cdnjs API). Update both together.
const FONT_AWESOME_URL = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css';
const FONT_AWESOME_INTEGRITY =
  'sha512-SnH5WK+bZxgPHs44uWIX+LLJAJ9/2PkPKZ5QiAj6Ta86w+fsb2TkcmfRyVX3pBnMFcV7oQPJkl9QevSCWr3W6A==';

// Cloudflare Web Analytics beacon. The token is validated by resolveAnalyticsToken before it gets here.
const BeaconScript: FC<{ token: string }> = ({ token }) => (
  <script
    defer
    src="https://static.cloudflareinsights.com/beacon.min.js"
    data-cf-beacon={JSON.stringify({ token })}
  ></script>
);

export const Layout: FC<PropsWithChildren<LayoutProps>> = ({
  title,
  t,
  user,
  activePath,
  workspaceId,
  analyticsToken,
  nonce,
  children,
}) => (
  <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>
        {title} - {t('app.name')}
      </title>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
      <link href={FONT_STYLESHEET} rel="stylesheet" />
      <link
        rel="stylesheet"
        href={FONT_AWESOME_URL}
        integrity={FONT_AWESOME_INTEGRITY}
        crossorigin="anonymous"
      />
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: STYLES }} />
      {analyticsToken !== undefined ? <BeaconScript token={analyticsToken} /> : null}
    </head>
    <body>
      <div class="app-shell">
        <nav aria-label={t('nav.label')} class="sidebar">
          <div class="brand">{t('app.name')}</div>
          {NAV_ITEMS.map((item) => (
            <a href={navHref(item, workspaceId)} class="nav-link" aria-current={item.href === activePath ? 'page' : undefined}>
              <i class={['fa-solid', item.icon].join(' ')} aria-hidden="true"></i>
              {t(item.labelKey)}
            </a>
          ))}
          <div class="sidebar-footer">
            {user?.isDevelopment === true && user.displayNameKey !== undefined ? <div>{t(user.displayNameKey)}</div> : null}
            {user !== null ? (
              <form method="post" action="/logout" class="signout-form">
                <button type="submit" class={['nav-link', 'signout-button'].join(' ')}>
                  <i class={['fa-solid', 'fa-right-from-bracket'].join(' ')} aria-hidden="true"></i>
                  {t('nav.signOut')}
                </button>
              </form>
            ) : null}
          </div>
        </nav>
        <main class="content">{children}</main>
      </div>
    </body>
  </html>
);

export { raw };
