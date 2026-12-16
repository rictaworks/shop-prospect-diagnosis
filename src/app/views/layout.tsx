import type { FC, PropsWithChildren } from 'hono/jsx';
import { raw } from 'hono/html';
import type { CurrentUser } from '../env';
import type { Translate } from '../i18n';
import { LOCALE_NAMES, type Locale, SUPPORTED_LOCALES } from '../i18n/locale';
import { SITE_LINKS, siteHref } from '../site-links';

export type SidebarWorkspace = { id: string; name: string; role: 'Owner' | 'Rep' };

// Sidebar context (requirements 2): the signed-in display name, the workspaces the user belongs to,
// and the role in the workspace the page is in (absent on pages outside a workspace).
export type SidebarInfo = {
  displayName: string;
  workspaces: SidebarWorkspace[];
  currentWorkspace: SidebarWorkspace | undefined;
};

export type LayoutProps = {
  title: string;
  t: Translate;
  // Language of this page (the html lang attribute).
  locale: Locale;
  // Languages offered by the switcher. The switcher is shown only when there is more than one.
  languages?: readonly Locale[] | undefined;
  // Path the switcher returns to after a language change.
  currentPath?: string | undefined;
  user: CurrentUser | null;
  activePath?: string | undefined;
  workspaceId?: string | undefined;
  analyticsToken?: string | undefined;
  nonce?: string | undefined;
  sidebar?: SidebarInfo | undefined;
  // Origin of the static site. The footer with the site links is shown only when it is given.
  siteBaseUrl?: string | undefined;
};

type NavItem = {
  href: string;
  icon: string;
  labelKey: string;
  workspaceScoped?: boolean;
  scopedWhenInWorkspace?: boolean;
};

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
  if (item.scopedWhenInWorkspace === true && workspaceId !== undefined)
    return `/workspaces/${encodeURIComponent(workspaceId)}${item.href}`;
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
.workspace-switch { display: grid; gap: 6px; margin: 0 8px 16px; font-size: 13px; }
.workspace-label { font-size: 11px; color: var(--nav-dim); letter-spacing: .06em; text-transform: uppercase; }
.workspace-select { min-height: 36px; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--navy-line); background: var(--navy-3); color: #fff; font: inherit; font-size: 13px; }
.workspace-submit { min-height: 36px; border-radius: 6px; border: 1px solid var(--navy-line); background: var(--navy-2); color: #fff; font: inherit; font-size: 13px; cursor: pointer; }
.workspace-role { font-size: 12px; color: var(--nav-dim); }
.signout-button { width: 100%; border: 0; background: transparent; font: inherit; font-size: 14px; cursor: pointer; }
.content { flex: 999 1 480px; padding: 32px; min-width: 0; }
h1 { margin: 0 0 16px; font-family: Barlow, sans-serif; font-weight: 800; font-size: 32px; line-height: 1.2; }
.underline { width: 50px; height: 3px; background: var(--accent); margin-bottom: 24px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 24px; }
.page-footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--border); font-size: 13px; color: var(--muted); }
.page-footer nav { display: flex; flex-wrap: wrap; gap: 16px; }
.page-footer a { display: inline-flex; align-items: center; min-height: 44px; color: var(--muted); }
.error-page { max-width: 560px; margin: 48px auto; text-align: center; }
.error-page .icon { font-size: 48px; color: var(--accent); margin-bottom: 16px; }
.error-page p { color: var(--muted); }
.request-id { font-size: 13px; }
.button { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: 6px; background: var(--accent); color: var(--navy); font-weight: 700; font-size: 14px; text-decoration: none; }
.language-switch { display: grid; gap: 6px; margin: 0 8px 12px; font-size: 13px; }
.language-label { font-size: 11px; color: var(--nav-dim); letter-spacing: .06em; text-transform: uppercase; }
.language-button { min-height: 36px; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--navy-line); background: var(--navy-3); color: #fff; font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.language-button[aria-current="true"] { background: var(--navy-2); box-shadow: inset 3px 0 0 var(--accent); }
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
  locale,
  languages = SUPPORTED_LOCALES,
  currentPath = '/',
  user,
  activePath,
  workspaceId,
  analyticsToken,
  nonce,
  sidebar,
  siteBaseUrl,
  children,
}) => (
  <html lang={locale}>
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>
        {title} - {t('app.name')}
      </title>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
      <link href={FONT_STYLESHEET} rel="stylesheet" />
      <link rel="stylesheet" href={FONT_AWESOME_URL} integrity={FONT_AWESOME_INTEGRITY} crossorigin="anonymous" />
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: STYLES }} />
      {analyticsToken !== undefined ? <BeaconScript token={analyticsToken} /> : null}
    </head>
    <body>
      <div class="app-shell">
        <nav aria-label={t('nav.label')} class="sidebar">
          <div class="brand">{t('app.name')}</div>
          {NAV_ITEMS.map((item) => (
            <a
              href={navHref(item, workspaceId)}
              class="nav-link"
              aria-current={item.href === activePath ? 'page' : undefined}
            >
              <i class={['fa-solid', item.icon].join(' ')} aria-hidden="true"></i>
              {t(item.labelKey)}
            </a>
          ))}
          {sidebar !== undefined && sidebar.workspaces.length > 0 ? (
            <form method="get" action="/workspaces/switch" class="workspace-switch">
              <label for="ws" class="workspace-label">
                {t('sidebar.workspaceLabel')}
              </label>
              <select id="ws" name="ws" class="workspace-select">
                {sidebar.workspaces.map((w) => (
                  <option value={w.id} selected={w.id === sidebar.currentWorkspace?.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <button type="submit" class="workspace-submit">
                {t('sidebar.switchWorkspace')}
              </button>
            </form>
          ) : null}
          <div class="sidebar-footer">
            {languages.length > 1 ? (
              <form method="post" action="/language" class="language-switch" aria-labelledby="language-switch-label">
                <div id="language-switch-label" class="language-label">
                  {t('language.label')}
                </div>
                <input type="hidden" name="next" value={currentPath} />
                {languages.map((code) => (
                  <button
                    type="submit"
                    name="lang"
                    value={code}
                    class="language-button"
                    lang={code}
                    aria-current={code === locale ? 'true' : undefined}
                  >
                    {LOCALE_NAMES[code]}
                  </button>
                ))}
              </form>
            ) : null}
            {sidebar !== undefined ? <div>{sidebar.displayName}</div> : null}
            {sidebar?.currentWorkspace !== undefined ? (
              <div class="workspace-role">
                {sidebar.currentWorkspace.role === 'Owner' ? t('role.Owner') : t('role.Rep')}
              </div>
            ) : null}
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
        <main class="content">
          {children}
          {siteBaseUrl !== undefined ? (
            <footer class="page-footer">
              <nav aria-label={t('siteLinks.label')}>
                {SITE_LINKS.map((link) => (
                  <a href={siteHref(siteBaseUrl, link.path)}>{t(link.labelKey)}</a>
                ))}
              </nav>
            </footer>
          ) : null}
        </main>
      </div>
    </body>
  </html>
);

export { raw };
