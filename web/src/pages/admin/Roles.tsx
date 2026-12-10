/** Administration → Roles: the built-in roles and the workspace's own, with the kit's role cards and permission picker. */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Modal, PageHeader, PermissionPicker, RoleCard, useToast, type PermissionGroupOption } from '@integrata/ui';
import { api } from '../../lib/api';

interface Role { id: string; key: string; name: string; description: string | null; permissions: string[]; locked: boolean; builtIn: boolean }

export function Roles() {
  const toast = useToast();
  const [roles, setRoles] = useState<Role[]>([]);
  const [catalogue, setCatalogue] = useState<PermissionGroupOption[]>([]);
  const [edit, setEdit] = useState<{ id?: string; name: string; description: string; permissions: string[] } | null>(null);
  const [error, setError] = useState<string>();
  const load = useCallback(() => api.get<{ roles: Role[]; catalogue: PermissionGroupOption[] }>('/api/admin/roles').then((d) => { setRoles(d.roles); setCatalogue(d.catalogue); }, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const labelOf = (code: string) => catalogue.flatMap((g) => g.items).find((i) => i.code === code)?.label ?? code;
  const run = async (fn: () => Promise<unknown>, done: string) => { setError(undefined); try { await fn(); toast(done, 'success'); await load(); return true; } catch (e) { setError((e as Error).message); return false; } };

  return (
    <>
      <PageHeader title="Roles" sub="A role is a set of permissions. People can hold several roles." actions={<Button onClick={() => setEdit({ name: '', description: '', permissions: ['documents.view'] })}>New role</Button>} />
      {error && <Alert kind="error">{error}</Alert>}
      <Card>
        <div className="stack">
          {roles.map((r) => (
            <RoleCard key={r.id} role={r} labelOf={labelOf} actions={!r.locked && <>
              <Button variant="secondary" small onClick={() => setEdit({ id: r.id, name: r.name, description: r.description ?? '', permissions: r.permissions })}>Change</Button>
              {!r.builtIn && <Button variant="danger-ghost" small onClick={() => void run(() => api.del(`/api/admin/roles/${r.id}`), `${r.name} removed`)}>Remove</Button>}
            </>} />
          ))}
        </div>
      </Card>
      {edit && (
        <Modal title={edit.id ? `Change ${edit.name}` : 'New role'} size="wide" onClose={() => setEdit(null)} footer={<>
          <Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
          <Button onClick={async () => {
            const body = { name: edit.name, description: edit.description || null, permissions: edit.permissions };
            if (await run(() => (edit.id ? api.put(`/api/admin/roles/${edit.id}`, body) : api.post('/api/admin/roles', body)), 'Role saved')) setEdit(null);
          }}>Save</Button>
        </>}>
          <div className="stack">
            <Field label="Name" required><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={60} autoFocus /></Field>
            <Field label="Description"><input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} maxLength={200} /></Field>
            <PermissionPicker groups={catalogue} value={edit.permissions} onChange={(permissions) => setEdit({ ...edit, permissions })} />
          </div>
        </Modal>
      )}
    </>
  );
}
