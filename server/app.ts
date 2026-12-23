import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { enforceMfaSetup, errorHandler, loadUser } from './http.ts';
import { bootstrap } from './bootstrap.ts';
import { core } from './routes/core.ts';
import { leads } from './routes/leads.ts';
import { clients } from './routes/clients.ts';
import { tasks } from './routes/tasks.ts';
import { dashboards } from './routes/dashboards.ts';
import { reminders, webhooks } from './routes/reminders.ts';
import { excel } from './routes/excel.ts';
import { billing } from './routes/billing.ts';
import { clientRecords } from './routes/client-records.ts';
import { extras } from './routes/extras.ts';
import { reports } from './routes/reports.ts';
import { insights } from './routes/insights.ts';
import { portal, portalAdmin } from './routes/portal.ts';
import { quotes } from './routes/quotes.ts';
import { integrations } from './routes/integrations.ts';
import './services/monitoring.ts';

import { DEMO } from './demo.ts';
import { seedDemo } from './demo-seed.ts';
import { get } from './db.ts';

bootstrap();
if (DEMO && !get('SELECT 1 FROM clients LIMIT 1')) {
  const n = seedDemo();
  console.log(`[demo] Loaded demo data: ${n.clients} clients, ${n.tasks} tasks, ${n.leads} leads`);
}

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.CRM_TRUST_PROXY === '1' ? 1 : false);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '25mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Webhooks first: no session needed
app.use('/api/webhooks', webhooks);

// CSRF guard: state-changing API calls must come from our own origin (cookie auth + SameSite=Lax + this check)
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host && !process.env.CRM_ALLOWED_ORIGIN?.split(',').includes(origin))
    return res.status(403).json({ error: 'Cross-origin request blocked' });
  next();
});
app.use('/api', loadUser, enforceMfaSetup);
app.use('/api', core);
app.use('/api', insights);
app.use('/api/leads', leads);
app.use('/api/clients', clients);
app.use('/api/clients', clientRecords);
app.use('/api/billing', billing);
app.use('/api/reports', reports);
app.use('/api/quotes', quotes);
app.use('/api', integrations);
app.use('/api/portal', portal);
app.use('/api', portalAdmin);
app.use('/api', extras);
app.use('/api/tasks', tasks);
app.use('/api/dashboards', dashboards);
app.use('/api/reminders', reminders);
app.use('/api/excel', excel);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built SPA in production
const dist = path.resolve(import.meta.dirname, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use(errorHandler);

