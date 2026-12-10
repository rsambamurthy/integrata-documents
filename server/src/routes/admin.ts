/** Administration: users and invitations, roles, the workspace, sign-in rules, plan, audit log. Mounted at /api/admin. */
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { HttpError, ah, body, z } from '@integrata/server-kit';
import { db, schema } from '../db/index.js';
import { FEATURES } from '../lib/features.js';
import { PRODUCT, audit, link, mailer, record } from '../lib/context.js';
import { permissions } from '../lib/permissions.js';
import { effectiveLimits, planOf } from '../lib/plans.js';
import { can, signedIn } from '../services/access.js';
import { createInvite, deleteRole, listMembers, listRoles, openInvites, saveRole, setMemberRoles, setMemberStatus } from '../services/workspaces.js';

const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);

export function adminRoutes() {
  const r = Router();
  r.use(signedIn);

  /* ---------- Users ---------- */

  r.get('/users', can('admin.users'), ah(async (req, res) => {
    const q = z.object({ search: z.string().max(100).optional(), page, pageSize }).parse(req.query);
    const t = req.me!.tenant;
    const [members, invites, roles] = await Promise.all([listMembers(t.id, q), openInvites(t.id), listRoles(t.id)]);
    res.json({ ...members, invites: invites.map((i) => ({ id: i.id, email: i.email, roleIds: i.roleIds, expiresAt: i.expiresAt })), roles: roles.map((x) => ({ id: x.id, key: x.key, name: x.name })) });
  }));

  r.post('/invites', can('admin.users'), body(z.object({ email: z.email({ error: 'Enter a valid email address' }), roleIds: z.array(z.uuid()).min(1, { error: 'Choose at least one role.' }) })), ah(async (req, res) => {
    const t = req.me!.tenant;
    const { invite, token } = await createInvite(t.id, req.body.email, req.body.roleIds, req.me!.user.id);
    await mailer.send({
      to: invite.email, subject: `${req.me!.user.name} invited you to ${t.name} on ${PRODUCT}`,
      text: `${req.me!.user.name} invited you to ${t.name} on ${PRODUCT}.\n\nAccept within 7 days: ${link(`/invite/${token}`)}\n`,
    });
    await record(req, t.id, 'MEMBER_INVITED', { type: 'invite', id: invite.id }, { email: invite.email });
    res.status(201).json({ id: invite.id });
  }));

  r.delete('/invites/:id', can('admin.users'), ah(async (req, res) => {
    const t = req.me!.tenant;
    const [inv] = await db.select().from(schema.invites).where(eq(schema.invites.id, req.params.id));
    if (!inv || inv.tenantId !== t.id) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
    await db.delete(schema.invites).where(eq(schema.invites.id, inv.id));
    await record(req, t.id, 'INVITE_CANCELLED', { type: 'invite', id: inv.id }, { email: inv.email });
    res.json({ ok: true });
  }));

  r.put('/users/:id/roles', can('admin.users'), body(z.object({ roleIds: z.array(z.uuid()) })), ah(async (req, res) => {
    await setMemberRoles(req.me!.tenant.id, req.params.id, req.body.roleIds);
    await record(req, req.me!.tenant.id, 'MEMBER_ROLES_CHANGED', { type: 'user', id: req.params.id }, { roleIds: req.body.roleIds });
    res.json({ ok: true });
  }));

  r.put('/users/:id/status', can('admin.users'), body(z.object({ status: z.enum(['ACTIVE', 'DISABLED']) })), ah(async (req, res) => {
    await setMemberStatus(req.me!.tenant.id, req.params.id, req.body.status, req.me!.user.id);
    await record(req, req.me!.tenant.id, req.body.status === 'DISABLED' ? 'MEMBER_DISABLED' : 'MEMBER_ENABLED', { type: 'user', id: req.params.id });
    res.json({ ok: true });
  }));

  /* ---------- Roles ---------- */

  r.get('/roles', can(['admin.roles', 'admin.users'], { anyOf: true }), ah(async (req, res) => {
    // Built-in roles in the catalogue's order, then the workspace's own; only permissions the plan has are shown
    // (others a role holds are kept for a later upgrade).
    const order = (key: string) => { const i = permissions.roles.findIndex((x) => x.key === key); return i < 0 ? 99 : i; };
    const roles = (await listRoles(req.me!.tenant.id)).sort((a, b) => order(a.key) - order(b.key));
    const shown = (list: string[]) => permissions.normalise(list).filter((p) => permissions.inPlan(p, req.me!.features));
    res.json({
      roles: roles.map((x) => ({ id: x.id, key: x.key, name: x.name, description: x.description, permissions: shown(x.permissions), locked: x.locked, builtIn: x.builtIn })),
      catalogue: permissions.visible(req.me!.features).map((g) => ({ name: g.name, items: g.items.map((i) => ({ code: i.code, label: i.label, requires: i.requires ?? [] })) })),
    });
  }));

  const roleBody = z.object({ name: z.string().trim().min(1).max(60), description: z.string().trim().max(200).nullish(), permissions: z.array(z.string().max(60)).max(100) });
  r.post('/roles', can('admin.roles'), body(roleBody), ah(async (req, res) => {
    const role = await saveRole(req.me!.tenant.id, null, req.body, req.me!.features);
    await record(req, req.me!.tenant.id, 'ROLE_CREATED', { type: 'role', id: role.id }, { name: role.name, permissions: role.permissions });
    res.status(201).json({ id: role.id });
  }));
  r.put('/roles/:id', can('admin.roles'), body(roleBody), ah(async (req, res) => {
    const role = await saveRole(req.me!.tenant.id, req.params.id, req.body, req.me!.features);
    await record(req, req.me!.tenant.id, 'ROLE_CHANGED', { type: 'role', id: role.id }, { name: role.name, permissions: role.permissions });
    res.json({ ok: true });
  }));
  r.delete('/roles/:id', can('admin.roles'), ah(async (req, res) => {
    const role = await deleteRole(req.me!.tenant.id, req.params.id);
    await record(req, req.me!.tenant.id, 'ROLE_DELETED', { type: 'role', id: role.id }, { name: role.name });
    res.json({ ok: true });
  }));

  /* ---------- Workspace and sign-in ---------- */

  r.get('/workspace', can('admin.workspace'), ah(async (req, res) => {
    const t = req.me!.tenant;
    res.json({ name: t.name, slug: t.slug, requireTwoStep: t.requireTwoStep, passwordPolicy: t.passwordPolicy, integrataLinked: !!t.integrataOrgId });
  }));

  r.patch('/workspace', can('admin.workspace'), body(z.object({
    name: z.string().trim().min(2).max(120).optional(),
    requireTwoStep: z.boolean().optional(),
    passwordPolicy: z.enum(['EVERYONE', 'ADMINS', 'OFF']).optional(),
  })), ah(async (req, res) => {
    const t = req.me!.tenant;
    const b = req.body as { name?: string; requireTwoStep?: boolean; passwordPolicy?: 'EVERYONE' | 'ADMINS' | 'OFF' };
    if (b.passwordPolicy && b.passwordPolicy !== 'EVERYONE' && !t.integrataOrgId) {
      throw new HttpError(400, 'Link the workspace to Integrata first, so people can still sign in.', undefined, 'INTEGRATA_NOT_LINKED');
    }
    if (b.requireTwoStep && !req.me!.user.totpSecret && !req.signedIn!.sso) {
      throw new HttpError(400, 'Set up two-step sign-in for yourself first (My account), so you are not locked out.', undefined, 'TWO_STEP_SELF');
    }
    if (!Object.values(b).some((v) => v !== undefined)) { res.json({ ok: true }); return; }
    await db.update(schema.tenants).set(b).where(eq(schema.tenants.id, t.id));
    await record(req, t.id, 'WORKSPACE_CHANGED', { type: 'workspace', id: t.id }, b);
    res.json({ ok: true });
  }));

  r.post('/workspace/unlink-integrata', can('admin.workspace'), ah(async (req, res) => {
    const t = req.me!.tenant;
    await db.update(schema.tenants).set({ integrataOrgId: null, passwordPolicy: 'EVERYONE' }).where(eq(schema.tenants.id, t.id));
    await record(req, t.id, 'INTEGRATA_UNLINKED', { type: 'workspace', id: t.id });
    res.json({ ok: true });
  }));

  r.get('/plan', can('billing.manage'), ah(async (req, res) => {
    const t = req.me!.tenant;
    const plan = await planOf(t.planCode);
    const limits = effectiveLimits(plan, t);
    res.json({
      plan: { code: plan.code, name: plan.name },
      limits: { ...limits, features: Object.entries(limits.features).map(([k, on]) => ({ key: k, label: FEATURES[k as keyof typeof FEATURES], on })) },
      billingPeriod: t.billingPeriod, renewsOn: t.renewsOn, trialEndsOn: t.trialEndsOn,
    });
  }));

  /* ---------- Audit log ---------- */

  r.get('/audit', can('audit.view'), ah(async (req, res) => {
    const q = z.object({ action: z.string().max(64).optional(), page, pageSize }).parse(req.query);
    const out = await audit.list(req.me!.tenant.id, q);
    res.json({ total: out.total, rows: out.rows.map((x) => ({ id: x.id, at: x.at, action: x.action, actor: x.actor, subject: x.subject, detail: x.detail })) });
  }));

  return r;
}
