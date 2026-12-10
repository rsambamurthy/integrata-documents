import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { db, pool, schema } from '../src/db/index.js';
import { mailer } from '../src/lib/context.js';
import { PASSWORD, addStaff, app, browser, codeFor, inviteToken, signUp, unique, userByEmail } from './helpers.js';

beforeAll(async () => { const { resetDatabase } = await import('./helpers.js'); await resetDatabase(); });

describe('sign-up and sign-in', () => {
  it('a company signs up on the trial and its first person is the administrator', async () => {
    const { b, email, me } = await signUp({ company: 'Park Avenue Residents Association' });
    expect(me.workspace).toMatchObject({ name: 'Park Avenue Residents Association', slug: 'park-avenue-residents-association', plan: 'trial' });
    expect(me.workspace.trialEndsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(me.roles).toEqual(['ADMINISTRATOR']);
    expect(me.permissions).toEqual(expect.arrayContaining(['documents.view', 'folders.manage', 'admin.users', 'audit.view']));
    expect(me.permissions).not.toContain('holds.manage'); // legal holds are a Business feature
    expect(mailer.lastTo(email)?.subject).toBe('Welcome to Integrata Documents');
    expect((await b.get('/api/auth/me')).status).toBe(200);

    const again = await signUp({ company: 'Park Avenue Residents Association' });
    expect(again.me.workspace.slug).toBe('park-avenue-residents-association-2');
  });

  it('refuses a taken email, a weak password and a plan that is not offered', async () => {
    const { email } = await signUp();
    const b = browser();
    const base = { company: 'Second Co', name: 'A', email, password: PASSWORD };
    expect((await b.post('/api/auth/sign-up').send(base)).body.code).toBe('EMAIL_TAKEN');
    expect((await b.post('/api/auth/sign-up').send({ ...base, email: `${unique('x')}@example.com`, password: 'short' })).body.code).toBe('WEAK_PASSWORD');
    expect((await b.post('/api/auth/sign-up').send({ ...base, email: `${unique('x')}@example.com`, plan: 'connected' })).body.code).toBe('PLAN_NOT_OFFERED');
    const plans = (await b.get('/api/auth/plans')).body.map((p: { code: string }) => p.code);
    expect(plans).toEqual(['trial', 'standard', 'business']);
  });

  it('signs in with a password; the same answer for an unknown email and a wrong password', async () => {
    const { email } = await signUp();
    const b = browser();
    const wrong = await b.post('/api/auth/sign-in').send({ email, password: 'not the password 1' });
    const unknown = await b.post('/api/auth/sign-in').send({ email: `${unique('nobody')}@example.com`, password: PASSWORD });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.error).toBe(unknown.body.error);
    expect((await b.post('/api/auth/sign-in').send({ email: email.toUpperCase(), password: PASSWORD })).body).toEqual({ next: 'DONE' });
    expect((await b.get('/api/auth/me')).body.user.email).toBe(email);
    expect((await b.post('/api/auth/sign-out')).status).toBe(200);
    expect((await b.get('/api/auth/me')).body.code).toBe('SIGNED_OUT');
  });

  it('every write needs the X-Requested-With header (CSRF)', async () => {
    const res = await request(app).post('/api/auth/sign-in').send({ email: 'a@example.com', password: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF');
  });

  it('the health check answers without naming the database', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/postgres|database/i);
  });
});

