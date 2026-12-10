/** Administration → Workspace and Administration → Sign-in. */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, Field, PageHeader, useToast } from '@integrata/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';

interface Settings { name: string; slug: string; requireTwoStep: boolean; passwordPolicy: 'EVERYONE' | 'ADMINS' | 'OFF'; integrataLinked: boolean }

function useSettings() {
  const [s, setS] = useState<Settings>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => api.get<Settings>('/api/admin/workspace').then(setS, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  return { s, setS, error, setError, load };
}

export function WorkspaceSettings() {
  const { s, setS, error, setError } = useSettings();
  const { refresh } = useSession();
  const toast = useToast();
  if (!s) return error ? <Alert kind="error">{error}</Alert> : null;
  return (
    <>
      <PageHeader title="Workspace" sub={`Workspace ID: ${s.slug}`} />
      {error && <Alert kind="error">{error}</Alert>}
      <Card>
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); setError(undefined); try { await api.patch('/api/admin/workspace', { name: s.name }); await refresh(); toast('Saved', 'success'); } catch (err) { setError((err as Error).message); } }}>
          <Field label="Name"><input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} maxLength={120} required /></Field>
          <div><Button type="submit">Save</Button></div>
        </form>
      </Card>
    </>
  );
}

export function SignInSettings() {
  const { s, error, setError, load } = useSettings();
  const toast = useToast();
  const [params] = useSearchParams();
  const save = async (patch: Partial<Settings>, done: string) => { setError(undefined); try { await api.patch('/api/admin/workspace', patch); toast(done, 'success'); await load(); } catch (e) { setError((e as Error).message); } };
  if (!s) return error ? <Alert kind="error">{error}</Alert> : null;
  return (
    <>
      <PageHeader title="Sign-in" sub="How people sign in to this workspace." />
      {params.get('integrataError') && <Alert kind="error">{params.get('integrataError')}</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      <Card title="Two-step sign-in">
        <p className="muted">When required, everyone must use an authenticator app (or two-step at Integrata) to sign in.</p>
        <label className="row"><input type="checkbox" checked={s.requireTwoStep} onChange={(e) => void save({ requireTwoStep: e.target.checked }, e.target.checked ? 'Two-step sign-in is now required' : 'Two-step sign-in is now optional')} /> Require two-step sign-in for everyone</label>
      </Card>
      <Card title="Sign in with Integrata" actions={<Badge tone={s.integrataLinked ? 'success' : 'neutral'}>{s.integrataLinked ? 'Linked' : 'Not linked'}</Badge>}>
        <p className="muted">Link this workspace to your company's Integrata account, so people can use one sign-in for every Integrata product.</p>
        {s.integrataLinked
          ? <Button variant="danger-ghost" onClick={async () => { await api.post('/api/admin/workspace/unlink-integrata'); toast('Unlinked from Integrata', 'success'); await load(); }}>Unlink</Button>
          : <a className="btn btn-secondary" href="/api/auth/integrata/link">Link to Integrata</a>}
        <Field label="Passwords" help={s.integrataLinked ? undefined : 'Link to Integrata first to limit passwords.'}>
          <select value={s.passwordPolicy} disabled={!s.integrataLinked} onChange={(e) => void save({ passwordPolicy: e.target.value as Settings['passwordPolicy'] }, 'Saved')}>
            <option value="EVERYONE">Everyone can also use a password</option>
            <option value="ADMINS">Only administrators can use a password</option>
            <option value="OFF">Nobody uses a password (Integrata only)</option>
          </select>
        </Field>
      </Card>
    </>
  );
}
