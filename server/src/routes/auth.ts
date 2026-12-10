/**
 * Sign-up, sign-in (password + two-step, or Integrata), invitations, switching workspace and the person's own account.
 * Mounted at /api/auth and /api/me.
 */
import { Router, type Request, type Response } from 'express';
import { and, eq } from 'drizzle-orm';
import {
  HttpError, ah, assertStrongPassword, body, checkPassword, companyToLink, hashPassword, integrataRoutes, logger, matchIntegrataUser,
  newTenantAlert, platformAlertRecipients, rateLimit, z,
} from '@integrata/server-kit';
import { db, schema } from '../db/index.js';
import type { Tenant, User } from '../db/schema.js';
import { env } from '../env.js';
import { PRODUCT, audit, integrata, link, mailer, record, sessions } from '../lib/context.js';
import { listPlans } from '../lib/plans.js';
import { signedIn } from '../services/access.js';
import { checkCode, confirmSetup, startSetup } from '../services/twoStep.js';
import { accessOf, acceptInvite, createWorkspace, inviteByToken, normaliseEmail, passwordAllowed, rolesOf, workspacesOf } from '../services/workspaces.js';

const email = z.email({ error: 'Enter a valid email address' }).max(200);
const password = z.string().min(1, { error: 'Enter your password' }).max(200);
const signInLimit = rateLimit({ windowMs: 15 * 60_000, max: 10, key: (req) => `${req.ip}|signin|${String(req.body?.email ?? '').toLowerCase()}` });
const codeLimit = rateLimit({ windowMs: 15 * 60_000, max: 10, key: (req) => `${req.ip}|code|${req.signedIn?.id ?? ''}` });
const signUpLimit = rateLimit({ windowMs: 60 * 60_000, max: 5 });

/** What the screens need about the signed-in person. */
export async function meView(user: User, tenant: Tenant) {
  const access = await accessOf(tenant, user.id);
  return {
    user: { id: user.id, name: user.name, email: user.email, twoStep: !!user.totpSecret, integrata: !!user.integrataSub },
    workspace: { id: tenant.id, name: tenant.name, slug: tenant.slug, plan: tenant.planCode, trialEndsOn: tenant.trialEndsOn, requireTwoStep: tenant.requireTwoStep },
    workspaces: (await workspacesOf(user.id)).filter((t) => t.status === 'ACTIVE').map((t) => ({ id: t.id, name: t.name })),
    permissions: [...access.permissions],
    features: access.features,
    roles: access.roleKeys,
  };
}

/** After the password: the next step for this person in this workspace. */
type Next = 'DONE' | 'TWO_STEP' | 'SET_UP_TWO_STEP';
const nextStep = (user: User, tenant: Tenant): Next => (user.totpSecret ? 'TWO_STEP' : tenant.requireTwoStep ? 'SET_UP_TWO_STEP' : 'DONE');

async function startFor(req: Request, res: Response, user: User, tenant: Tenant, amr: string[], opts: { mfaDone?: boolean; sso?: boolean } = {}) {
  const step: Next = opts.mfaDone ? 'DONE' : nextStep(user, tenant);
  await sessions.start(req, res, { userId: user.id, tenantId: tenant.id, mfaDone: step === 'DONE', amr, sso: opts.sso });
  await db.update(schema.users).set({ lastSignInAt: new Date() }).where(eq(schema.users.id, user.id));
  await audit.write({ tenantId: tenant.id, actor: { type: 'USER', id: user.id, name: user.name }, action: 'SIGNED_IN', detail: { amr, step }, ip: req.ip ?? null });
  return step;
}

/** The first workspace this person may enter with a password. */
async function passwordWorkspace(user: User) {
  for (const t of await workspacesOf(user.id)) {
    if (t.status !== 'ACTIVE') continue;
    if (passwordAllowed(t, (await rolesOf(t.id, user.id)).map((r) => r.key))) return t;
  }
  return undefined;
}

