/** Pages before sign-in: sign in, sign up, two-step, and accepting an invitation. */
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Alert, Button, Field, OtpInput, PublicPage, RecoveryCodes, Spinner, TwoStepSetup, money } from '@integrata/ui';
import { api } from '../lib/api';
import { useSession } from '../lib/session';

const BRAND = 'Integrata Documents';
type Next = 'DONE' | 'TWO_STEP' | 'SET_UP_TWO_STEP';

/** Where to go after sign-in: only our own pages. */
const safeNext = (n: string | null) => (n && /^\/(?!\/)/.test(n) && !n.startsWith('/sign-in') ? n : '/documents');

function useAfterSignIn() {
  const { refresh } = useSession();
  const nav = useNavigate();
  const [params] = useSearchParams();
  return async (next: Next) => {
    const to = safeNext(params.get('next'));
    if (next === 'DONE') { await refresh(); nav(to, { replace: true }); }
    else nav(`/two-step?mode=${next === 'TWO_STEP' ? 'code' : 'setup'}&next=${encodeURIComponent(to)}`, { replace: true });
  };
}

export function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [integrata, setIntegrata] = useState(false);
  const [params] = useSearchParams();
  const after = useAfterSignIn();
  useEffect(() => { api.get<{ enabled: boolean }>('/api/auth/integrata/info').then((r) => setIntegrata(r.enabled), () => {}); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(undefined);
    try { await after((await api.post<{ next: Next }>('/api/auth/sign-in', { email, password })).next); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const next = safeNext(params.get('next'));
  return (
    <PublicPage brand={BRAND} title="Sign in" foot={<>New here? <Link to="/sign-up">Create a workspace</Link></>}>
      {params.get('integrataError') && <Alert kind="error">{params.get('integrataError')}</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      {integrata && <><a className="btn btn-secondary block" href={`/api/auth/integrata/start?next=${encodeURIComponent(next)}`}>Sign in with Integrata</a><p className="muted small center">or with your password</p></>}
      <form onSubmit={submit} className="stack">
        <Field label="Email"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <Button type="submit" busy={busy}>Sign in</Button>
      </form>
    </PublicPage>
  );
}

interface PlanOffer { code: string; name: string; monthlyPrice: string; trialDays: number; peopleIncluded: number; storageBytes: number }

export function SignUp() {
  const [f, setF] = useState({ company: '', name: '', email: '', password: '', plan: 'trial' });
  const [plans, setPlans] = useState<PlanOffer[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { setMe } = useSession();
  const nav = useNavigate();
  useEffect(() => { api.get<PlanOffer[]>('/api/auth/plans').then(setPlans, () => {}); }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(undefined);
    try { setMe(await api.post('/api/auth/sign-up', f)); nav('/documents', { replace: true }); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const gb = (b: number) => `${Math.round(b / 1024 ** 3)} GB`;
  return (
    <PublicPage brand={BRAND} title="Create your workspace" sub="Keep your company's documents in one place: folders, versions, who can see what, and who did what." foot={<>Already have an account? <Link to="/sign-in">Sign in</Link></>}>
      {error && <Alert kind="error">{error}</Alert>}
      <form onSubmit={submit} className="stack">
        <Field label="Company or association" required><input value={f.company} onChange={set('company')} required maxLength={120} /></Field>
        <Field label="Your name" required><input value={f.name} onChange={set('name')} required maxLength={120} autoComplete="name" /></Field>
        <Field label="Work email" required><input type="email" value={f.email} onChange={set('email')} required autoComplete="email" /></Field>
        <Field label="Password" required help="At least 10 characters with letters and numbers, or 16 characters of anything."><input type="password" value={f.password} onChange={set('password')} required autoComplete="new-password" /></Field>
        {plans.length > 0 && (
          <Field label="Plan">
            <select value={f.plan} onChange={set('plan')}>
              {plans.map((p) => <option key={p.code} value={p.code}>{p.trialDays ? `${p.name} — free for ${p.trialDays} days` : `${p.name} — ${money(p.monthlyPrice, 'INR')} a month + GST`} · {p.peopleIncluded} people · {gb(p.storageBytes)}</option>)}
            </select>
          </Field>
        )}
        <Button type="submit" busy={busy}>Create workspace</Button>
      </form>
    </PublicPage>
  );
}

/** The two-step page: enter a code, or set up an authenticator when the workspace requires it. */
export function TwoStep() {
  const [params] = useSearchParams();
  const mode = params.get('mode') === 'setup' ? 'setup' : 'code';
  const { refresh } = useSession();
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ pending: string; qrDataUrl: string; otpauthUrl: string }>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get('next'));
  useEffect(() => { if (mode === 'setup') api.post<typeof setup>('/api/auth/two-step/setup').then(setSetup, (e) => setError(e.message)); }, [mode]);
  const finish = async () => { await refresh(); nav(next, { replace: true }); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(undefined); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const secret = setup ? new URL(setup.otpauthUrl).searchParams.get('secret') ?? '' : '';

  if (codes) return (
    <PublicPage brand={BRAND} title="Keep your recovery codes">
      <RecoveryCodes codes={codes}><p className="muted small">Each code works once if you lose your phone.</p></RecoveryCodes>
      <Button onClick={finish}>Continue</Button>
    </PublicPage>
  );
  return (
    <PublicPage brand={BRAND} title={mode === 'setup' ? 'Set up two-step sign-in' : 'Two-step sign-in'} sub={mode === 'setup' ? 'Your workspace asks everyone to use an authenticator app.' : 'Enter the 6-digit code from your authenticator app, or a recovery code.'} foot={<Link to="/sign-in">Back to sign in</Link>}>
      {error && <Alert kind="error">{error}</Alert>}
      {mode === 'setup'
        ? setup ? <TwoStepSetup qr={setup.qrDataUrl} secret={secret} code={code} onCode={setCode} busy={busy} onSubmit={() => run(async () => setCodes((await api.post<{ recoveryCodes: string[] }>('/api/auth/two-step/confirm', { pending: setup.pending, code })).recoveryCodes))} /> : <Spinner />
        : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post('/api/auth/two-step', { code }); await finish(); }); }}>
            <Field label="Code"><OtpInput value={code} onChange={setCode} autoFocus /></Field>
            <Button type="submit" busy={busy}>Continue</Button>
          </form>
        )}
    </PublicPage>
  );
}

