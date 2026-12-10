/** The platform console for Integrata staff: sign-in with two-step, workspaces, plans and prices, platform audit log. */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useNavigate, useParams } from 'react-router-dom';
import {
  Alert, AppFrame, Badge, Button, Card, Field, FieldGrid, NavIcon, OtpInput, PageHeader, Pager, PublicPage, Spinner, Table, TwoStepSetup,
  fmtDate, fmtDateTime, humanize, monogram, money, useToast,
} from '@integrata/ui';
import { api, qs } from '../../lib/api';

interface Staff { id: string; name: string; email: string }
const StaffCtx = createContext<{ staff: Staff | null; loading: boolean; reload: () => Promise<void> }>(null!);

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<Staff | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = async () => { try { setStaff(await api.get<Staff>('/api/platform/me')); } catch { setStaff(null); } finally { setLoading(false); } };
  useEffect(() => { void reload(); }, []);
  return <StaffCtx.Provider value={{ staff, loading, reload }}>{children}</StaffCtx.Provider>;
}

export function PlatformSignIn() {
  const { reload } = useContext(StaffCtx);
  const nav = useNavigate();
  const [step, setStep] = useState<'password' | 'code' | 'setup'>('password');
  const [f, setF] = useState({ email: '', password: '', code: '' });
  const [setup, setSetup] = useState<{ pending: string; qrDataUrl: string; otpauthUrl: string }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(undefined); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const done = async () => { await reload(); nav('/platform/workspaces', { replace: true }); };
  return (
    <PublicPage brand="Integrata Documents · Platform" title="Platform sign-in">
      {error && <Alert kind="error">{error}</Alert>}
      {step === 'password' && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => {
          const { next } = await api.post<{ next: string }>('/api/platform/sign-in', { email: f.email, password: f.password });
          if (next === 'TWO_STEP') setStep('code'); else { setSetup(await api.post('/api/platform/two-step/setup')); setStep('setup'); }
        }); }}>
          <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="username" /></Field>
          <Field label="Password"><input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="current-password" /></Field>
          <Button type="submit" busy={busy}>Continue</Button>
        </form>
      )}
      {step === 'code' && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post('/api/platform/two-step', { code: f.code }); await done(); }); }}>
          <Field label="Code from your authenticator"><OtpInput value={f.code} onChange={(code) => setF({ ...f, code })} autoFocus /></Field>
          <Button type="submit" busy={busy}>Sign in</Button>
        </form>
      )}
      {step === 'setup' && setup && (
        <TwoStepSetup qr={setup.qrDataUrl} secret={new URL(setup.otpauthUrl).searchParams.get('secret') ?? ''} code={f.code} onCode={(code) => setF({ ...f, code })} busy={busy}
          onSubmit={() => void run(async () => { await api.post('/api/platform/two-step/confirm', { pending: setup.pending, code: f.code }); await done(); })} />
      )}
    </PublicPage>
  );
}

export function PlatformShell() {
  const { staff, loading } = useContext(StaffCtx);
  const nav = useNavigate();
  if (loading) return <div className="center-page"><Spinner /></div>;
  if (!staff) return <Navigate to="/platform/sign-in" replace />;
  return (
    <AppFrame prefsKey="dm.platform" product="Integrata Documents" workspace="Platform" user={{ initials: monogram(staff.name), name: staff.name, role: 'Integrata staff' }}
      entries={[
        { to: '/platform/workspaces', label: 'Workspaces', icon: 'workspace' },
        { to: '/platform/plans', label: 'Plans and prices', icon: 'pricing' },
        { to: '/platform/audit', label: 'Audit log', icon: 'audit' },
      ]}
      actions={<button className="af-hbtn" title="Sign out" aria-label="Sign out" onClick={async () => { await api.post('/api/platform/sign-out'); nav('/platform/sign-in'); }}><NavIcon name="logout" size={18} /></button>}>
      <Outlet />
    </AppFrame>
  );
}

