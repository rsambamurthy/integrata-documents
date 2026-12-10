/** Administration → Users: people, their roles, invitations. */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Field, Modal, PageHeader, Pager, RolePicker, Table, fmtDate, useToast } from '@integrata/ui';
import { api, qs } from '../../lib/api';
import { useMe } from '../../lib/session';

interface Member { id: string; name: string; email: string; status: string; roleIds: string[]; lastSignInAt: string | null; twoStep: boolean; integrata: boolean }
interface Invite { id: string; email: string; roleIds: string[]; expiresAt: string }
interface RoleRef { id: string; key: string; name: string }
interface Answer { total: number; rows: Member[]; invites: Invite[]; roles: RoleRef[] }

export function Users() {
  const me = useMe();
  const toast = useToast();
  const [data, setData] = useState<Answer>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [invite, setInvite] = useState<{ email: string; roleIds: string[] } | null>(null);
  const [edit, setEdit] = useState<Member | null>(null);
  const [error, setError] = useState<string>();
  const load = useCallback(() => api.get<Answer>(`/api/admin/users${qs({ page, pageSize: 50, search })}`).then(setData, (e) => setError(e.message)), [page, search]);
  useEffect(() => { void load(); }, [load]);
  const roleName = (id: string) => data?.roles.find((r) => r.id === id)?.name ?? '';
  const run = async (fn: () => Promise<unknown>, done: string) => { setError(undefined); try { await fn(); toast(done, 'success'); await load(); return true; } catch (e) { setError((e as Error).message); return false; } };
  const roles = data?.roles.map((r) => ({ ...r, permissions: [] })) ?? [];

  return (
    <>
      <PageHeader title="Users" sub="People in this workspace and what they can do." actions={<Button onClick={() => setInvite({ email: '', roleIds: [] })}>Invite someone</Button>} />
      {error && <Alert kind="error">{error}</Alert>}
      <Card>
        <input type="search" placeholder="Search by name or email" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search people" />
        <Table<Member> rows={data?.rows} onRowClick={(m) => setEdit(m)} columns={[
          { label: 'Name', render: (m) => <><strong>{m.name}</strong><div className="muted small">{m.email}</div></> },
          { label: 'Roles', render: (m) => m.roleIds.map(roleName).join(', ') },
          { label: 'Sign-in', render: (m) => <>{m.twoStep && <Badge tone="success">Two-step</Badge>} {m.integrata && <Badge tone="info">Integrata</Badge>}</> },
          { label: 'Last signed in', render: (m) => (m.lastSignInAt ? fmtDate(m.lastSignInAt) : '—') },
          { label: 'Status', render: (m) => <Badge tone={m.status === 'ACTIVE' ? 'success' : 'neutral'}>{m.status === 'ACTIVE' ? 'Active' : 'Switched off'}</Badge> },
        ]} />
        {data && <Pager page={page} pageSize={50} total={data.total} onPage={setPage} />}
      </Card>
      {!!data?.invites.length && (
        <Card title="Waiting for an answer">
          <Table<Invite> rows={data.invites} columns={[
            { label: 'Email', key: 'email' },
            { label: 'Roles', render: (i) => i.roleIds.map(roleName).join(', ') },
            { label: 'Expires', render: (i) => fmtDate(i.expiresAt) },
            { label: '', align: 'right', render: (i) => <Button variant="danger-ghost" small onClick={() => void run(() => api.del(`/api/admin/invites/${i.id}`), 'Invitation cancelled')}>Cancel</Button> },
          ]} />
        </Card>
      )}
      {invite && (
        <Modal title="Invite someone" onClose={() => setInvite(null)} footer={<>
          <Button variant="secondary" onClick={() => setInvite(null)}>Cancel</Button>
          <Button onClick={async () => { if (await run(() => api.post('/api/admin/invites', invite), `Invitation sent to ${invite.email}`)) setInvite(null); }}>Send invitation</Button>
        </>}>
          <div className="stack">
            <Field label="Email" required><input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} autoFocus /></Field>
            <Field label="Roles" required><RolePicker roles={roles} value={invite.roleIds} onChange={(roleIds) => setInvite({ ...invite, roleIds })} /></Field>
          </div>
        </Modal>
      )}
      {edit && (
        <Modal title={edit.name} onClose={() => setEdit(null)} footer={<>
          {edit.id !== me.user.id && (edit.status === 'ACTIVE'
            ? <Button variant="danger-ghost" onClick={async () => { if (await run(() => api.put(`/api/admin/users/${edit.id}/status`, { status: 'DISABLED' }), `${edit.name} switched off`)) setEdit(null); }}>Switch off</Button>
            : <Button variant="secondary" onClick={async () => { if (await run(() => api.put(`/api/admin/users/${edit.id}/status`, { status: 'ACTIVE' }), `${edit.name} switched on`)) setEdit(null); }}>Switch on</Button>)}
          <Button onClick={async () => { if (await run(() => api.put(`/api/admin/users/${edit.id}/roles`, { roleIds: edit.roleIds }), 'Roles saved')) setEdit(null); }}>Save roles</Button>
        </>}>
          <p className="muted">{edit.email}</p>
          <Field label="Roles"><RolePicker roles={roles} value={edit.roleIds} onChange={(roleIds) => setEdit({ ...edit, roleIds })} /></Field>
        </Modal>
      )}
    </>
  );
}
