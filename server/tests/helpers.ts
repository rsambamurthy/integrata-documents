/** Shared test set-up: a clean database, the app, and agents that keep their cookies. */
import request from 'supertest';
import { generateSync } from 'otplib';
import { mailer, secrets } from '../src/lib/context.js';
import { db, migrate, pool, schema } from '../src/db/index.js';
import { ensurePlans } from '../src/lib/plans.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '@integrata/server-kit';
import { eq } from 'drizzle-orm';

let ready: Promise<void> | undefined;
export function resetDatabase() {
  ready ??= (async () => {
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public');
    await migrate();
    await ensurePlans();
  })();
  return ready;
}

export const app = createApp();

/** A browser: keeps cookies and sends the X-Requested-With header the CSRF guard wants. */
let ipCounter = 0;
/** Each browser has its own address (as real users do), so one test's attempts don't use up another's rate limit. */
export function browser(ip = `10.${(++ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`) {
  const agent = request.agent(app);
  const wrap = (m: 'post' | 'put' | 'patch' | 'delete') => (url: string) => agent[m](url).set('X-Requested-With', 'fetch').set('X-Forwarded-For', ip);
  return { ip, get: (url: string) => agent.get(url).set('X-Forwarded-For', ip), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete') };
}
export type Browser = ReturnType<typeof browser>;

let n = 0;
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++n}`;
export const PASSWORD = 'correct horse 2026';

/** Signs up a new workspace; returns the browser (signed in as its administrator) and the sign-up answer. */
export async function signUp(o: { company?: string; email?: string; plan?: string } = {}) {
  const b = browser();
  const email = o.email ?? `${unique('owner')}@example.com`;
  const res = await b.post('/api/auth/sign-up').send({ company: o.company ?? unique('Park Avenue'), name: 'Priya R', email, password: PASSWORD, plan: o.plan ?? 'trial' });
  if (res.status !== 201) throw new Error(`sign-up failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { b, email, me: res.body };
}

/** The current authenticator code for a user's sealed secret. */
export const codeFor = (sealed: string) => generateSync({ secret: secrets.open(sealed) });
export const userByEmail = async (email: string) => (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0];

/** The invitation link's token from the last email to an address. */
export function inviteToken(email: string) {
  const m = mailer.lastTo(email);
  const t = m?.text.match(/\/invite\/([A-Za-z0-9_-]+)/)?.[1];
  if (!t) throw new Error(`no invitation mail to ${email}`);
  return t;
}

export async function addStaff(email: string) {
  await db.insert(schema.platformStaff).values({ email, name: 'Integrata staff', passwordHash: await hashPassword(PASSWORD) }).onConflictDoNothing();
}