interface WsRow { id: string; name: string; slug: string; plan: string; status: string; people: number; createdAt: string; trialEndsOn: string | null }

export function Workspaces() {
  const nav = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<{ total: number; rows: WsRow[] }>();
  useEffect(() => { void api.get<{ total: number; rows: WsRow[] }>(`/api/platform/workspaces${qs({ page, search })}`).then(setData); }, [page, search]);
  return (
    <>
      <PageHeader title="Workspaces" />
      <Card>
        <input type="search" placeholder="Search by name or workspace ID" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search workspaces" />
        <Table<WsRow> rows={data?.rows} onRowClick={(w) => nav(`/platform/workspaces/${w.id}`)} columns={[
          { label: 'Workspace', render: (w) => <><strong>{w.name}</strong><div className="muted small">{w.slug}</div></> },
          { label: 'Plan', render: (w) => humanize(w.plan) },
          { label: 'People', key: 'people', align: 'right' },
          { label: 'Since', render: (w) => fmtDate(w.createdAt) },
          { label: 'Status', render: (w) => <Badge tone={w.status === 'ACTIVE' ? 'success' : 'error'}>{humanize(w.status)}</Badge> },
        ]} />
        {data && <Pager page={page} pageSize={50} total={data.total} onPage={setPage} />}
      </Card>
    </>
  );
}

interface WsDetail {
  id: string; name: string; slug: string; status: string; plan: string; billingPeriod: 'MONTH' | 'YEAR'; renewsOn: string | null; trialEndsOn: string | null; people: number;
  overrides: { monthlyPrice?: string; yearlyPrice?: string; peopleIncluded?: number; storageBytes?: number; note?: string };
  limits: { currency: string; monthlyPrice: string; yearlyPrice: string; peopleIncluded: number; storageBytes: number };
  history: { id: string; at: string; action: string; actor: { name: string | null; type: string } }[];
}

