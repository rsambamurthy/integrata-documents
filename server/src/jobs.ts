/** Background jobs (pg-boss through the kit: each runs once, even with several instances). Times are IST. */
import { createJobs, logger } from '@integrata/server-kit';
import { env } from './env.js';
import { platformSessions, sessions } from './lib/context.js';

export function startJobs() {
  const jobs = createJobs({ databaseUrl: env.DATABASE_URL, enabled: !env.test, logger, tz: 'Asia/Kolkata' });
  jobs.defineJob('sessions.purge', async () => {
    const n = (await sessions.purgeExpired()) + (await platformSessions.purgeExpired());
    logger.info({ ended: n }, 'expired sessions removed');
  }, { policy: 'singleton' });
  return jobs.start([{ name: 'sessions.purge', cron: '17 3 * * *' }]);
}
