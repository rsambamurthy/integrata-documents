/**
 * Two-step sign-in with an authenticator app, for workspace people and platform staff alike (one set of rules).
 * The secret being set up travels sealed to the browser and back, so nothing is stored until the first code is right.
 */
import crypto from 'node:crypto';
import { HttpError, newTotp, sha256, verifyTotp } from '@integrata/server-kit';
import { PRODUCT, secrets } from '../lib/context.js';

export async function startSetup(account: string) {
  const t = await newTotp({ issuer: PRODUCT, account });
  return { pending: secrets.seal(t.secret), otpauthUrl: t.otpauthUrl, qrDataUrl: t.qrDataUrl };
}

/** Checks the first code against the pending secret; returns the sealed secret to store and fresh recovery codes. */
export function confirmSetup(pending: string, code: string) {
  let secret: string;
  try { secret = secrets.open(pending); } catch { throw new HttpError(400, 'Start the set-up again.', undefined, 'SETUP_EXPIRED'); }
  if (!verifyTotp(secret, code)) throw new HttpError(400, 'That code is not right. Check the time on your phone and try again.', undefined, 'CODE_WRONG');
  const recovery = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})/, '$1-'));
  return { sealedSecret: secrets.seal(secret), recovery, recoveryHashes: recovery.map((c) => sha256(c.replace(/[^A-Z0-9]/g, ''))) };
}

/**
 * A code at sign-in: the authenticator's 6 digits, or one unused recovery code (used up). Returns the recovery hashes
 * left when a recovery code was used, so the caller can store them.
 */
export function checkCode(sealedSecret: string | null, recoveryHashes: string[], code: string): { ok: boolean; amr: string[]; remaining?: string[] } {
  const c = code.trim().toUpperCase();
  if (sealedSecret && /^\d{6}$/.test(c)) {
    try { if (verifyTotp(secrets.open(sealedSecret), c)) return { ok: true, amr: ['pwd', 'otp'] }; } catch { /* unreadable secret */ }
    return { ok: false, amr: [] };
  }
  const h = sha256(c.replace(/[^A-Z0-9]/g, ''));
  if (recoveryHashes.includes(h)) return { ok: true, amr: ['pwd', 'otp'], remaining: recoveryHashes.filter((x) => x !== h) };
  return { ok: false, amr: [] };
}
