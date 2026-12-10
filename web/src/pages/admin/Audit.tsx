/** Administration → Audit log: every change in the workspace, newest first. */
import { useEffect, useState } from 'react';
import { Alert, Card, PageHeader, Pager, Table, fmtDateTime, humanize } from '@integrata/ui';
import { api, qs } from '../../lib/api';

interface Row { id: string; at: string; action: string; actor: { type: string; name: string | null }; subject: { type: string; id: string } | null; detail: Record<string, unknown> | null }

export function Audit() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; rows: Row[] }>();
  const [error, setError] = useState<string>();
  useEffect(() => { api.get<{ total: number; rows: Row[] }>(`/api/admin/audit${qs({ page, pageSize: 50 })}`).then(setData, (e) => setError(e.message)); }, [page]);
  return (
    <>
      <PageHeader title="Audit log" sub="Every sign-in and change in this workspace. Entries can't be changed or removed." />
      {error && <Alert kind="error">{error}</Alert>}
      <Card>
        <Table<Row> rows={data?.rows} columns={[
          { label: 'When', render: (r) => fmtDateTime(r.at) },
          { label: 'Who', render: (r) => r.actor.name ?? humanize(r.actor.type) },
          { label: 'What', render: (r) => humanize(r.action) },
          { label: 'Details', render: (r) => <span className="muted small">{r.detail ? Object.entries(r.detail).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ') : ''}</span> },
        ]} />
        {data && <Pager page={page} pageSize={50} total={data.total} onPage={setPage} />}
      </Card>
    </>
  );
}