export function AcceptInvite() {
  const { token = '' } = useParams();
  const [info, setInfo] = useState<{ workspace: string; email: string; existingUser: boolean }>();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const after = useAfterSignIn();
  useEffect(() => { api.get<typeof info>(`/api/auth/invites/${encodeURIComponent(token)}`).then(setInfo, (e) => setError(e.message)); }, [token]);
  if (!info) return <PublicPage brand={BRAND} title="Invitation">{error ? <Alert kind="error">{error}</Alert> : <Spinner />}</PublicPage>;
  return (
    <PublicPage brand={BRAND} title={`Join ${info.workspace}`} sub={info.existingUser ? `Sign in as ${info.email} to join.` : `Set up your account for ${info.email}.`}>
      {error && <Alert kind="error">{error}</Alert>}
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(undefined);
        try { await after((await api.post<{ next: Next }>(`/api/auth/invites/${encodeURIComponent(token)}`, info.existingUser ? { password } : { name, password })).next); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>
        {!info.existingUser && <Field label="Your name" required><input value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" /></Field>}
        <Field label="Password" required help={info.existingUser ? undefined : 'At least 10 characters with letters and numbers, or 16 characters of anything.'}>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete={info.existingUser ? 'current-password' : 'new-password'} />
        </Field>
        <Button type="submit" busy={busy}>Join {info.workspace}</Button>
      </form>
    </PublicPage>
  );
}
