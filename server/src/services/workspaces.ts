/**
 * Workspaces, people, roles and invites — the rules every route uses, so the screens, the platform console and the
 * command line can't drift apart.
 */
import crypto from 'node:crypto';
import { and, asc, count, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { HttpError, hashPassword, newToken, sha256 } from '@integrata/server-kit';
import { db, schema } from '../db/index.js';
import type { Role, Tenant, User } from '../db/schema.js';
import { resolveFeatures } from '../lib/features.js';
import { permissions, type Permission } from '../lib/permissions.js';
import { planOf, priceLockOf } from '../lib/plans.js';

export const normaliseEmail = (e: string) => e.trim().toLowerCase();

/** A URL-safe workspace id from its name, unique ("park-avenue", "park-avenue-2"). */
export async function freeSlug(name: string) {
  const base = name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) || 'workspace';
  for (let i = 1; i < 1000; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const [hit] = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.slug, slug));
    if (!hit) return slug;
  }
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** The workspace's roles from the built-in list (only those its plan allows); missing ones are added. */
export async function ensureRoles(tenantId: string, features: Record<string, boolean>) {
  const want = permissions.rolesFor(features);
  const have = await db.select({ key: schema.roles.key }).from(schema.roles).where(eq(schema.roles.tenantId, tenantId));
  const missing = want.filter((r) => !have.some((h) => h.key === r.key));
  if (missing.length) {
    await db.insert(schema.roles).values(missing.map((r) => ({
      tenantId, key: r.key, name: r.name, description: r.description ?? null, permissions: permissions.roleDefaults(r.key), locked: !!r.locked, builtIn: true,
    }))).onConflictDoNothing();
  }
}

/** Sign-up: a new workspace on a plan, its first person as Administrator. */
export async function createWorkspace(o: { name: string; planCode: string; owner: { name: string; email: string; password?: string | null; integrataSub?: string | null } }) {
  const email = normaliseEmail(o.owner.email);
  const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  if (existing) throw new HttpError(409, 'There is already an account for this email address. Sign in instead.', undefined, 'EMAIL_TAKEN');
  const plan = await planOf(o.planCode);
  const now = new Date();
  const slug = await freeSlug(o.name);
  return db.transaction(async (tx) => {
    const [tenant] = await tx.insert(schema.tenants).values({
      name: o.name.trim(), slug, planCode: plan.code, trialEndsOn: plan.trialDays ? addDays(now, plan.trialDays) : null,
      renewsOn: plan.trialDays ? null : addDays(now, 30), priceLock: priceLockOf(plan),
    }).returning();
    const [user] = await tx.insert(schema.users).values({
      email, name: o.owner.name.trim(), passwordHash: o.owner.password ? await hashPassword(o.owner.password) : null, integrataSub: o.owner.integrataSub ?? null,
    }).returning();
    await tx.insert(schema.memberships).values({ tenantId: tenant.id, userId: user.id });
    const features = resolveFeatures(plan.features);
    const roleRows = permissions.rolesFor(features).map((r) => ({
      tenantId: tenant.id, key: r.key, name: r.name, description: r.description ?? null, permissions: permissions.roleDefaults(r.key), locked: !!r.locked, builtIn: true,
    }));
    const inserted = await tx.insert(schema.roles).values(roleRows).returning();
    const admin = inserted.find((r) => r.key === 'ADMINISTRATOR')!;
    await tx.insert(schema.memberRoles).values({ tenantId: tenant.id, userId: user.id, roleId: admin.id });
    return { tenant, user, plan };
  });
}

/** The person's active workspaces, most recently created first. */
export async function workspacesOf(userId: string) {
  return db.select({ tenant: schema.tenants }).from(schema.memberships)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
    .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.status, 'ACTIVE')))
    .orderBy(asc(schema.tenants.name))
    .then((rows) => rows.map((r) => r.tenant));
}

export async function rolesOf(tenantId: string, userId: string): Promise<Role[]> {
  const rows = await db.select({ role: schema.roles }).from(schema.memberRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.memberRoles.roleId))
    .where(and(eq(schema.memberRoles.tenantId, tenantId), eq(schema.memberRoles.userId, userId)));
  return rows.map((r) => r.role);
}

/** What a person may do in a workspace: their roles' permissions, limited to the plan's features. */
export async function accessOf(tenant: Tenant, userId: string) {
  const plan = await planOf(tenant.planCode);
  const features = resolveFeatures(plan.features);
  const roles = await rolesOf(tenant.id, userId);
  const perms = permissions.effective(roles.flatMap((r) => r.permissions), features) as Set<Permission>;
  return { permissions: perms, features, roleKeys: roles.map((r) => r.key) };
}

export const isAdministrator = (roleKeys: string[]) => roleKeys.includes('ADMINISTRATOR');

