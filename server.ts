import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { config, ensureDirectories } from './server/config.ts';
import { getDb, closeDb } from './server/db.ts';
import { syncAdminFromEnv } from './server/auth.ts';
import { initStreamEngine, shutdownAllStreams } from './server/streamEngine.ts';
import { startScheduler, stopScheduler } from './server/scheduler.ts';
import { authRouter } from './server/routes/auth.ts';
import { videosRouter, uploadsRouter } from './server/routes/videos.ts';
import { playlistsRouter } from './server/routes/playlists.ts';
import { streamsRouter } from './server/routes/streams.ts';
import { schedulesRouter } from './server/routes/schedules.ts';
import { analyticsRouter } from './server/routes/analytics.ts';
import { systemRouter } from './server/routes/system.ts';

async function bootstrap() {
  ensureDirectories();
  getDb();
  await syncAdminFromEnv();
  await initStreamEngine();
  startScheduler();

  if (!config.hasExplicitSessionSecret) {
    console.warn('[security] SESSION_SECRET not set in env. Using ephemeral in-memory key (sessions reset on restart).');
  }
  if (!config.hasExplicitEncryptionKey) {
    console.warn('[security] STREAM_KEY_ENCRYPTION_KEY not set in env. Using ephemeral in-memory key (saved stream keys require re-entry after restart).');
  }

  const app = express();
  app.set('trust proxy', 1);

  // Security headers (keep frameguard off in preview iframe, enforce strict X-Content-Type-Options etc.)
  app.use(
    helmet({
      contentSecurityPolicy: false, // Configured at edge (Netlify/Caddy) and Vite serves inline dev scripts
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      frameguard: false,
    })
  );

  // Strict CORS configuration (no wildcard with credentials)
  const allowedOriginSet = new Set<string>(config.allowedOrigins);
  if (config.appUrl) allowedOriginSet.add(config.appUrl.replace(/\/+$/, ''));

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true); // same-origin / server-to-server
        if (allowedOriginSet.has(origin.replace(/\/+$/, ''))) {
          return callback(null, true);
        }
        try {
          const url = new URL(origin);
          if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
            return callback(null, true);
          }
          // Allow *.netlify.app when explicitly configured via ALLOWED_ORIGINS or matching APP_URL
          return callback(null, false);
        } catch {
          return callback(null, false);
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Requested-With'],
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  // Global API rate limit (excludes high-frequency chunk uploads)
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path.startsWith('/uploads/') || req.path.includes('/events'),
    message: { error: 'Rate limit exceeded. Please slow down.' },
  });
  app.use('/api', apiLimiter);

  // Mount API routes
  app.use('/api/auth', authRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/videos', videosRouter);
  app.use('/api/playlists', playlistsRouter);
  app.use('/api/streams', streamsRouter);
  app.use('/api/schedules', schedulesRouter);
  app.use('/api/system', systemRouter);
  app.use('/api', analyticsRouter);

  // API 404 handler
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Frontend serving: Vite middleware in development, static dist/ in production
  const distDir = path.resolve(process.cwd(), 'dist');
  if (!config.isProduction && process.env.SERVE_STATIC !== 'true') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).json({ service: 'Shashi Tech Cloud Streaming API', status: 'running' });
    });
  }

  // Centralized error handler (never leaks stack traces to clients)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[server error]', err.message);
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.info(`[shashitech] Cloud Streaming server listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
    console.info(`[shashitech] Data directory: ${config.dataDir}`);
  });

  const handleShutdown = async (signal: string) => {
    console.info(`[shashitech] Received ${signal}. Shutting down gracefully...`);
    stopScheduler();
    await shutdownAllStreams();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 6000);
  };

  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
  process.on('SIGINT', () => void handleShutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[shashitech] Fatal startup error:', err);
  process.exit(1);
});
