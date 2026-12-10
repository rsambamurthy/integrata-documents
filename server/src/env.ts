/** Settings from the environment, checked once at start-up. */
import { z, storageEnvShape } from '@integrata/server-kit';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4600),
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().default(10),
  /** Public address, e.g. https://documents.integratatech.ai (links in emails, Integrata sign-in). */
  PUBLIC_URL: z.url(),
  /** Seals two-step secrets and other secrets at rest: 32 random bytes, base64 (openssl rand -base64 32). Keep it; to
   *  change it, put the old one in SECRETS_KEY_PREVIOUS. */
  SECRETS_KEY: z.string().refine((v) => Buffer.from(v.trim(), 'base64').length === 32, { error: 'SECRETS_KEY must be 32 random bytes in base64 (openssl rand -base64 32)' }),
  SECRETS_KEY_PREVIOUS: z.string().optional(),
  /** smtp(s)://user:pass@host:port — without it, emails are written to the log (development). */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('Integrata Documents <no-reply@integratatech.ai>'),
  /** Sign in with Integrata (all three, or none). */
  INTEGRATA_ISSUER: z.string().optional(),
  INTEGRATA_CLIENT_ID: z.string().optional(),
  INTEGRATA_CLIENT_SECRET: z.string().optional(),
  /** Comma-separated addresses told about new sign-ups (with Platform → Settings). */
  PLATFORM_ALERT_EMAILS: z.string().optional(),
  /** File storage and virus scan (used from release step 3). */
  ...storageEnvShape({ azureContainer: 'documents' }),
  UPLOAD_DIR: z.string().default('./uploads'),
});

const raw = schema.parse(process.env);

export const env = {
  ...raw,
  production: raw.NODE_ENV === 'production',
  test: raw.NODE_ENV === 'test',
  baseUrl: raw.PUBLIC_URL.replace(/\/$/, ''),
  integrataOn: !!(raw.INTEGRATA_ISSUER && raw.INTEGRATA_CLIENT_ID && raw.INTEGRATA_CLIENT_SECRET),
};
