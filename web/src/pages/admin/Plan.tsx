/** Administration → Plan and billing (read-only: Integrata changes plans for now). */
import { useEffect, useState } from 'react';
import { Alert, Badge, Card, PageHeader, Stat, StatGrid, fmtDate, money } from '@integrata/ui';
import { api } from '../../lib/api';

interface PlanView {
  plan: { code: string; name: string };
  limits: { currency: string; monthlyPrice: string; yearlyPrice: string; peopleIncluded: number; storageBytes: number; extraPersonPrice: string; extra10gbPrice: string; features: { key: string; label: string; on: boolean }[] };
  billingPeriod: 'MONTH' | 'YEAR'; renewsOn: string | null; trialEndsOn: string | null;
}

export function Plan() {
  const [p, setP] = useState<PlanView>();
  const [error, setError] = useState<string>();
  useEffect(() => { api.get<PlanView>('/api/admin/plan').then(setP, (e) => setError(e.message)); }, []);
  if (!p) return error ? <Alert kind="error">{error}</Alert> : null;
  const l = p.limits;
  const price = p.billingPeriod === 'YEAR' ? `${money(l.yearlyPrice, l.currency)} a year` : `${money(l.monthlyPrice, l.currency)} a month`;
  return (
    <>
      <PageHeader title="Plan and billing" sub="To change your plan, write to info@integratatech.ai." />
      <StatGrid>
        <Stat label="Plan" value={p.plan.name} />
        <Stat label={p.trialEndsOn ? 'Trial ends' : 'Price (plus GST)'} value={p.trialEndsOn ? fmtDate(p.trialEndsOn) : price} />
        <Stat label="People included" value={l.peopleIncluded} />
        <Stat label="Storage" value={`${Math.round(l.storageBytes / 1024 ** 3)} GB`} />
      </StatGrid>
      <Card title="What's included">
        <p className="muted">Extra person {money(l.extraPersonPrice, l.currency)} a month · extra 10 GB {money(l.extra10gbPrice, l.currency)} a month{p.renewsOn ? ` · renews ${fmtDate(p.renewsOn)}` : ''}</p>
        <ul>{l.features.map((f) => <li key={f.key}>{f.label} <Badge tone={f.on ? 'success' : 'neutral'}>{f.on ? 'Included' : 'Business plan'}</Badge></li>)}</ul>
      </Card>
    </>
  );
}
