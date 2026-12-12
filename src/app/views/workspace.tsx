import type { FC } from 'hono/jsx';
import { AUTH_CONFIG } from '../auth/config';
import type { MemberRow } from '../auth/repository';
import type { MembershipRole } from '../adapters/d1/workspaces';
import type { Shell } from './render';
import { AppPage, classes, roleLabel } from './render';

// Workspace screens (requirements 2, 11.5 Settings > members). Admin controls are rendered for Owners only.

export const WorkspaceListPage: FC<{
  shell: Shell;
  workspaces: { id: string; name: string; role: MembershipRole }[];
}> = ({ shell, workspaces }) => {
  const t = shell.t;
  return (
    <AppPage title={t('workspaces.title')} shell={shell} activePath="/workspaces">
      <h1>{t('workspaces.heading')}</h1>
      <div class="underline"></div>
      <div class="stack">
        {workspaces.length === 0 ? <p class="muted">{t('workspaces.empty')}</p> : null}
        <ul class="workspace-list">
          {workspaces.map((workspace) => (
            <li>
              <a class="card" href={`/workspaces/${workspace.id}`}>
                <span>{workspace.name}</span>
                <span class="badge">{roleLabel(t, workspace.role)}</span>
              </a>
            </li>
          ))}
        </ul>
        <section class="card">
          <h2 class="section-title">{t('workspaces.createHeading')}</h2>
          <form method="post" action="/workspaces" class="form-row">
            <label for="workspace-name">{t('workspaces.nameLabel')}</label>
            <input id="workspace-name" name="name" type="text" required maxlength={AUTH_CONFIG.workspace.nameMaxLength} class="field" />
            <button type="submit" class="button">
              {t('workspaces.create')}
            </button>
          </form>
        </section>
      </div>
    </AppPage>
  );
};

export const WorkspacePage: FC<{
  shell: Shell;
  workspace: { id: string; name: string };
  role: MembershipRole;
}> = ({ shell, workspace, role }) => {
  const t = shell.t;
  return (
    <AppPage title={workspace.name} shell={shell} activePath="/workspaces" workspaceId={workspace.id}>
      <h1>{workspace.name}</h1>
      <div class="underline"></div>
      <section class={classes('card', 'stack')}>
        <p>
          {t('workspace.yourRole')}: <span class="badge">{roleLabel(t, role)}</span>
        </p>
        <p>
          <a class="button-secondary" href={`/workspaces/${workspace.id}/members`}>
            {t('workspace.members')}
          </a>
        </p>
        <p>
          <a href="/workspaces">{t('workspace.back')}</a>
        </p>
      </section>
    </AppPage>
  );
};

export const MembersPage: FC<{
  shell: Shell;
  workspace: { id: string; name: string };
  viewerRole: MembershipRole;
  members: MemberRow[];
  invitationLink?: string | undefined;
}> = ({ shell, workspace, viewerRole, members, invitationLink }) => {
  const t = shell.t;
  const isOwner = viewerRole === 'Owner';
  return (
    <AppPage title={t('members.title')} shell={shell} activePath="/workspaces" workspaceId={workspace.id}>
      <h1>{t('members.heading')}</h1>
      <div class="underline"></div>
      <div class="stack">
        <section class="card">
          <div class="table-scroll">
            <table class="table">
              <thead>
                <tr>
                  <th scope="col">{t('members.name')}</th>
                  <th scope="col">{t('members.role')}</th>
                  <th scope="col">{t('members.joined')}</th>
                  {isOwner ? <th scope="col">{t('members.actions')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr>
                    <td>{member.displayName}</td>
                    <td>{roleLabel(t, member.role)}</td>
                    <td>{member.joinedAt}</td>
                    {isOwner ? (
                      <td>
                        {member.role === 'Rep' ? (
                          <form
                            method="post"
                            action={`/workspaces/${workspace.id}/members/${encodeURIComponent(member.sub)}/remove`}
                            class="inline-form"
                          >
                            <button type="submit" class="button-secondary">
                              {t('members.remove')}
                            </button>
                          </form>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {isOwner ? (
          <section class={classes('card', 'stack')}>
            <h2 class="section-title">{t('members.inviteHeading')}</h2>
            <form method="post" action={`/workspaces/${workspace.id}/invitations`}>
              <button type="submit" class="button">
                {t('members.inviteButton')}
              </button>
            </form>
            {invitationLink !== undefined ? (
              <>
                <p class="muted">{t('members.inviteNote')}</p>
                <code class="invite-link">{invitationLink}</code>
              </>
            ) : null}
          </section>
        ) : null}
        <p>
          <a href={`/workspaces/${workspace.id}`}>{t('workspace.back')}</a>
        </p>
      </div>
    </AppPage>
  );
};
