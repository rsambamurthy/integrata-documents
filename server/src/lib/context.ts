/** The kit's shared pieces, set up once for Integrata Documents. */
import { createAudit, createMailer, createSessions, integrataSignIn, logger, secretBox, type AuditActor } from '@integrata/server-kit';
import type { Request } from 'express';
import { pool } from '../db/index.js';
import { env } from '../env.js';

export const PRODUCT = 'Integrata Documents';

/** Workspace sign-ins. */
export const sessions = createSessions({ db: pool, cookieName: 'dm_session', secure: env.production });
/** Platform (Integrata staff) sign-ins: a separate cookie, shorter life. */
export const platformSessions = createSessions({ db: pool, cookieName: 'dm_platform', secure: env.production, lifetimeMs: 12 * 3600_000, idleMs: 2 * 3600_000 });

export const audit = createAudit(pool);
export const mailer = createMailer({ smtpUrl: env.SMTP_URL, from: env.MAIL_FROM, production: env.production, quiet: env.test, logger });
export const secrets = secretBox(env.SECRETS_KEY, env.SECRETS_KEY_PREVIOUS?.split(',').filter(Boolean) ?? []);

export const integrata = env.integrataOn
  ? integrataSignIn({
    issuer: env.INTEGRATA_ISSUER!, clientId: env.INTEGRATA_CLIENT_ID!, clientSecret: env.INTEGRATA_CLIENT_SECRET!,
    redirectUri: `${env.baseUrl}/api/auth/integrata/callback`, postLogoutRedirectUri: `${env.baseUrl}/sign-in`,
  })
  : undefined;

export const link = (p: string) => `${env.baseUrl}${p}`;

/** The person (or job) behind a request, for the audit log. */
export function actorOf(req: Request): AuditActor {
  if (req.me) return { type: 'USER', id: req.me.user.id, name: req.me.user.name };
  if (req.staff) return { type: 'PLATFORM', id: req.staff.id, name: req.staff.name };
  return { type: 'SYSTEM' };
}

/** Write to the audit log with the request's person and address. */
export const record = (req: Request, tenantId: string | null, action: string, subject?: { type: string; id: string } | null, detail?: Record<string, unknown> | null) =>
  audit.write({ tenantId, actor: actorOf(req), action, subject, detail, ip: req.ip ?? null });

/* Request context set by the middleware in services/access.ts and routes/platform.ts. */
import type { Tenant, User } from '../db/schema.js';
import type { Permission } from './permissions.js';
import type { Feature } from './features.js';

export interface Me {
  user: User;
  tenant: Tenant;
  permissions: Set<Permission>;
  features: Record<Feature, boolean>;
  roleKeys: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { me?: Me; staff?: { id: string; name: string; email: string } } }
}
