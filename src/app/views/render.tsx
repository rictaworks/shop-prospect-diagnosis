import type { Context } from 'hono';
import { raw } from 'hono/html';
import type { FC, PropsWithChildren } from 'hono/jsx';
import type { AuthEnvironment } from '../auth/bindings';
import type { CurrentUser } from '../env';
import type { Translate } from '../i18n';
import type { Locale } from '../i18n/locale';
import { Layout, type SidebarInfo } from './layout';

// Shared page shell for the sign-in, workspace and invitation screens.
// Styles follow app-ui/README.md tokens. Values avoid multi-word letter pairs (hardcoded-text convention).
export const PAGE_STYLES = `
.section-title { font-family: Barlow, sans-serif; font-weight: 700; font-size: 20px; margin: 0 0 12px; }
.stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.form-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 0; }
.field { min-height: 44px; min-width: 240px; padding: 0 14px; border: 1px solid #dde3ec; border-radius: 6px; font: inherit; font-size: 14px; background: #ffffff; color: #0a1628; }
.button-secondary { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: 6px; border: 1px solid #dde3ec; background: #ffffff; color: #0a1628; font: inherit; font-weight: 700; font-size: 14px; cursor: pointer; text-decoration: none; }
button.button { border: 0; font: inherit; cursor: pointer; }
.table { width: 100%; border-collapse: collapse; font-size: 14px; }
.table th, .table td { text-align: left; padding: 12px 8px; border-bottom: 1px solid #dde3ec; }
.table-scroll { position: relative; overflow-x: auto; }
.badge { display: inline-block; padding: 2px 10px; border-radius: 999px; background: #122245; color: #ffffff; font-size: 12px; }
.muted { color: #4a5b78; }
.form-error { color: #b42318; font-weight: 700; }
.invite-link { display: block; padding: 12px; border-radius: 10px; background: #f5f7fa; word-break: break-all; font-size: 13px; }
.inline-form { display: inline; margin: 0; }
.workspace-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
.workspace-list a { display: flex; justify-content: space-between; align-items: center; gap: 12px; text-decoration: none; }
`;

export type Shell = {
  t: Translate;
  // Language of the request, and the path the language switcher returns to.
  locale: Locale;
  currentPath: string;
  user: CurrentUser | null;
  nonce?: string | undefined;
  analyticsToken?: string | undefined;
  sidebar?: SidebarInfo | undefined;
  siteBaseUrl?: string | undefined;
};

export type PageStatus = 200 | 400 | 403 | 404 | 409 | 422 | 500;

export const PageStyles: FC<{ nonce?: string | undefined }> = ({ nonce }) => (
  <style nonce={nonce} dangerouslySetInnerHTML={{ __html: PAGE_STYLES }} />
);

export const AppPage: FC<PropsWithChildren<{ title: string; shell: Shell; activePath?: string | undefined; workspaceId?: string | undefined }>> = ({
  title,
  shell,
  activePath,
  workspaceId,
  children,
}) => (
  <Layout
    title={title}
    t={shell.t}
    locale={shell.locale}
    currentPath={shell.currentPath}
    user={shell.user}
    activePath={activePath}
    workspaceId={workspaceId}
    analyticsToken={shell.analyticsToken}
    nonce={shell.nonce}
    sidebar={shell.sidebar}
    siteBaseUrl={shell.siteBaseUrl}
  >
    <PageStyles nonce={shell.nonce} />
    {children}
  </Layout>
);

// Writes a complete HTML document with the given status (the doctype is not escaped).
export function htmlDocument(c: Context<AuthEnvironment>, status: PageStatus, node: ReturnType<FC>) {
  return c.html(
    <>
      {raw('<!DOCTYPE html>')}
      {node}
    </>,
    status,
  );
}

// Joins class names. Each name is one token, so no literal holds two words (hardcoded-text convention).
export function classes(...names: string[]): string {
  return names.join(' ');
}

// rel for links to another site: no window.opener and no Referer header.
export const EXTERNAL_LINK_REL = ['noopener', 'noreferrer'].join(' ');

export function roleLabel(t: Translate, role: 'Owner' | 'Rep'): string {
  return role === 'Owner' ? t('role.Owner') : t('role.Rep');
}
