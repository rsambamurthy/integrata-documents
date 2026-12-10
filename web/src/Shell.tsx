/** The signed-in frame: the kit's AppFrame with work first, then Administration (STANDARD.md §2.3). */
import { Outlet, useNavigate } from 'react-router-dom';
import { AppFrame, Badge, NavIcon, monogram, type FrameEntry } from '@integrata/ui';
import { api } from './lib/api';
import { useCan, useMe, useSession } from './lib/session';

export function Shell() {
  const me = useMe();
  const can = useCan();
  const { setMe } = useSession();
  const nav = useNavigate();

  const admin = [
    can('admin.users') && { to: '/admin/users', label: 'Users', icon: 'users' },
    can('admin.roles') && { to: '/admin/roles', label: 'Roles', icon: 'roles' },
    can('admin.workspace') && { to: '/admin/workspace', label: 'Workspace', icon: 'workspace' },
    can('admin.workspace') && { to: '/admin/sign-in', label: 'Sign-in', icon: 'signin' },
    can('billing.manage') && { to: '/admin/plan', label: 'Plan and billing', icon: 'billing' },
    can('audit.view') && { to: '/admin/audit', label: 'Audit log', icon: 'audit' },
  ].filter(Boolean) as { to: string; label: string; icon: string }[];

  const entries: FrameEntry[] = [
    ...(can('documents.view') ? [{ to: '/documents', label: 'Documents', icon: 'orders' }] : []),
    ...(admin.length ? [{ key: 'admin', label: 'Administration', icon: 'setup', items: admin }] : []),
  ];

  const switchTo = async (id: string) => { setMe(await api.post('/api/auth/switch', { workspaceId: id })); nav('/documents'); };
  const signOut = async () => { await api.post('/api/auth/sign-out'); setMe(null); nav('/sign-in'); };

  return (
    <AppFrame
      prefsKey="dm.frame"
      product="Integrata Documents"
      workspace={me.workspace.name}
      entries={entries}
      user={{ initials: monogram(me.user.name), name: me.user.name, role: me.roles.map((r) => r.charAt(0) + r.slice(1).toLowerCase().replace(/_/g, ' ')).join(', '), to: '/account' }}
      actions={<>
        {me.workspace.trialEndsOn && <Badge tone="info">Trial until {new Date(me.workspace.trialEndsOn).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</Badge>}
        {me.workspaces.length > 1 && (
          <select aria-label="Switch workspace" value={me.workspace.id} onChange={(e) => void switchTo(e.target.value)}>
            {me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
        <button className="af-hbtn" onClick={() => void signOut()} title="Sign out" aria-label="Sign out"><NavIcon name="logout" size={18} /></button>
      </>}
    >
      <Outlet />
    </AppFrame>
  );
}
