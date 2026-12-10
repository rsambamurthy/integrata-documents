/** My account: name, password, two-step sign-in and signed-in devices. */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Field, FieldGrid, PageHeader, Table, TwoStepCard, fmtDateTime, useToast, type TwoStepApi } from '@integrata/ui';
import { api } from '../lib/api';
import { useMe, useSession } from '../lib/session';

interface Device { id: string; current: boolean; userAgent: string; lastSeenAt: string; createdAt: string; sso: boolean }

export function Account() {
  const me = useMe();
  const { refresh } = useSession();
  const toast = useToast();
  const [name, setName] = useState(me.user.name);
  const [pw, setPw] = useState({ current: '', password: '' });
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string>();
  const pending = useRef('');
  const load = () => api.get<Device[]>('/api/me/devices').then(setDevices, () => {});
  useEffect(() => { void load(); }, []);
  const run = async (fn: () => Promise<unknown>, done: string) => { setError(undefined); try { await fn(); toast(done, 'success'); } catch (e) { setError((e as Error).message); } };

  const twoStep: TwoStepApi = {
    setup: async () => {
      const s = await api.post<{ pending: string; qrDataUrl: string; otpauthUrl: string }>('/api/auth/two-step/setup');
      pending.current = s.pending;
      return { qr: s.qrDataUrl, secret: new URL(s.otpauthUrl).searchParams.get('secret') ?? '' };
    },
    enable: async (code) => (await api.post<{ recoveryCodes: string[] }>('/api/auth/two-step/confirm', { pending: pending.current, code })).recoveryCodes,
    disable: async ({ password }) => { await api.post('/api/me/two-step/off', { password }); },
  };

  return (
    <>
      <PageHeader title="My account" sub={me.user.email} />
      {error && <Alert kind="error">{error}</Alert>}
      <Card title="Your name">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.patch('/api/me', { name }); await refresh(); }, 'Name saved'); }}>
          <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></Field>
          <div><Button type="submit">Save</Button></div>
        </form>
      </Card>
      <Card title="Password">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post('/api/me/password', pw); setPw({ current: '', password: '' }); await load(); }, 'Password changed. Your other devices were signed out.'); }}>
          <FieldGrid cols={2}>
            <Field label="Current password"><input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password" help="At least 10 characters with letters and numbers, or 16 characters of anything."><input type="password" autoComplete="new-password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} required /></Field>
          </FieldGrid>
          <div><Button type="submit">Change password</Button></div>
        </form>
      </Card>
      <TwoStepCard enabled={me.user.twoStep} required={me.workspace.requireTwoStep} api={twoStep} onChange={refresh} />
      <Card title="Signed-in devices" actions={devices.length > 1 && <Button variant="secondary" small onClick={() => void run(async () => { await api.post('/api/me/devices/sign-out-others'); await load(); }, 'Other devices signed out')}>Sign out other devices</Button>}>
        <Table<Device> rows={devices} columns={[
          { label: 'Device', render: (d) => <>{d.userAgent || 'Unknown browser'}{d.current && <strong> (this one)</strong>}</> },
          { label: 'Signed in', render: (d) => fmtDateTime(d.createdAt) },
          { label: 'Last used', render: (d) => fmtDateTime(d.lastSeenAt) },
        ]} />
      </Card>
    </>
  );
}