/** May this person sign in to this workspace with a password (Administration → Sign-in)? */
export function passwordAllowed(tenant: Tenant, roleKeys: string[]) {
  if (tenant.passwordPolicy === 'OFF') return false;
  if (tenant.passwordPolicy === 'ADMINS') return isAdministrator(roleKeys);
  return true;
}

/* ---------- People in a workspace ---------- */

export async function listMembers(tenantId: string, q: { search?: string; page: number; pageSize: number }) {
  const where = and(
    eq(schema.memberships.tenantId, tenantId),
    q.search ? or(ilike(schema.users.name, `%${q.search}%`), ilike(schema.users.email, `%${q.search}%`)) : undefined,
  );
  const [{ n }] = await db.select({ n: count() }).from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId)).where(where);
  const rows = await db.select({ user: schema.users, status: schema.memberships.status, since: schema.memberships.createdAt })
    .from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId)).where(where)
    .orderBy(asc(schema.users.name)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const ids = rows.map((r) => r.user.id);
  const links = ids.length ? await db.select({ userId: schema.memberRoles.userId, roleId: schema.memberRoles.roleId }).from(schema.memberRoles)
    .where(and(eq(schema.memberRoles.tenantId, tenantId), inArray(schema.memberRoles.userId, ids))) : [];
  return {
    total: n,
    rows: rows.map((r) => ({
      id: r.user.id, name: r.user.name, email: r.user.email, status: r.status, since: r.since, lastSignInAt: r.user.lastSignInAt,
      twoStep: !!r.user.totpSecret, integrata: !!r.user.integrataSub, roleIds: links.filter((l) => l.userId === r.user.id).map((l) => l.roleId),
    })),
  };
}

async function activeAdmins(tenantId: string, except?: string) {
  const rows = await db.select({ userId: schema.memberRoles.userId }).from(schema.memberRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.memberRoles.roleId))
    .innerJoin(schema.memberships, and(eq(schema.memberships.tenantId, schema.memberRoles.tenantId), eq(schema.memberships.userId, schema.memberRoles.userId)))
    .where(and(eq(schema.memberRoles.tenantId, tenantId), eq(schema.roles.key, 'ADMINISTRATOR'), eq(schema.memberships.status, 'ACTIVE')));
  return rows.filter((r) => r.userId !== except).length;
}

async function checkRoleIds(tenantId: string, roleIds: string[]) {
  if (!roleIds.length) throw new HttpError(400, 'Choose at least one role.', undefined, 'NO_ROLE');
  const found = await db.select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.tenantId, tenantId), inArray(schema.roles.id, roleIds)));
  if (found.length !== new Set(roleIds).size) throw new HttpError(400, 'One of those roles does not exist.', undefined, 'UNKNOWN_ROLE');
}

async function memberOrNotFound(tenantId: string, userId: string) {
  const [m] = await db.select().from(schema.memberships).where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.userId, userId)));
  if (!m) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
  return m;
}

export async function setMemberRoles(tenantId: string, userId: string, roleIds: string[]) {
  await memberOrNotFound(tenantId, userId);
  await checkRoleIds(tenantId, roleIds);
  const adminRole = (await db.select().from(schema.roles).where(and(eq(schema.roles.tenantId, tenantId), eq(schema.roles.key, 'ADMINISTRATOR'))))[0];
  if (adminRole && !roleIds.includes(adminRole.id) && (await activeAdmins(tenantId, userId)) === 0) {
    throw new HttpError(400, 'A workspace needs at least one administrator.', undefined, 'LAST_ADMIN');
  }
  await db.transaction(async (tx) => {
    await tx.delete(schema.memberRoles).where(and(eq(schema.memberRoles.tenantId, tenantId), eq(schema.memberRoles.userId, userId)));
    await tx.insert(schema.memberRoles).values([...new Set(roleIds)].map((roleId) => ({ tenantId, userId, roleId })));
  });
}

export async function setMemberStatus(tenantId: string, userId: string, status: 'ACTIVE' | 'DISABLED', by: string) {
  await memberOrNotFound(tenantId, userId);
  if (status === 'DISABLED') {
    if (userId === by) throw new HttpError(400, 'You cannot switch yourself off.', undefined, 'SELF');
    if ((await activeAdmins(tenantId, userId)) === 0) throw new HttpError(400, 'A workspace needs at least one administrator.', undefined, 'LAST_ADMIN');
  }
  await db.update(schema.memberships).set({ status }).where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.userId, userId)));
}

/* ---------- Invites ---------- */

const INVITE_DAYS = 7;