export function authRoutes() {
  const r = Router();

  r.get('/plans', ah(async (_req, res) => {
    res.json((await listPlans()).filter((p) => p.onSignUp).map((p) => ({ code: p.code, name: p.name, monthlyPrice: p.monthlyPrice, trialDays: p.trialDays, peopleIncluded: p.peopleIncluded, storageBytes: p.storageBytes })));
  }));

  r.post('/sign-up', signUpLimit, body(z.object({
    company: z.string().trim().min(2, { error: 'Enter your company or association name' }).max(120),
    name: z.string().trim().min(1, { error: 'Enter your name' }).max(120),
    email, password: z.string().max(200),
    plan: z.string().default('trial'),
  })), ah(async (req, res) => {
    const b = req.body;
    assertStrongPassword(b.password);
    const plans = (await listPlans()).filter((p) => p.onSignUp);
    if (!plans.some((p) => p.code === b.plan)) throw new HttpError(400, 'Choose one of the plans offered.', undefined, 'PLAN_NOT_OFFERED');
    const { tenant, user, plan } = await createWorkspace({ name: b.company, planCode: b.plan, owner: { name: b.name, email: b.email, password: b.password } });
    await audit.write({ tenantId: tenant.id, actor: { type: 'USER', id: user.id, name: user.name }, action: 'WORKSPACE_CREATED', subject: { type: 'workspace', id: tenant.id }, detail: { plan: plan.code }, ip: req.ip ?? null });
    await startFor(req, res, user, tenant, ['pwd'], { mfaDone: true });
    await mailer.send({ to: user.email, subject: `Welcome to ${PRODUCT}`, text: `Hello ${user.name},\n\n${tenant.name} is ready on ${PRODUCT}.\nSign in: ${link('/sign-in')}\n` }).catch((e) => logger.warn({ err: e }, 'welcome mail failed'));
    const alert = newTenantAlert({ product: PRODUCT, tenant: tenant.name, slug: tenant.slug, owner: { name: user.name, email: user.email }, plan: plan.name, trialEndsAt: tenant.trialEndsOn ? new Date(tenant.trialEndsOn) : null, link: link(`/platform/workspaces/${tenant.id}`) });
    for (const to of platformAlertRecipients(env.PLATFORM_ALERT_EMAILS)) await mailer.send({ to, subject: alert.subject, text: alert.text }).catch(() => {});
    res.status(201).json(await meView(user, tenant));
  }));

  r.post('/sign-in', signInLimit, body(z.object({ email, password })), ah(async (req, res) => {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, normaliseEmail(req.body.email)));
    const ok = await checkPassword(req.body.password, user?.passwordHash);
    if (!user || !ok) throw new HttpError(401, 'That email address and password don’t match.', undefined, 'SIGN_IN_FAILED');
    const tenant = await passwordWorkspace(user);
    if (!tenant) throw new HttpError(403, integrata ? 'Your workspace uses Sign in with Integrata. Use that button instead.' : 'You don’t have access to a workspace. Ask your administrator.', undefined, 'NO_WORKSPACE');
    res.json({ next: await startFor(req, res, user, tenant, ['pwd']) });
  }));

  r.post('/two-step', sessions.require({ allowPendingTwoStep: true }), codeLimit, body(z.object({ code: z.string().max(20) })), ah(async (req, res) => {
    const s = req.signedIn!;
    if (s.mfaDone) { res.json({ next: 'DONE' }); return; }
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, s.userId));
    const result = checkCode(user.totpSecret, user.recoveryCodes, req.body.code);
    if (!result.ok) {
      await audit.write({ tenantId: s.tenantId, actor: { type: 'USER', id: user.id, name: user.name }, action: 'TWO_STEP_FAILED', ip: req.ip ?? null });
      throw new HttpError(400, 'That code is not right.', undefined, 'CODE_WRONG');
    }
    if (result.remaining) await db.update(schema.users).set({ recoveryCodes: result.remaining }).where(eq(schema.users.id, user.id));
    await sessions.finishTwoStep(s.id, result.amr);
    await audit.write({ tenantId: s.tenantId, actor: { type: 'USER', id: user.id, name: user.name }, action: result.remaining ? 'RECOVERY_CODE_USED' : 'TWO_STEP_DONE', ip: req.ip ?? null });
    res.json({ next: 'DONE', recoveryCodesLeft: result.remaining?.length });
  }));

  // Setting up two-step: from the account page, or while signing in to a workspace that requires it.
  r.post('/two-step/setup', sessions.require({ allowPendingTwoStep: true }), ah(async (req, res) => {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, req.signedIn!.userId));
    if (!req.signedIn!.mfaDone && user.totpSecret) throw new HttpError(400, 'Enter the code from your authenticator first.', undefined, 'TWO_STEP_PENDING');
    res.json(await startSetup(user.email));
  }));
  r.post('/two-step/confirm', sessions.require({ allowPendingTwoStep: true }), codeLimit, body(z.object({ pending: z.string().max(500), code: z.string().max(10) })), ah(async (req, res) => {
    const s = req.signedIn!;
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, s.userId));
    if (!s.mfaDone && user.totpSecret) throw new HttpError(400, 'Enter the code from your authenticator first.', undefined, 'TWO_STEP_PENDING');
    const done = confirmSetup(req.body.pending, req.body.code);
    await db.update(schema.users).set({ totpSecret: done.sealedSecret, recoveryCodes: done.recoveryHashes }).where(eq(schema.users.id, user.id));
    await sessions.finishTwoStep(s.id, ['pwd', 'otp']);
    await sessions.endAllFor(user.id, { except: s.id });
    await audit.write({ tenantId: s.tenantId, actor: { type: 'USER', id: user.id, name: user.name }, action: 'TWO_STEP_SET_UP', ip: req.ip ?? null });
    res.json({ recoveryCodes: done.recovery });
  }));

  r.post('/sign-out', ah(async (req, res) => {
    const s = await sessions.load(req);
    if (s) await audit.write({ tenantId: s.tenantId, actor: { type: 'USER', id: s.userId }, action: 'SIGNED_OUT', ip: req.ip ?? null });
    await sessions.end(req, res);
    res.json({ ok: true });
  }));

  r.post('/switch', signedIn, body(z.object({ workspaceId: z.uuid() })), ah(async (req, res) => {
    const me = req.me!;
    const target = (await workspacesOf(me.user.id)).find((t) => t.id === req.body.workspaceId && t.status === 'ACTIVE');
    if (!target) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
    const s = req.signedIn!;
    if (!s.sso && !passwordAllowed(target, (await rolesOf(target.id, me.user.id)).map((x) => x.key))) {
      throw new HttpError(403, `${target.name} uses Sign in with Integrata. Sign out and use that button.`, undefined, 'PASSWORD_OFF');
    }
    if (target.requireTwoStep && !s.amr.some((a) => a === 'otp' || a === 'mfa')) {
      throw new HttpError(403, `${target.name} requires two-step sign-in. Set it up under My account, then switch again.`, undefined, 'TWO_STEP_REQUIRED');
    }
    await sessions.switchTenant(s.id, target.id);
    res.json(await meView(me.user, target));
  }));

  r.get('/me', signedIn, ah(async (req, res) => { res.json(await meView(req.me!.user, req.me!.tenant)); }));

  /* ---------- Invitations ---------- */

  r.get('/invites/:token', ah(async (req, res) => {
    const inv = await inviteByToken(req.params.token);
    res.json({ workspace: inv.tenant.name, email: inv.invite.email, existingUser: inv.existingUser });
  }));
  r.post('/invites/:token', signInLimit, body(z.object({ name: z.string().trim().max(120).optional(), password })), ah(async (req, res) => {
    const inv = await inviteByToken(req.params.token);
    let [user] = await db.select().from(schema.users).where(eq(schema.users.email, inv.invite.email));
    if (user) {
      if (!(await checkPassword(req.body.password, user.passwordHash))) throw new HttpError(401, 'That password is not right for this email address.', undefined, 'SIGN_IN_FAILED');
    } else {
      if (!req.body.name) throw new HttpError(400, 'Enter your name.', undefined, 'NAME_MISSING');
      assertStrongPassword(req.body.password);
      [user] = await db.insert(schema.users).values({ email: inv.invite.email, name: req.body.name, passwordHash: await hashPassword(req.body.password) }).returning();
    }
    await acceptInvite(inv.invite.id, user);
    await audit.write({ tenantId: inv.tenant.id, actor: { type: 'USER', id: user.id, name: user.name }, action: 'MEMBER_JOINED', subject: { type: 'user', id: user.id }, ip: req.ip ?? null });
    res.json({ next: await startFor(req, res, user, inv.tenant, ['pwd']) });
  }));

  /* ---------- Sign in with Integrata (the kit's routes) ---------- */

  r.use('/integrata', integrataRoutes({
    client: () => integrata,
    appBaseUrl: env.baseUrl,
    secureCookies: env.production,
    loginPath: '/sign-in',
    adminPath: '/admin/sign-in',
    safeNext: (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-/?=&.%]*$/.test(n) ? n : undefined),
    defaultNext: '/documents',
    limiter: rateLimit({ windowMs: 15 * 60_000, max: 30 }),
    linkRequester: async (req) => {
      const s = await sessions.load(req);
      if (!s?.mfaDone || !s.tenantId) throw new HttpError(401, 'Please sign in.', undefined, 'SIGNED_OUT');
      const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, s.tenantId));
      if (!t || !(await accessOf(t, s.userId)).permissions.has('admin.workspace')) throw new HttpError(403, 'Only an administrator can link the workspace.', undefined, 'PERMISSION_DENIED');
      return `${t.id}:${s.userId}`;
    },
    link: async (req, requester, who) => {
      const [tenantId, userId] = requester.split(':');
      const s = await sessions.load(req);
      if (!s || s.userId !== userId || s.tenantId !== tenantId) throw new HttpError(401, 'Please sign in again.', undefined, 'SIGNED_OUT');
      const org = companyToLink(who);
      const [taken] = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.integrataOrgId, org.id));
      if (taken && taken.id !== tenantId) throw new HttpError(409, `${org.name} is already linked to another ${PRODUCT} workspace.`, undefined, 'ALREADY_LINKED');
      await db.update(schema.tenants).set({ integrataOrgId: org.id }).where(eq(schema.tenants.id, tenantId));
      await db.update(schema.users).set({ integrataSub: who.sub }).where(and(eq(schema.users.id, userId)));
      await audit.write({ tenantId, actor: { type: 'USER', id: userId }, action: 'INTEGRATA_LINKED', detail: { company: org.name } });
    },
    signIn: async (req, res, who) => {
      const { workspace, user } = await matchIntegrataUser<Tenant, User>(who, {
        product: PRODUCT,
        workspaceFor: async (org) => (await db.select().from(schema.tenants).where(eq(schema.tenants.integrataOrgId, org)))[0],
        userBySub: async (w, sub) => (await memberWhere(w.id, eq(schema.users.integrataSub, sub))),
        userByEmail: async (w, e) => (await memberWhere(w.id, eq(schema.users.email, normaliseEmail(e)))),
        subOf: (u) => u.integrataSub,
        link: async (_w, u, sub) => { await db.update(schema.users).set({ integrataSub: sub }).where(eq(schema.users.id, u.id)); },
        disabled: () => false,
        requiresTwoStep: (w) => w.requireTwoStep,
        refused: async (w, reason) => { await audit.write({ tenantId: w.id, actor: { type: 'SYSTEM' }, action: 'INTEGRATA_SIGN_IN_REFUSED', detail: { email: who.email, reason } }); },
      });
      if (workspace.status === 'SUSPENDED') throw new HttpError(403, 'This workspace is suspended. Contact Integrata.', undefined, 'WORKSPACE_SUSPENDED');
      await startFor(req, res, user, workspace, ['integrata', ...who.amr], { mfaDone: true, sso: true });
    },
  }));

  return r;
}

