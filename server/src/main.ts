import { logger } from '@integrata/server-kit';
import { createApp } from './app.js';
import { migrate } from './db/index.js';
import { env } from './env.js';
import { startJobs } from './jobs.js';
import { ensurePlans } from './lib/plans.js';

await migrate();
await ensurePlans();
await startJobs();
createApp().listen(env.PORT, () => logger.info({ port: env.PORT, url: env.baseUrl, integrata: env.integrataOn }, 'Integrata Documents started'));