describe('two-step sign-in', () => {
  it('set up with an authenticator, then every sign-in needs a code; recovery codes work once', async () => {
    const { b, email } = await signUp();
    const setup = (await b.post('/api/auth/two-step/setup')).body;
    expect(setup.qrDataUrl).toMatch(/^data:image\/png/);
    expect((await b.post('/api/auth/two-step/confirm').send({ pending: setup.pending, code: '000000' })).body.code).toBe('CODE_WRONG');
    const user = await userByEmail(email);
    expect(user.totpSecret).toBeNull();
    const { secrets } = await import('../src/lib/context.js');
    const { generateSync } = await import('otplib');
    const done = await b.post('/api/auth/two-step/confirm').send({ pending: setup.pending, code: generateSync({ secret: secrets.open(setup.pending) }) });
    expect(done.status).toBe(200);
    expect(done.body.recoveryCodes).toHaveLength(8);
    const sealed = (await userByEmail(email)).totpSecret!;
    expect(sealed).not.toContain(secrets.open(setup.pending)); // stored sealed

    const c = browser();
    expect((await c.post('/api/auth/sign-in').send({ email, password: PASSWORD })).body.next).toBe('TWO_STEP');
    expect((await c.get('/api/auth/me')).body.code).toBe('TWO_STEP_PENDING');
    expect((await c.get('/api/admin/users')).body.code).toBe('TWO_STEP_PENDING');
    expect((await c.post('/api/auth/two-step').send({ code: '123456' })).body.code).toBe('CODE_WRONG');
    expect((await c.post('/api/auth/two-step').send({ code: codeFor(sealed) })).body.next).toBe('DONE');
    expect((await c.get('/api/auth/me')).status).toBe(200);

    const recovery = done.body.recoveryCodes[0] as string;
    const d = browser();
    await d.post('/api/auth/sign-in').send({ email, password: PASSWORD });
    expect((await d.post('/api/auth/two-step').send({ code: recovery.toLowerCase().replace('-', '') })).body).toMatchObject({ next: 'DONE', recoveryCodesLeft: 7 });
    const e = browser();
    await e.post('/api/auth/sign-in').send({ email, password: PASSWORD });
    expect((await e.post('/api/auth/two-step').send({ code: recovery })).body.code).toBe('CODE_WRONG');
  });

  it('a workspace that requires two-step makes its people set it up at sign-in', async () => {
    const { b } = await signUp();
    expect((await b.patch('/api/admin/workspace').send({ requireTwoStep: true })).body.code).toBe('TWO_STEP_SELF');
    const roles = (await b.get('/api/admin/roles')).body.roles;
    const viewer = roles.find((r: { key: string }) => r.key === 'VIEWER').id;
    const memberEmail = `${unique('member')}@example.com`;
    await b.post('/api/admin/invites').send({ email: memberEmail, roleIds: [viewer] });
    const m = browser();
    expect((await m.post(`/api/auth/invites/${inviteToken(memberEmail)}`).send({ name: 'Arun K', password: PASSWORD })).body.next).toBe('DONE');

    // The administrator sets up two-step first, then turns the rule on.
    const setup = (await b.post('/api/auth/two-step/setup')).body;
    const { secrets } = await import('../src/lib/context.js');
    const { generateSync } = await import('otplib');
    await b.post('/api/auth/two-step/confirm').send({ pending: setup.pending, code: generateSync({ secret: secrets.open(setup.pending) }) });
    expect((await b.patch('/api/admin/workspace').send({ requireTwoStep: true })).status).toBe(200);

    const n = browser();
    expect((await n.post('/api/auth/sign-in').send({ email: memberEmail, password: PASSWORD })).body.next).toBe('SET_UP_TWO_STEP');
    expect((await n.get('/api/auth/me')).body.code).toBe('TWO_STEP_PENDING');
    const s2 = (await n.post('/api/auth/two-step/setup')).body;
    await n.post('/api/auth/two-step/confirm').send({ pending: s2.pending, code: generateSync({ secret: secrets.open(s2.pending) }) });
    expect((await n.get('/api/auth/me')).body.user.twoStep).toBe(true);
    expect((await n.post('/api/me/two-step/off').send({ password: PASSWORD })).body.code).toBe('TWO_STEP_REQUIRED');
  });
});