export function WorkspaceDetail() {
  const { id = '' } = useParams();
  const toast = useToast();
  const [w, setW] = useState<WsDetail>();
  const [plans, setPlans] = useState<{ code: string; name: string }[]>([]);
  const [error, setError] = useState<string>();
  const load = () => api.get<WsDetail>(`/api/platform/workspaces/${id}`).then(setW, (e) => setError(e.message));
  useEffect(() => { void load(); void api.get<{ plans: { code: string; name: string }[] }>('/api/platform/plans').then((d) => setPlans(d.plans)); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (patch: Record<string, unknown>, done: string) => { setError(undefined); try { await api.patch(`/api/platform/workspaces/${id}`, patch); toast(done, 'success'); await load(); } catch (e) { setError((e as Error).message); } };
  if (!w) return error ? <Alert kind="error">{error}</Alert> : <Spinner />;
  const o = w.overrides;
  return (
    <>
      <PageHeader title={w.name} sub={`${w.slug} · ${w.people} people`} actions={w.status === 'ACTIVE'
        ? <Button variant="danger" onClick={() => void save({ status: 'SUSPENDED' }, 'Workspace suspended')}>Suspend</Button>
        : <Button onClick={() => void save({ status: 'ACTIVE' }, 'Workspace resumed')}>Resume</Button>} />
      {error && <Alert kind="error">{error}</Alert>}
      <Card title="Plan">
        <FieldGrid cols={3}>
          <Field label="Plan"><select value={w.plan} onChange={(e) => void save({ planCode: e.target.value }, 'Plan changed')}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>
          <Field label="Billing"><select value={w.billingPeriod} onChange={(e) => void save({ billingPeriod: e.target.value }, 'Saved')}><option value="MONTH">Monthly</option><option value="YEAR">Yearly</option></select></Field>
          <Field label="Renews on"><input type="date" defaultValue={w.renewsOn ?? ''} onBlur={(e) => void save({ renewsOn: e.target.value || null }, 'Saved')} /></Field>
        </FieldGrid>
        <p className="muted small">Now pays {money(w.limits.monthlyPrice, w.limits.currency)} a month or {money(w.limits.yearlyPrice, w.limits.currency)} a year · {w.limits.peopleIncluded} people · {Math.round(w.limits.storageBytes / 1024 ** 3)} GB{w.trialEndsOn ? ` · trial until ${fmtDate(w.trialEndsOn)}` : ''}</p>
      </Card>
      <Card title="This workspace's own deal" actions={<span className="muted small">Leave empty to use the plan</span>}>
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const v = (k: string) => String(f.get(k) ?? '').trim();
          void save({ overrides: {
            ...(v('monthlyPrice') ? { monthlyPrice: v('monthlyPrice') } : {}), ...(v('yearlyPrice') ? { yearlyPrice: v('yearlyPrice') } : {}),
            ...(v('peopleIncluded') ? { peopleIncluded: Number(v('peopleIncluded')) } : {}), ...(v('storageGb') ? { storageBytes: Number(v('storageGb')) * 1024 ** 3 } : {}),
            ...(v('note') ? { note: v('note') } : {}),
          } }, 'Deal saved');
        }}>
          <FieldGrid cols={4}>
            <Field label="Monthly price"><input name="monthlyPrice" defaultValue={o.monthlyPrice ?? ''} inputMode="decimal" /></Field>
            <Field label="Yearly price"><input name="yearlyPrice" defaultValue={o.yearlyPrice ?? ''} inputMode="decimal" /></Field>
            <Field label="People included"><input name="peopleIncluded" defaultValue={o.peopleIncluded ?? ''} inputMode="numeric" /></Field>
            <Field label="Storage (GB)"><input name="storageGb" defaultValue={o.storageBytes ? Math.round(o.storageBytes / 1024 ** 3) : ''} inputMode="numeric" /></Field>
          </FieldGrid>
          <Field label="Note (shown on the invoice)"><input name="note" defaultValue={o.note ?? ''} maxLength={300} /></Field>
          <div><Button type="submit">Save deal</Button></div>
        </form>
      </Card>
      <Card title="Recent activity">
        <Table rows={w.history} columns={[{ label: 'When', render: (h: WsDetail['history'][number]) => fmtDateTime(h.at) }, { label: 'Who', render: (h: WsDetail['history'][number]) => h.actor.name ?? humanize(h.actor.type) }, { label: 'What', render: (h: WsDetail['history'][number]) => humanize(h.action) }]} />
      </Card>
    </>
  );
}

interface PlanRow { code: string; name: string; monthlyPrice: string; yearlyPrice: string; currency: string; peopleIncluded: number; storageBytes: number; extraPersonPrice: string; extra10gbPrice: string; trialDays: number; features: Record<string, boolean>; onSignUp: boolean; updatedBy: string | null; updatedAt: string }

