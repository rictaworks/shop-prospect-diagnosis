import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { createTranslator } from '../../src/app/i18n';
import { Layout, type SidebarInfo } from '../../src/app/views/layout';
import { sidebarOf, type SidebarSource } from '../../src/app/routes/shared';

const t = createTranslator(en);

async function renderLayout(sidebar: SidebarInfo | undefined): Promise<string> {
  const node = Layout({
    title: 'Test',
    t,
    locale: 'en',
    user: { sub: 'sub-1', isDevelopment: false },
    sidebar,
  });
  if (node === null || node === undefined) throw new Error("LAYOUT_EMPTY");
  return String(await node.toString());
}

const WORKSPACES = [
  { id: 'ws-1', name: 'Alpha Shop', role: 'Owner' as const },
  { id: 'ws-2', name: 'Beta Shop', role: 'Rep' as const },
];

describe('sidebar: workspace selector, display name and role', () => {
  it('lists every workspace in a selector and marks the current one as selected', async () => {
    const html = await renderLayout({
      displayName: 'Taro Yamada',
      workspaces: WORKSPACES,
      currentWorkspace: { id: 'ws-2', name: 'Beta Shop', role: 'Rep' },
    });
    expect(html).toContain('<label for="ws"');
    expect(html).toContain('<select id="ws"');
    expect(html).toContain('<option value="ws-1">Alpha Shop</option>');
    expect(html).toMatch(/<option value="ws-2" selected(=""|)>Beta Shop<\/option>/);
  });

  it('shows the signed-in display name and the role in the current workspace', async () => {
    const html = await renderLayout({
      displayName: 'Taro Yamada',
      workspaces: WORKSPACES,
      currentWorkspace: { id: 'ws-1', name: 'Alpha Shop', role: 'Owner' },
    });
    expect(html).toContain('Taro Yamada');
    expect(html).toContain(en['role.Owner']);
  });

  it('shows the Rep role label when the current role is Rep', async () => {
    const html = await renderLayout({
      displayName: 'Hanako Sato',
      workspaces: WORKSPACES,
      currentWorkspace: { id: 'ws-2', name: 'Beta Shop', role: 'Rep' },
    });
    expect(html).toContain(en['role.Rep']);
  });

  it('omits the selector and role when the user has no workspace in context', async () => {
    const html = await renderLayout({ displayName: 'Taro Yamada', workspaces: [], currentWorkspace: undefined });
    expect(html).not.toContain('<select id="ws"');
    expect(html).not.toContain(en['role.Owner']);
    expect(html).toContain('Taro Yamada');
  });

  it('renders no workspace block when no sidebar data is passed', async () => {
    const html = await renderLayout(undefined);
    expect(html).not.toContain('<select id="ws"');
  });
});

function fakeSource(options: {
  user?: { displayName: string } | null;
  workspaces?: { id: string; name: string; role: 'Owner' | 'Rep' }[];
}): SidebarSource & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async getUser(sub: string) {
      calls.push(`getUser:${sub}`);
      return options.user === null || options.user === undefined ? null : { sub, displayName: options.user.displayName };
    },
    async listUserWorkspaces(sub: string) {
      calls.push(`listUserWorkspaces:${sub}`);
      return options.workspaces ?? [];
    },
  };
}

describe('sidebarOf', () => {
  it('uses the translated display name for a development user without reading the users table', async () => {
    const source = fakeSource({ workspaces: WORKSPACES });
    const info = await sidebarOf(source, { sub: 'dev-owner', isDevelopment: true, displayNameKey: 'user.developmentOwner' }, 'ws-1', t);
    expect(info.displayName).toBe('Development user');
    expect(source.calls).not.toContain('getUser:dev-owner');
  });

  it('reads the display name from the users table for a signed-in user', async () => {
    const source = fakeSource({ user: { displayName: 'Taro Yamada' }, workspaces: WORKSPACES });
    const info = await sidebarOf(source, { sub: 'sub-1', isDevelopment: false }, undefined, t);
    expect(info.displayName).toBe('Taro Yamada');
    expect(info.currentWorkspace).toBeUndefined();
    expect(info.workspaces).toEqual(WORKSPACES);
  });

  it('takes the role of the current workspace from the membership list', async () => {
    const source = fakeSource({ user: { displayName: 'Taro Yamada' }, workspaces: WORKSPACES });
    const info = await sidebarOf(source, { sub: 'sub-1', isDevelopment: false }, 'ws-2', t);
    expect(info.currentWorkspace).toEqual({ id: 'ws-2', name: 'Beta Shop', role: 'Rep' });
  });

  it('leaves the current workspace empty when the id is not one the user belongs to', async () => {
    const source = fakeSource({ user: { displayName: 'Taro Yamada' }, workspaces: WORKSPACES });
    const info = await sidebarOf(source, { sub: 'sub-1', isDevelopment: false }, 'ws-other', t);
    expect(info.currentWorkspace).toBeUndefined();
  });

  it('fails explicitly when a signed-in user has no users row (no fallback name)', async () => {
    const source = fakeSource({ user: null, workspaces: WORKSPACES });
    await expect(sidebarOf(source, { sub: 'sub-x', isDevelopment: false }, undefined, t)).rejects.toThrow(/USER_NOT_FOUND/);
  });
});
