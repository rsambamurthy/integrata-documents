/**
 * Plans and prices (spec: Plans and prices). These are only the starting rows: platform staff change them in the
 * platform console (Platform → Plans), and `ensurePlans` never overwrites a row that exists.
 */
import { sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { Plan, PriceLock, Tenant } from '../db/schema.js';
import { resolveFeatures } from './features.js';

const GB = 1024 ** 3;

export const DEFAULT_PLANS: (typeof schema.plans.$inferInsert)[] = [
  { code: 'trial', name: 'Trial', monthlyPrice: '0', yearlyPrice: '0', peopleIncluded: 5, storageBytes: 2 * GB, extraPersonPrice: '0', extra10gbPrice: '0', trialDays: 30, features: {}, onSignUp: true, sort: 0 },
  { code: 'connected', name: 'Connected', monthlyPrice: '299', yearlyPrice: '2990', peopleIncluded: 5, storageBytes: 5 * GB, extraPersonPrice: '99', extra10gbPrice: '99', features: {}, sort: 1 },
  { code: 'standard', name: 'Standard', monthlyPrice: '999', yearlyPrice: '9990', peopleIncluded: 10, storageBytes: 25 * GB, extraPersonPrice: '99', extra10gbPrice: '99', features: {}, onSignUp: true, sort: 2 },
  { code: 'business', name: 'Business', monthlyPrice: '2999', yearlyPrice: '29990', peopleIncluded: 25, storageBytes: 100 * GB, extraPersonPrice: '149', extra10gbPrice: '99', features: { legalHolds: true, sso: true, auditorRole: true, prioritySupport: true }, onSignUp: true, sort: 3 },
];

export async function ensurePlans() {
  await db.insert(schema.plans).values(DEFAULT_PLANS).onConflictDoNothing();
}

export const listPlans = () => db.select().from(schema.plans).orderBy(schema.plans.sort, schema.plans.code);

export async function planOf(code: string): Promise<Plan> {
  const [p] = await db.select().from(schema.plans).where(sql`${schema.plans.code} = ${code}`);
  if (!p) throw new Error(`Unknown plan ${code}`);
  return p;
}

/** The plan's prices now, to keep on a workspace until its next renewal. */
export const priceLockOf = (plan: Plan): PriceLock => ({
  monthlyPrice: plan.monthlyPrice, yearlyPrice: plan.yearlyPrice, extraPersonPrice: plan.extraPersonPrice, extra10gbPrice: plan.extra10gbPrice,
  currency: plan.currency, lockedAt: new Date().toISOString(),
});

/**
 * What a workspace actually gets: the workspace's own deal first, then the prices it subscribed at (a price change in
 * the platform console reaches it only at renewal), then the plan.
 */
export function effectiveLimits(plan: Plan, t: Pick<Tenant, 'overrides' | 'priceLock'>) {
  const o = t.overrides ?? {};
  const lock = t.priceLock;
  return {
    plan: plan.code,
    currency: lock?.currency ?? plan.currency,
    monthlyPrice: o.monthlyPrice ?? lock?.monthlyPrice ?? plan.monthlyPrice,
    yearlyPrice: o.yearlyPrice ?? lock?.yearlyPrice ?? plan.yearlyPrice,
    extraPersonPrice: lock?.extraPersonPrice ?? plan.extraPersonPrice,
    extra10gbPrice: lock?.extra10gbPrice ?? plan.extra10gbPrice,
    peopleIncluded: o.peopleIncluded ?? plan.peopleIncluded,
    storageBytes: o.storageBytes ?? plan.storageBytes,
    features: resolveFeatures(plan.features),
  };
}
