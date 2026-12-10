/** Documents — the folder browser arrives in release step 3; until then the workspace is set up and ready. */
import { Link } from 'react-router-dom';
import { Card, Empty, PageHeader } from '@integrata/ui';
import { useCan, useMe } from '../lib/session';

export function Documents() {
  const me = useMe();
  const can = useCan();
  return (
    <>
      <PageHeader title="Documents" sub={me.workspace.name} />
      <Card>
        <Empty>
          Folders and uploads are coming in the next release.
          {can('admin.users') && <> Meanwhile, <Link to="/admin/users">invite your team</Link> and set their roles.</>}
        </Empty>
      </Card>
    </>
  );
}