/** An active member of the workspace matching a condition on users. */
async function memberWhere(tenantId: string, cond: ReturnType<typeof eq>) {
  const [row] = await db.select({ user: schema.users }).from(schema.users)
    .innerJoin(schema.memberships, and(eq(schema.memberships.userId, schema.users.id), eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.status, 'ACTIVE')))
    .where(cond);
  return row?.user;
}

/** The person's own account: name, password, two-step, signed-in devices. Mounted at /api/me. */
export function meRoutes() {
  const r = Router();
  r.use(signedIn);

  r.patch('/', body(z.object({ name: z.string().trim().min(1).max(120) })), ah(async (req, res) => {
    await db.update(schema.users).set({ name: req.body.name }).where(eq(schema.users.id, req.me!.user.id));
    await record(req, req.me!.tenant.id, 'PROFILE_CHANGED', { type: 'user', id: req.me!.user.id });
    res.json({ ok: true });
  }));

  r.post('/password', signInLimit, body(z.object({ current: z.string().max(200).default(''), password: z.string().max(200) })), ah(async (req, res) => {
    const u = req.me!.user;
    if (u.passwordHash && !(await checkPassword(req.body.current, u.passwordHash))) throw new HttpError(400, 'Your current password is not right.', undefined, 'SIGN_IN_FAILED');
    assertStrongPassword(req.body.password);
    await db.update(schema.users).set({ passwordHash: await hashPassword(req.body.password) }).where(eq(schema.users.id, u.id));
    const ended = await sessions.endAllFor(u.id, { except: req.signedIn!.id });
    await record(req, req.me!.tenant.id, 'PASSWORD_CHANGED', { type: 'user', id: u.id }, { otherSessionsEnded: ended });
    res.json({ ok: true, otherSessionsEnded: ended });
  }));

  r.post('/two-step/off', body(z.object({ password })), ah(async (req, res) => {
    const u = req.me!.user;
    if (!(await checkPassword(req.body.password, u.passwordHash))) throw new HttpError(400, 'Your password is not right.', undefined, 'SIGN_IN_FAILED');
    const required = (await workspacesOf(u.id)).filter((t) => t.requireTwoStep).map((t) => t.name);
    if (required.length) throw new HttpError(400, `${required.join(', ')} require${required.length === 1 ? 's' : ''} two-step sign-in, so it can't be switched off.`, undefined, 'TWO_STEP_REQUIRED');
    await db.update(schema.users).set({ totpSecret: null, recoveryCodes: [] }).where(eq(schema.users.id, u.id));
    await record(req, req.me!.tenant.id, 'TWO_STEP_OFF', { type: 'user', id: u.id });
    res.json({ ok: true });
  }));

  r.get('/devices', ah(async (req, res) => {
    const list = await sessions.listFor(req.me!.user.id);
    res.json(list.map((s) => ({ id: s.id.slice(0, 12), current: s.id === req.signedIn!.id, userAgent: s.userAgent, lastSeenAt: s.lastSeenAt, createdAt: s.createdAt, sso: s.sso })));
  }));
  r.post('/devices/sign-out-others', ah(async (req, res) => {
    const n = await sessions.endAllFor(req.me!.user.id, { except: req.signedIn!.id });
    await record(req, req.me!.tenant.id, 'SIGNED_OUT_ELSEWHERE', { type: 'user', id: req.me!.user.id }, { sessions: n });
    res.json({ ended: n });
  }));

  return r;
}
