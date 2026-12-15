import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { db } from './server/db/store';
import { sanitizeRequestInputs } from './server/middleware/auth';
import { adminDataRouter } from './server/routes/adminData';
import { authCompanyRouter } from './server/routes/authCompany';
import { eventsRouter } from './server/routes/events';
import { leaveReimbursementRouter } from './server/routes/leaveReimbursement';
import { mobileRouter } from './server/routes/mobile';
import { mobilePhase2Router } from './server/routes/mobilePhase2';
import { readyReportsFormsRouter, startPhase2Scheduler } from './server/routes/readyReportsForms';
import { tasksCustomersLocationsRouter } from './server/routes/tasksCustomersLocations';
import { usersRouter } from './server/routes/users';
import { seedDatabase } from './server/seed';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, storageProvider } from './server/services/storage';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  await db.connect();
  await seedDatabase({ force: false });

  const app = express();
  app.set('trust proxy', 1);

  // Security headers (configured to allow Vite & Google Maps tiles inside preview iframe)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      frameguard: false,
    })
  );

  // Scoped CORS (no wildcard with credentials)
  const allowedOrigins = new Set<string>(
    [
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      process.env.APP_URL,
      ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim()) : []),
    ].filter((v): v is string => Boolean(v))
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.has(origin) || origin.endsWith('.run.app')) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(sanitizeRequestInputs);

  // Safe uploaded photo proof delivery with path-traversal confinement
  app.get('/uploads/:filename', (req, res) => {
    const safePath = storageProvider.resolveSafeFilePath(req.params.filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.sendFile(safePath);
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'FieldTrack API',
      storageMode: db.getMode(),
      timestamp: new Date().toISOString(),
    });
  });

  // Mount API routes (Phase 1 + Phase 2 + Real-Time SSE)
  app.use('/api', authCompanyRouter);
  app.use('/api', eventsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/mobile', mobileRouter);
  app.use('/api/mobile', mobilePhase2Router);
  app.use('/api', adminDataRouter);
  app.use('/api', tasksCustomersLocationsRouter);
  app.use('/api', leaveReimbursementRouter);
  app.use('/api', readyReportsFormsRouter);

  // Start background scheduler for scheduled report subscriptions & daily overdue task alerts
  startPhase2Scheduler();

  // Structured API error handler (including Multer file type / size errors)
  app.use(
    '/api',
    (
      err: Error & { code?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `Uploaded file exceeds maximum allowed size (${MAX_UPLOAD_MB}MB). Please compress the image before uploading.`,
          code: 'FILE_TOO_LARGE',
          maxSizeBytes: MAX_UPLOAD_BYTES,
        });
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        res.status(400).json({
          error: 'Too many files uploaded in a single request.',
          code: 'TOO_MANY_FILES',
        });
        return;
      }
      if (err.message?.includes('Only JPEG, PNG') || err.message?.includes('Unsupported file type')) {
        res.status(400).json({ error: err.message, code: 'UNSUPPORTED_FILE_TYPE' });
        return;
      }
      console.error('[API Error]', err);
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  // Unknown API route -> 404 JSON
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in dev, or serve static dist/ in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[FieldTrack] Server running on http://localhost:${PORT} (mode=${db.getMode()})`);
  });
}

startServer().catch((err) => {
  console.error('[FieldTrack] Fatal startup error:', err);
  process.exit(1);
});