export async function createInvite(tenantId: string, email: string, roleIds: string[], invitedBy: string) {
  email = normaliseEmail(email);
  await checkRoleIds(tenantId, roleIds);
  const [member] = await db.select({ id: schema.users.id }).from(schema.users)
    .innerJoin(schema.memberships, and(eq(schema.memberships.userId, schema.users.id), eq(schema.memberships.tenantId, tenantId)))
    .where(eq(schema.users.email, email));
  if (member) throw new HttpError(409, 'This person is already in the workspace.', undefined, 'ALREADY_MEMBER');
  // A new invite replaces an open one for the same address.
  await db.delete(schema.invites).where(and(eq(schema.invites.tenantId, tenantId), eq(schema.invites.email, email), isNull(schema.invites.acceptedAt)));
  const token = newToken();
  const [invite] = await db.insert(schema.invites).values({
    tenantId, email, roleIds, tokenHash: sha256(token), invitedBy, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
  }).returning();
  return { invite, token };
}

export const openInvites = (tenantId: string) => db.select().from(schema.invites)
  .where(and(eq(schema.invites.tenantId, tenantId), isNull(schema.invites.acceptedAt), sql`${schema.invites.expiresAt} > now()`))
  .orderBy(asc(schema.invites.email));

export async function inviteByToken(token: string) {
  const [row] = await db.select({ invite: schema.invites, tenant: schema.tenants }).from(schema.invites)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.invites.tenantId)).where(eq(schema.invites.tokenHash, sha256(token)));
  if (!row || row.invite.acceptedAt || row.invite.expiresAt < new Date()) {
    throw new HttpError(404, 'This invitation has expired or was already used. Ask for a new one.', undefined, 'INVITE_INVALID');
  }
  const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, row.invite.email));
  return { ...row, existingUser: !!existing };
}

/** Joins the workspace (the caller has checked who the person is). */
export async function acceptInvite(inviteId: string, user: User) {
  const [invite] = await db.select().from(schema.invites).where(eq(schema.invites.id, inviteId));
  if (!invite) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
  await db.transaction(async (tx) => {
    await tx.insert(schema.memberships).values({ tenantId: invite.tenantId, userId: user.id }).onConflictDoUpdate({
      target: [schema.memberships.tenantId, schema.memberships.userId], set: { status: 'ACTIVE' },
    });
    const valid = await tx.select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.tenantId, invite.tenantId), inArray(schema.roles.id, invite.roleIds)));
    if (valid.length) await tx.insert(schema.memberRoles).values(valid.map((r) => ({ tenantId: invite.tenantId, userId: user.id, roleId: r.id }))).onConflictDoNothing();
    await tx.update(schema.invites).set({ acceptedAt: new Date() }).where(eq(schema.invites.id, invite.id));
  });
  return invite;
}

/* ---------- Roles ---------- */

export const listRoles = (tenantId: string) => db.select().from(schema.roles).where(eq(schema.roles.tenantId, tenantId)).orderBy(asc(schema.roles.createdAt), asc(schema.roles.name));

export async function saveRole(tenantId: string, id: string | null, o: { name: string; description?: string | null; permissions: string[] }, features: Record<string, boolean>) {
  // Only permissions the plan has can be given; ones a role already has are kept for a later upgrade.
  const wanted = permissions.normalise(o.permissions).filter((p) => permissions.inPlan(p, features));
  if (!id) {
    const key = `CUSTOM_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const [role] = await db.insert(schema.roles).values({ tenantId, key, name: o.name.trim(), description: o.description ?? null, permissions: wanted }).returning();
    return role;
  }
  const [role] = await db.select().from(schema.roles).where(and(eq(schema.roles.tenantId, tenantId), eq(schema.roles.id, id)));
  if (!role) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
  if (role.locked) throw new HttpError(400, `${role.name} can't be changed.`, undefined, 'ROLE_LOCKED');
  const kept = role.permissions.filter((p) => permissions.has(p) && !permissions.inPlan(p as Permission, features));
  const [saved] = await db.update(schema.roles).set({ name: o.name.trim(), description: o.description ?? null, permissions: [...new Set([...wanted, ...kept])] })
    .where(eq(schema.roles.id, id)).returning();
  return saved;
}

export async function deleteRole(tenantId: string, id: string) {
  const [role] = await db.select().from(schema.roles).where(and(eq(schema.roles.tenantId, tenantId), eq(schema.roles.id, id)));
  if (!role) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
  if (role.builtIn) throw new HttpError(400, 'Built-in roles can be changed but not removed.', undefined, 'ROLE_BUILT_IN');
  const [{ n }] = await db.select({ n: count() }).from(schema.memberRoles).where(eq(schema.memberRoles.roleId, id));
  if (n > 0) throw new HttpError(400, `${role.name} is given to ${n} ${n === 1 ? 'person' : 'people'}. Take it away from them first.`, undefined, 'ROLE_IN_USE');
  await db.delete(schema.roles).where(eq(schema.roles.id, id));
  return role;
}
