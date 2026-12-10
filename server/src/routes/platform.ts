/**
 * The platform console for Integrata staff: their own sign-in (password, then two-step, always), workspaces (plan,
 * deal, suspend) and plans and prices. Mounted at /api/platform. Every change is in the audit log (tenant = none for
 * plans, the workspace for workspace changes).
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { and, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { HttpError, ah, body, checkPassword, rateLimit, z } from '@integrata/server-kit';
import { db, schema } from '../db/index.js';
import { FEATURES } from '../lib/features.js';
import { audit, platformSessions, record } from '../lib/context.js';
import { effectiveLimits, listPlans, planOf, priceLockOf } from '../lib/plans.js';
import { checkCode, confirmSetup, startSetup } from '../services/twoStep.js';
import { ensureRoles } from '../services/workspaces.js';
import { resolveFeatures } from '../lib/features.js';

const limit = rateLimit({ windowMs: 15 * 60_000, max: 10, key: (req) => `${req.ip}|platform|${req.path}` });

async function loadStaff(req: Request, _res: Response, next: NextFunction) {
  try {
    const [s] = await db.select().from(schema.platformStaff).where(eq(schema.platformStaff.id, req.signedIn!.userId));
    if (!s) throw new HttpError(401, 'Please sign in.', undefined, 'SIGNED_OUT');
    req.staff = { id: s.id, name: s.name, email: s.email };
    next();
  } catch (e) { next(e); }
}
const staffOnly = [platformSessions.require({ platform: true }), loadStaff];
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, { error: 'Enter an amount like 999 or 999.50' });

export function platformRoutes() {
  const r = Router();

  /* ---------- Staff sign-in ---------- */

  r.post('/sign-in', limit, body(z.object({ email: z.email(), password: z.string().max(200) })), ah(async (req, res) => {
    const [s] = await db.select().from(schema.platformStaff).where(eq(schema.platformStaff.email, req.body.email.toLowerCase()));
    if (!s || !(await checkPassword(req.body.password, s.passwordHash))) throw new HttpError(401, 'That email address and password don’t match.', undefined, 'SIGN_IN_FAILED');
    await platformSessions.start(req, res, { userId: s.id, mfaDone: false, amr: ['pwd'], platform: true });
    res.json({ next: s.totpSecret ? 'TWO_STEP' : 'SET_UP_TWO_STEP' });
  }));

  r.post('/two-step', limit, platformSessions.require({ platform: true, allowPendingTwoStep: true }), body(z.object({ code: z.string().max(20) })), ah(async (req, res) => {
    const [s] = await db.select().from(schema.platformStaff).where(eq(schema.platformStaff.id, req.signedIn!.userId));
    const result = checkCode(s.totpSecret, [], req.body.code);
    if (!result.ok) throw new HttpError(400, 'That code is not right.', undefined, 'CODE_WRONG');
    await platformSessions.finishTwoStep(req.signedIn!.id, result.amr);
    await audit.write({ tenantId: null, actor: { type: 'PLATFORM', id: s.id, name: s.name }, action: 'PLATFORM_SIGNED_IN', ip: req.ip ?? null });
    res.json({ next: 'DONE' });
  }));

  r.post('/two-step/setup', platformSessions.require({ platform: true, allowPendingTwoStep: true }), ah(async (req, res) => {
    const [s] = await db.select().from(schema.platformStaff).where(eq(schema.platformStaff.id, req.signedIn!.userId));
    if (s.totpSecret && !req.signedIn!.mfaDone) throw new HttpError(400, 'Enter the code from your authenticator first.', undefined, 'TWO_STEP_PENDING');
    res.json(await startSetup(s.email));
  }));
  r.post('/two-step/confirm', limit, platformSessions.require({ platform: true, allowPendingTwoStep: true }), body(z.object({ pending: z.string().max(500), code: z.string().max(10) })), ah(async (req, res) => {
    const [s] = await db.select().from(schema.platformStaff).where(eq(schema.platformStaff.id, req.signedIn!.userId));
    if (s.totpSecret && !req.signedIn!.mfaDone) throw new HttpError(400, 'Enter the code from your authenticator first.', undefined, 'TWO_STEP_PENDING');
    const done = confirmSetup(req.body.pending, req.body.code);
    await db.update(schema.platformStaff).set({ totpSecret: done.sealedSecret }).where(eq(schema.platformStaff.id, s.id));
    await platformSessions.finishTwoStep(req.signedIn!.id, ['pwd', 'otp']);
    await audit.write({ tenantId: null, actor: { type: 'PLATFORM', id: s.id, name: s.name }, action: 'PLATFORM_TWO_STEP_SET_UP', ip: req.ip ?? null });
    res.json({ ok: true });
  }));

  r.post('/sign-out', ah(async (req, res) => { await platformSessions.end(req, res); res.json({ ok: true }); }));
  r.get('/me', staffOnly, (req: Request, res: Response) => { res.json(req.staff); });

  /* ---------- Workspaces ---------- */

  r.get('/workspaces', staffOnly, ah(async (req, res) => {
    const q = z.object({ search: z.string().max(100).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const where = q.search ? or(ilike(schema.tenants.name, `%${q.search}%`), ilike(schema.tenants.slug, `%${q.search}%`)) : undefined;
    const [{ n }] = await db.select({ n: count() }).from(schema.tenants).where(where);
    const rows = await db.select({
      t: schema.tenants,
      people: sql<number>`(select count(*)::int from memberships m where m.tenant_id = ${schema.tenants.id} and m.status = 'ACTIVE')`,
    }).from(schema.tenants).where(where).orderBy(desc(schema.tenants.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    res.json({ total: n, rows: rows.map(({ t, people }) => ({ id: t.id, name: t.name, slug: t.slug, plan: t.planCode, status: t.status, people, createdAt: t.createdAt, trialEndsOn: t.trialEndsOn, renewsOn: t.renewsOn })) });
  }));

  r.get('/workspaces/:id', staffOnly, ah(async (req, res) => {
    const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, req.params.id));
    if (!t) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
    const plan = await planOf(t.planCode);
    const [{ n }] = await db.select({ n: count() }).from(schema.memberships).where(and(eq(schema.memberships.tenantId, t.id), eq(schema.memberships.status, 'ACTIVE')));
    const history = await audit.list(t.id, { pageSize: 20 });
    res.json({
      id: t.id, name: t.name, slug: t.slug, status: t.status, plan: t.planCode, billingPeriod: t.billingPeriod, renewsOn: t.renewsOn, trialEndsOn: t.trialEndsOn,
      overrides: t.overrides, limits: effectiveLimits(plan, t), people: n, integrataLinked: !!t.integrataOrgId, createdAt: t.createdAt,
      history: history.rows.map((x) => ({ id: x.id, at: x.at, action: x.action, actor: x.actor, detail: x.detail })),
    });
  }));

  r.patch('/workspaces/:id', staffOnly, body(z.object({
    planCode: z.string().max(40).optional(),
    billingPeriod: z.enum(['MONTH', 'YEAR']).optional(),
    renewsOn: z.iso.date().nullable().optional(),
    trialEndsOn: z.iso.date().nullable().optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    overrides: z.object({
      monthlyPrice: money.optional(), yearlyPrice: money.optional(),
      peopleIncluded: z.number().int().min(1).max(100_000).optional(),
      storageBytes: z.number().int().min(0).optional(),
      note: z.string().max(300).optional(),
    }).optional(),
  })), ah(async (req, res) => {
    const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, req.params.id));
    if (!t) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
    const b = req.body as Record<string, unknown> & { planCode?: string };
    if (b.planCode && b.planCode !== t.planCode) {
      const plan = await planOf(b.planCode).catch(() => { throw new HttpError(400, 'Unknown plan.', undefined, 'UNKNOWN_PLAN'); });
      await ensureRoles(t.id, resolveFeatures(plan.features));
      b.priceLock = priceLockOf(plan); // a new plan starts at today's prices
    }
    const changes = Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined));
    if (Object.keys(changes).length) await db.update(schema.tenants).set(changes).where(eq(schema.tenants.id, t.id));
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, (t as Record<string, unknown>)[k]]));
    await record(req, t.id, b.status === 'SUSPENDED' ? 'WORKSPACE_SUSPENDED' : b.status === 'ACTIVE' && t.status !== 'ACTIVE' ? 'WORKSPACE_RESUMED' : 'WORKSPACE_PLAN_CHANGED', { type: 'workspace', id: t.id }, { before, after: changes });
    res.json({ ok: true });
  }));

  /* ---------- Plans and prices ---------- */

  r.get('/plans', staffOnly, ah(async (_req, res) => {
    res.json({ plans: await listPlans(), features: Object.entries(FEATURES).map(([key, label]) => ({ key, label })) });
  }));

  r.put('/plans/:code', staffOnly, body(z.object({
    name: z.string().trim().min(1).max(60),
    monthlyPrice: money, yearlyPrice: money, extraPersonPrice: money, extra10gbPrice: money,
    currency: z.string().regex(/^[A-Z]{3}$/),
    peopleIncluded: z.number().int().min(1).max(100_000),
    storageBytes: z.number().int().min(0),
    trialDays: z.number().int().min(0).max(365),
    features: z.record(z.string(), z.boolean()),
    onSignUp: z.boolean(),
  })), ah(async (req, res) => {
    const [before] = await db.select().from(schema.plans).where(eq(schema.plans.code, req.params.code));
    if (!before) throw new HttpError(404, 'Not found', undefined, 'NOT_FOUND');
    const features = resolveFeatures(req.body.features);
    await db.update(schema.plans).set({ ...req.body, features, updatedBy: req.staff!.name, updatedAt: new Date() }).where(eq(schema.plans.code, before.code));
    const changed = Object.fromEntries(Object.entries({ ...req.body, features }).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])));
    await record(req, null, 'PLAN_CHANGED', { type: 'plan', id: before.code }, { changed, before: Object.fromEntries(Object.keys(changed).map((k) => [k, (before as Record<string, unknown>)[k]])) });
    res.json({ ok: true });
  }));

  r.get('/audit', staffOnly, ah(async (req, res) => {
    const q = z.object({ page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const out = await audit.list(null, { page: q.page, pageSize: 50 });
    res.json(out);
  }));

  return r;
}