export function Plans() {
  const toast = useToast();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [features, setFeatures] = useState<{ key: string; label: string }[]>([]);
  const [error, setError] = useState<string>();
  const load = () => api.get<{ plans: PlanRow[]; features: { key: string; label: string }[] }>('/api/platform/plans').then((d) => { setPlans(d.plans); setFeatures(d.features); }, (e) => setError(e.message));
  useEffect(() => { void load(); }, []);
  const set = (code: string, patch: Partial<PlanRow>) => setPlans((ps) => ps.map((p) => (p.code === code ? { ...p, ...patch } : p)));
  const save = async (p: PlanRow) => {
    setError(undefined);
    try {
      const { code, updatedBy, updatedAt, ...body } = p; void updatedBy; void updatedAt;
      await api.put(`/api/platform/plans/${code}`, { ...body, monthlyPrice: String(Number(body.monthlyPrice)), yearlyPrice: String(Number(body.yearlyPrice)), extraPersonPrice: String(Number(body.extraPersonPrice)), extra10gbPrice: String(Number(body.extra10gbPrice)) });
      toast(`${p.name} saved. Existing workspaces get new prices at their next renewal.`, 'success'); await load();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <PageHeader title="Plans and prices" sub="Prices exclude GST. A change reaches existing workspaces at their next renewal, never mid-period." />
      {error && <Alert kind="error">{error}</Alert>}
      {plans.map((p) => (
        <Card key={p.code} title={`${p.name} (${p.code})`} actions={<span className="muted small">{p.updatedBy ? `Changed by ${p.updatedBy}, ${fmtDateTime(p.updatedAt)}` : ''}</span>}>
          <FieldGrid cols={4}>
            <Field label="Name"><input value={p.name} onChange={(e) => set(p.code, { name: e.target.value })} /></Field>
            <Field label={`Monthly (${p.currency})`}><input value={p.monthlyPrice} onChange={(e) => set(p.code, { monthlyPrice: e.target.value })} inputMode="decimal" /></Field>
            <Field label={`Yearly (${p.currency})`}><input value={p.yearlyPrice} onChange={(e) => set(p.code, { yearlyPrice: e.target.value })} inputMode="decimal" /></Field>
            <Field label="Trial days"><input type="number" min={0} value={p.trialDays} onChange={(e) => set(p.code, { trialDays: Number(e.target.value) })} /></Field>
            <Field label="People included"><input type="number" min={1} value={p.peopleIncluded} onChange={(e) => set(p.code, { peopleIncluded: Number(e.target.value) })} /></Field>
            <Field label="Storage (GB)"><input type="number" min={0} value={Math.round(p.storageBytes / 1024 ** 3)} onChange={(e) => set(p.code, { storageBytes: Number(e.target.value) * 1024 ** 3 })} /></Field>
            <Field label="Extra person"><input value={p.extraPersonPrice} onChange={(e) => set(p.code, { extraPersonPrice: e.target.value })} inputMode="decimal" /></Field>
            <Field label="Extra 10 GB"><input value={p.extra10gbPrice} onChange={(e) => set(p.code, { extra10gbPrice: e.target.value })} inputMode="decimal" /></Field>
          </FieldGrid>
          <div className="row">
            {features.map((f) => <label key={f.key} className="row"><input type="checkbox" checked={!!p.features[f.key]} onChange={(e) => set(p.code, { features: { ...p.features, [f.key]: e.target.checked } })} /> {f.label}</label>)}
            <label className="row"><input type="checkbox" checked={p.onSignUp} onChange={(e) => set(p.code, { onSignUp: e.target.checked })} /> Offered on the sign-up page</label>
          </div>
          <div><Button onClick={() => void save(p)}>Save {p.name}</Button></div>
        </Card>
      ))}
    </>
  );
}

interface AuditRow { id: string; at: string; action: string; actor: { name: string | null; type: string }; subject: { type: string; id: string } | null; detail: Record<string, unknown> | null }

export function PlatformAudit() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; rows: AuditRow[] }>();
  useEffect(() => { void api.get<{ total: number; rows: AuditRow[] }>(`/api/platform/audit${qs({ page })}`).then(setData); }, [page]);
  return (
    <>
      <PageHeader title="Platform audit log" sub="Plan and price changes and staff sign-ins." />
      <Card>
        <Table<AuditRow> rows={data?.rows} columns={[
          { label: 'When', render: (r) => fmtDateTime(r.at) },
          { label: 'Who', render: (r) => r.actor.name ?? humanize(r.actor.type) },
          { label: 'What', render: (r) => `${humanize(r.action)}${r.subject ? ` · ${r.subject.id}` : ''}` },
          { label: 'Details', render: (r) => <span className="muted small">{r.detail ? JSON.stringify(r.detail) : ''}</span> },
        ]} />
        {data && <Pager page={page} pageSize={50} total={data.total} onPage={setPage} />}
      </Card>
    </>
  );
}
