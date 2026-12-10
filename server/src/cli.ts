/**
 * Administration commands built into the image:
 *   node server/dist/cli.js staff add <email> "<name>"     adds Integrata staff for the platform console; prints a
 *                                                          one-time password (two-step is set up at first sign-in)
 *   node server/dist/cli.js staff list
 */
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { hashPassword } from '@integrata/server-kit';
import { db, migrate, pool, schema } from './db/index.js';
import { ensurePlans } from './lib/plans.js';

const [area, cmd, ...args] = process.argv.slice(2);
await migrate();
await ensurePlans();
try {
  if (area === 'staff' && cmd === 'add' && args[0] && args[1]) {
    const email = args[0].toLowerCase();
    const password = crypto.randomBytes(12).toString('base64url');
    const [hit] = await db.select().from(schema.platformStaff).where(eq(schema.platformStaff.email, email));
    if (hit) await db.update(schema.platformStaff).set({ passwordHash: await hashPassword(password), totpSecret: null }).where(eq(schema.platformStaff.id, hit.id));
    else await db.insert(schema.platformStaff).values({ email, name: args[1], passwordHash: await hashPassword(password) });
    console.log(`${hit ? 'Reset' : 'Added'} ${email}. One-time password: ${password}\nSign in at /platform/sign-in and set up two-step.`);
  } else if (area === 'staff' && cmd === 'list') {
    for (const s of await db.select().from(schema.platformStaff)) console.log(`${s.email}\t${s.name}\t${s.totpSecret ? 'two-step on' : 'two-step not set up'}`);
  } else {
    console.log('Usage: cli.js staff add <email> "<name>" | staff list');
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