describe('people, roles and invitations', () => {
  it('an administrator invites a Viewer, who sees documents but not Administration', async () => {
    const { b } = await signUp();
    const { roles } = (await b.get('/api/admin/roles')).body;
    const viewer = roles.find((r: { key: string }) => r.key === 'VIEWER');
    const email = `${unique('viewer')}@example.com`;
    expect((await b.post('/api/admin/invites').send({ email, roleIds: [viewer.id] })).status).toBe(201);
    const token = inviteToken(email);
    expect((await browser().get(`/api/auth/invites/${token}`)).body).toMatchObject({ email, existingUser: false });

    const v = browser();
    expect((await v.post(`/api/auth/invites/${token}`).send({ name: 'Arun K', password: 'weak' })).body.code).toBe('WEAK_PASSWORD');
    expect((await v.post(`/api/auth/invites/${token}`).send({ name: 'Arun K', password: PASSWORD })).body.next).toBe('DONE');
    const me = (await v.get('/api/auth/me')).body;
    expect(me.permissions).toEqual(['documents.view']);
    expect((await v.get('/api/admin/users')).body.code).toBe('PERMISSION_DENIED');
    expect((await v.get('/api/admin/audit')).status).toBe(403);
    expect((await browser().post(`/api/auth/invites/${token}`).send({ name: 'Again', password: PASSWORD })).body.code).toBe('INVITE_INVALID');

    const users = (await b.get('/api/admin/users')).body;
    expect(users.total).toBe(2);
    expect(users.rows.find((u: { email: string }) => u.email === email).roleIds).toEqual([viewer.id]);
  });

  it('keeps at least one administrator and lets nobody switch themselves off', async () => {
    const { b, me } = await signUp();
    const { roles } = (await b.get('/api/admin/roles')).body;
    const viewer = roles.find((r: { key: string }) => r.key === 'VIEWER').id;
    expect((await b.put(`/api/admin/users/${me.user.id}/roles`).send({ roleIds: [viewer] })).body.code).toBe('LAST_ADMIN');
    expect((await b.put(`/api/admin/users/${me.user.id}/status`).send({ status: 'DISABLED' })).body.code).toBe('SELF');
  });

  it('a switched-off person is refused at once, and can be switched back on', async () => {
    const { b } = await signUp();
    const viewer = (await b.get('/api/admin/roles')).body.roles.find((r: { key: string }) => r.key === 'VIEWER').id;
    const email = `${unique('v')}@example.com`;
    await b.post('/api/admin/invites').send({ email, roleIds: [viewer] });
    const v = browser();
    await v.post(`/api/auth/invites/${inviteToken(email)}`).send({ name: 'V', password: PASSWORD });
    const id = (await v.get('/api/auth/me')).body.user.id;
    await b.put(`/api/admin/users/${id}/status`).send({ status: 'DISABLED' });
    expect((await v.get('/api/auth/me')).body.code).toBe('MEMBER_DISABLED');
    expect((await browser().post('/api/auth/sign-in').send({ email, password: PASSWORD })).body.code).toBe('NO_WORKSPACE');
    await b.put(`/api/admin/users/${id}/status`).send({ status: 'ACTIVE' });
    expect((await v.get('/api/auth/me')).status).toBe(200);
  });

  it('one person in two workspaces joins with their own password and switches between them', async () => {
    const first = await signUp({ company: unique('First Co') });
    const second = await signUp({ company: unique('Second Co') });
    const viewer = (await second.b.get('/api/admin/roles')).body.roles.find((r: { key: string }) => r.key === 'VIEWER').id;
    await second.b.post('/api/admin/invites').send({ email: first.email, roleIds: [viewer] });
    const token = inviteToken(first.email);
    expect((await browser().get(`/api/auth/invites/${token}`)).body.existingUser).toBe(true);
    expect((await browser().post(`/api/auth/invites/${token}`).send({ password: 'not mine at all 1' })).body.code).toBe('SIGN_IN_FAILED');
    await browser().post(`/api/auth/invites/${token}`).send({ password: PASSWORD });

    const me = (await first.b.get('/api/auth/me')).body;
    expect(me.workspaces).toHaveLength(2);
    const switched = (await first.b.post('/api/auth/switch').send({ workspaceId: second.me.workspace.id })).body;
    expect(switched.workspace.id).toBe(second.me.workspace.id);
    expect(switched.roles).toEqual(['VIEWER']);
    expect((await first.b.get('/api/admin/users')).status).toBe(403);
    expect((await first.b.post('/api/auth/switch').send({ workspaceId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
  });

  it('roles: the plan decides which permissions can be given; locked and used roles are protected', async () => {
    const { b } = await signUp();
    const { roles, catalogue } = (await b.get('/api/admin/roles')).body;
    const codes = catalogue.flatMap((g: { items: { code: string }[] }) => g.items.map((i) => i.code));
    expect(codes).not.toContain('holds.manage');
    expect(roles.map((r: { key: string }) => r.key)).not.toContain('AUDITOR');

    const made = await b.post('/api/admin/roles').send({ name: 'Accounts team', permissions: ['documents.upload', 'holds.manage'] });
    expect(made.status).toBe(201);
    const saved = (await b.get('/api/admin/roles')).body.roles.find((r: { id: string }) => r.id === made.body.id);
    expect(saved.permissions).toEqual(['documents.view', 'documents.upload']); // view added, holds dropped (not in plan)

    const admin = roles.find((r: { key: string }) => r.key === 'ADMINISTRATOR');
    expect((await b.put(`/api/admin/roles/${admin.id}`).send({ name: 'X', permissions: [] })).body.code).toBe('ROLE_LOCKED');
    expect((await b.delete(`/api/admin/roles/${admin.id}`)).body.code).toBe('ROLE_BUILT_IN');
    const email = `${unique('acc')}@example.com`;
    await b.post('/api/admin/invites').send({ email, roleIds: [made.body.id] });
    await browser().post(`/api/auth/invites/${inviteToken(email)}`).send({ name: 'Acc', password: PASSWORD });
    expect((await b.delete(`/api/admin/roles/${made.body.id}`)).body.code).toBe('ROLE_IN_USE');
  });

  it('passwords can be switched off only once the workspace is linked to Integrata', async () => {
    const { b } = await signUp();
    expect((await b.patch('/api/admin/workspace').send({ passwordPolicy: 'OFF' })).body.code).toBe('INTEGRATA_NOT_LINKED');
  });
});

describe('rate limits', () => {
  it('slows down password guessing from one address', async () => {
    const { email } = await signUp();
    const b = browser('192.0.2.77');
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await b.post('/api/auth/sign-in').send({ email, password: `wrong password ${i}` })).status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('my account and sessions', () => {
  it('changing the password signs every other device out', async () => {
    const { b, email } = await signUp();
    const other = browser();
    await other.post('/api/auth/sign-in').send({ email, password: PASSWORD });
    expect((await b.get('/api/me/devices')).body).toHaveLength(2);
    expect((await b.post('/api/me/password').send({ current: 'wrong password 1', password: 'a new password 2026' })).body.code).toBe('SIGN_IN_FAILED');
    expect((await b.post('/api/me/password').send({ current: PASSWORD, password: 'a new password 2026' })).body).toMatchObject({ ok: true, otherSessionsEnded: 1 });
    expect((await other.get('/api/auth/me')).body.code).toBe('SIGNED_OUT');
    expect((await b.get('/api/auth/me')).status).toBe(200);
  });
});

describe('audit log', () => {
  it('records sign-ups, invitations, role changes and sign-ins, and can’t be changed', async () => {
    const { b, me } = await signUp();
    await b.post('/api/admin/roles').send({ name: 'Readers', permissions: ['documents.view'] });
    const log = (await b.get('/api/admin/audit')).body;
    expect(log.rows.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['WORKSPACE_CREATED', 'SIGNED_IN', 'ROLE_CREATED']));
    expect(log.rows.find((r: { action: string }) => r.action === 'ROLE_CREATED').actor).toMatchObject({ type: 'USER', name: 'Priya R' });
    await expect(pool.query('UPDATE kit_audit_log SET action = $1 WHERE tenant_id = $2', ['X', me.workspace.id])).rejects.toThrow(/append-only/);
  });
});

describe('platform console', () => {
  it('staff sign in with a password and must set up two-step; workspace sessions can’t get in', async () => {
    const email = `${unique('staff')}@integratatech.ai`;
    await addStaff(email);
    const p = browser();
    expect((await p.post('/api/platform/sign-in').send({ email, password: PASSWORD })).body.next).toBe('SET_UP_TWO_STEP');
    expect((await p.get('/api/platform/workspaces')).body.code).toBe('TWO_STEP_PENDING');
    const setup = (await p.post('/api/platform/two-step/setup')).body;
    const { secrets } = await import('../src/lib/context.js');
    const { generateSync } = await import('otplib');
    expect((await p.post('/api/platform/two-step/confirm').send({ pending: setup.pending, code: generateSync({ secret: secrets.open(setup.pending) }) })).status).toBe(200);
    expect((await p.get('/api/platform/workspaces')).status).toBe(200);

    const { b } = await signUp();
    expect((await b.get('/api/platform/workspaces')).body.code).toBe('SIGNED_OUT');
  });

  async function staffBrowser() {
    const email = `${unique('staff')}@integratatech.ai`;
    await addStaff(email);
    const p = browser();
    await p.post('/api/platform/sign-in').send({ email, password: PASSWORD });
    const setup = (await p.post('/api/platform/two-step/setup')).body;
    const { secrets } = await import('../src/lib/context.js');
    const { generateSync } = await import('otplib');
    await p.post('/api/platform/two-step/confirm').send({ pending: setup.pending, code: generateSync({ secret: secrets.open(setup.pending) }) });
    return p;
  }

  it('a price change reaches existing workspaces only at renewal; a new plan starts at today’s prices', async () => {
    const p = await staffBrowser();
    const ws = await signUp({ plan: 'standard' });
    const plans = (await p.get('/api/platform/plans')).body.plans;
    const standard = plans.find((x: { code: string }) => x.code === 'standard');
    expect(standard).toMatchObject({ monthlyPrice: '999.00', peopleIncluded: 10 });
    const { updatedAt, updatedBy, code, sort, ...editable } = standard;
    void updatedAt; void updatedBy; void code; void sort;
    expect((await p.put('/api/platform/plans/standard').send({ ...editable, monthlyPrice: '1199', yearlyPrice: '11990' })).status).toBe(200);

    expect((await ws.b.get('/api/admin/plan')).body.limits.monthlyPrice).toBe('999.00'); // locked until renewal
    const fresh = await signUp({ plan: 'standard' });
    expect((await fresh.b.get('/api/admin/plan')).body.limits.monthlyPrice).toBe('1199.00');

    await p.patch(`/api/platform/workspaces/${ws.me.workspace.id}`).send({ overrides: { monthlyPrice: '0', note: 'Pilot' } });
    expect((await ws.b.get('/api/admin/plan')).body.limits.monthlyPrice).toBe('0'); // a workspace's own deal wins
    const log = (await p.get('/api/platform/audit')).body.rows;
    expect(log.find((r: { action: string }) => r.action === 'PLAN_CHANGED').detail.changed).toMatchObject({ monthlyPrice: '1199' });
    await p.put('/api/platform/plans/standard').send({ ...editable }); // put it back for other tests
  });

  it('moving a workspace to Business adds the Auditor role and legal holds; suspending shuts it at once', async () => {
    const p = await staffBrowser();
    const ws = await signUp();
    await p.patch(`/api/platform/workspaces/${ws.me.workspace.id}`).send({ planCode: 'business' });
    const after = (await ws.b.get('/api/admin/roles')).body;
    expect(after.roles.map((r: { key: string }) => r.key)).toContain('AUDITOR');
    expect((await ws.b.get('/api/auth/me')).body.permissions).toContain('holds.manage');

    const list = (await p.get(`/api/platform/workspaces?search=${encodeURIComponent(ws.me.workspace.slug)}`)).body;
    expect(list.rows[0]).toMatchObject({ plan: 'business', people: 1, status: 'ACTIVE' });

    await p.patch(`/api/platform/workspaces/${ws.me.workspace.id}`).send({ status: 'SUSPENDED' });
    expect((await ws.b.get('/api/auth/me')).body.code).toBe('WORKSPACE_SUSPENDED');
    expect((await browser().post('/api/auth/sign-in').send({ email: ws.email, password: PASSWORD })).body.code).toBe('NO_WORKSPACE');
    const detail = (await p.get(`/api/platform/workspaces/${ws.me.workspace.id}`)).body;
    expect(detail.history.map((h: { action: string }) => h.action)).toContain('WORKSPACE_SUSPENDED');
    expect((await db.select().from(schema.tenants).where(eq(schema.tenants.id, ws.me.workspace.id)))[0].status).toBe('SUSPENDED');
  });
});
