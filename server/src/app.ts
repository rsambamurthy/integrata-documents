/** Integrata Documents' web app: the kit's security set-up, the JSON APIs and the screens. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { HttpError, csrfGuard, errorHandler, healthHandler, noStore, securityHeaders } from '@integrata/server-kit';
import { pool } from './db/index.js';
import { mailer } from './lib/context.js';
import { env } from './env.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes, meRoutes } from './routes/auth.js';
import { platformRoutes } from './routes/platform.js';

const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders({ https: env.production }));

  // The database must answer; the health check never names it.
  app.get('/api/health', healthHandler({ check: () => pool.query('select 1') }));

  app.use('/api', noStore, csrfGuard(), express.json({ limit: '100kb' }));
  app.use('/api/auth', authRoutes());
  app.use('/api/me', meRoutes());
  app.use('/api/admin', adminRoutes());
  app.use('/api/platform', platformRoutes());
  // Browser tests only: the last invitation link sent to an address. Never in production, and only with E2E_HOOKS=1.
  if (!env.production && process.env.E2E_HOOKS === '1') {
    app.get('/api/test/last-invite', (req, res) => { res.type('text').send(mailer.lastTo(String(req.query.email ?? ''))?.text.match(/\/invite\/([\w-]+)/)?.[1] ?? ''); });
  }
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found', undefined, 'NOT_FOUND')));

  // Screens (built by Vite). Any other address opens the app, which routes in the browser.
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.join(webDist, 'index.html')); });
  }

  app.use(errorHandler());
  return app;
}
