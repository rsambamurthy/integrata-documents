/** Who is asking, and may they: the middleware every workspace route uses. */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { HttpError } from '@integrata/server-kit';
import { db, schema } from '../db/index.js';
import { sessions } from '../lib/context.js';
import { permissions, type Permission } from '../lib/permissions.js';
import { accessOf } from './workspaces.js';

/** Loads the person and their workspace into req.me; 403 when the workspace is suspended or they were switched off. */
async function loadMe(req: Request) {
  const s = req.signedIn!;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, s.userId));
  if (!user || !s.tenantId) throw new HttpError(401, 'Please sign in.', undefined, 'SIGNED_OUT');
  const [row] = await db.select({ tenant: schema.tenants, status: schema.memberships.status }).from(schema.memberships)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
    .where(and(eq(schema.memberships.tenantId, s.tenantId), eq(schema.memberships.userId, user.id)));
  if (!row || row.status !== 'ACTIVE') throw new HttpError(403, 'Your access to this workspace has been switched off. Ask your administrator.', undefined, 'MEMBER_DISABLED');
  if (row.tenant.status === 'SUSPENDED') throw new HttpError(403, 'This workspace is suspended. Contact Integrata.', undefined, 'WORKSPACE_SUSPENDED');
  req.me = { user, tenant: row.tenant, ...(await accessOf(row.tenant, user.id)) };
}

/** Signed in to a workspace (two-step done). */
export const signedIn: RequestHandler[] = [
  sessions.require(),
  (req: Request, _res: Response, next: NextFunction) => { loadMe(req).then(() => next(), next); },
];

/** Needs these permissions (all of them, or any with `anyOf`). */
export const can = (need: Permission | Permission[], opts?: { anyOf?: boolean }) => permissions.require((req) => req.me?.permissions, need, opts);
