/**
 * Integrata Documents' own tables. Shared tables with `tenant_id` (STANDARD.md §3.2). The kit's tables (sessions,
 * audit log) come from `runKitMigrations`; documents, folders and versions arrive in release step 3.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ts('created_at').notNull().defaultNow();

/** Plans and prices — rows, edited by platform staff (Platform → Plans), never code. */
export const plans = pgTable('plans', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  monthlyPrice: numeric('monthly_price', { precision: 12, scale: 2 }).notNull(),
  yearlyPrice: numeric('yearly_price', { precision: 12, scale: 2 }).notNull(),
  currency: text('currency').notNull().default('INR'),
  peopleIncluded: integer('people_included').notNull(),
  storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull(),
  extraPersonPrice: numeric('extra_person_price', { precision: 12, scale: 2 }).notNull(),
  extra10gbPrice: numeric('extra_10gb_price', { precision: 12, scale: 2 }).notNull(),
  trialDays: integer('trial_days').notNull().default(0),
  /** Plan features switched on (lib/features.ts). */
  features: jsonb('features').$type<Record<string, boolean>>().notNull().default({}),
  onSignUp: boolean('on_sign_up').notNull().default(false),
  sort: integer('sort').notNull().default(0),
  updatedBy: text('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export interface PlanOverrides { monthlyPrice?: string; yearlyPrice?: string; peopleIncluded?: number; storageBytes?: number; note?: string }
/** The plan's prices when the workspace subscribed: a later price change reaches it only at renewal. */
export interface PriceLock { monthlyPrice: string; yearlyPrice: string; extraPersonPrice: string; extra10gbPrice: string; currency: string; lockedAt: string }

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | SUSPENDED
  planCode: text('plan_code').notNull().references(() => plans.code),
  billingPeriod: text('billing_period').notNull().default('MONTH'), // MONTH | YEAR
  renewsOn: date('renews_on'),
  trialEndsOn: date('trial_ends_on'),
  overrides: jsonb('overrides').$type<PlanOverrides>().notNull().default({}),
  priceLock: jsonb('price_lock').$type<PriceLock | null>(),
  requireTwoStep: boolean('require_two_step').notNull().default(false),
  /** Passwords for everyone, administrators only, or off (Integrata sign-in only). */
  passwordPolicy: text('password_policy').notNull().default('EVERYONE'), // EVERYONE | ADMINS | OFF
  integrataOrgId: text('integrata_org_id'),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, (t) => [uniqueIndex('tenants_slug').on(t.slug), uniqueIndex('tenants_integrata_org').on(t.integrataOrgId).where(sql`integrata_org_id IS NOT NULL`)]);

/** People: one account, possibly in several workspaces. */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  /** Authenticator secret, sealed with SECRETS_KEY. */
  totpSecret: text('totp_secret'),
  /** SHA-256 of unused recovery codes. */
  recoveryCodes: text('recovery_codes').array().notNull().default(sql`'{}'::text[]`),
  integrataSub: text('integrata_sub'),
  lastSignInAt: ts('last_sign_in_at'),
  createdAt: created(),
}, (t) => [uniqueIndex('users_email').on(t.email), uniqueIndex('users_integrata_sub').on(t.integrataSub).where(sql`integrata_sub IS NOT NULL`)]);

export const memberships = pgTable('memberships', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | DISABLED
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.userId] }), index('memberships_user').on(t.userId)]);

/** Each workspace's roles: copies of the built-in ones (lib/permissions.ts), which it may change unless locked. */
export const roles = pgTable('roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  permissions: text('permissions').array().notNull().default(sql`'{}'::text[]`),
  locked: boolean('locked').notNull().default(false),
  builtIn: boolean('built_in').notNull().default(false),
  createdAt: created(),
}, (t) => [uniqueIndex('roles_tenant_key').on(t.tenantId, t.key)]);

export const memberRoles = pgTable('member_roles', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.roleId] })]);

export const invites = pgTable('invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  roleIds: uuid('role_ids').array().notNull(),
  tokenHash: text('token_hash').notNull(),
  invitedBy: uuid('invited_by').notNull(),
  expiresAt: ts('expires_at').notNull(),
  acceptedAt: ts('accepted_at'),
  createdAt: created(),
}, (t) => [uniqueIndex('invites_token').on(t.tokenHash), index('invites_tenant').on(t.tenantId)]);

/** Integrata staff for the platform console (their own sign-in, two-step always). */
export const platformStaff = pgTable('platform_staff', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  totpSecret: text('totp_secret'),
  createdAt: created(),
}, (t) => [uniqueIndex('platform_staff_email').on(t.email)]);

export type Tenant = typeof tenants.$inferSelect;
export type User = typeof users.$inferSelect;
export type Plan = typeof plans.$inferSelect;
export type Role = typeof roles.$inferSelect;
