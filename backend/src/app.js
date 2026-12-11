import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { authenticate } from './lib/auth.js';
import { errorHandler } from './lib/errors.js';
import { attendanceRouter } from './routes/attendance.js';
import { authRouter } from './routes/auth.js';
import { dashboardRouter } from './routes/dashboard.js';
import { employeesRouter } from './routes/employees.js';
import { leaveRouter } from './routes/leave.js';
import { orgRouter } from './routes/org.js';
import { payrollRouter } from './routes/payroll.js';
import { settingsRouter } from './routes/settings.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));
  app.use((req, _res, next) => {
    req.requestId = req.get('x-request-id') || crypto.randomUUID();
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);

  const api = express.Router();
  api.use(authenticate);
  api.use('/dashboard', dashboardRouter);
  api.use('/employees', employeesRouter);
  api.use('/org', orgRouter);
  api.use('/attendance', attendanceRouter);
  api.use('/leave', leaveRouter);
  api.use('/payroll', payrollRouter);
  api.use('/settings', settingsRouter);
  app.use('/api', api);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));

  // Mode satu perintah: API dan tampilan hasil build dilayani dari satu port.
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
  if (process.env.SERVE_FRONTEND === '1' && fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
