import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config, isPathInside } from '../config.ts';
import { createDatabaseBackup, getDb, getSetting, restoreDatabaseBackup, setSetting } from '../db.ts';
import { checkBinary } from '../ffmpeg.ts';
import { collectSystemMetrics } from '../system.ts';
import { getActiveStreamCount } from '../streamEngine.ts';
import { requireAuth } from '../auth.ts';

export const systemRouter = Router();

// Minimal unauthenticated liveness probe for load balancers / systemd / health checks
systemRouter.get('/ping', (_req, res) => {
  res.json({ status: 'ok', service: 'shashitech-cloud-streaming', timestamp: new Date().toISOString() });
});

// Authenticated detailed system health & settings routes
systemRouter.use(requireAuth);

systemRouter.get('/health', async (_req, res) => {
  const [metrics, ffmpeg, ffprobe] = await Promise.all([
    collectSystemMetrics(),
    checkBinary('ffmpeg'),
    checkBinary('ffprobe'),
  ]);

  let dbHealthy = false;
  let dbSizeBytes = 0;
  try {
    getDb().prepare('SELECT 1 as ok').get();
    dbHealthy = true;
    if (fs.existsSync(config.dbPath)) {
      dbSizeBytes = fs.statSync(config.dbPath).size;
    }
  } catch {
    dbHealthy = false;
  }

  let storageWritable = false;
  try {
    const probeFile = path.join(config.runDir, '.health-check');
    fs.writeFileSync(probeFile, 'ok');
    fs.unlinkSync(probeFile);
    storageWritable = true;
  } catch {
    storageWritable = false;
  }

  res.json({
    online: true,
    apiHealthy: true,
    dbHealthy,
    dbSizeBytes,
    storageWritable,
    binaries: { ffmpeg, ffprobe },
    activeStreams: getActiveStreamCount(),
    metrics,
    security: {
      explicitSessionSecret: config.hasExplicitSessionSecret,
      explicitEncryptionKey: config.hasExplicitEncryptionKey,
      environment: config.nodeEnv,
      cookieMode: 'HttpOnly',
    },
  });
});

systemRouter.post('/test-connection', async (_req, res) => {
  const started = Date.now();
  const [ffmpeg, ffprobe] = await Promise.all([checkBinary('ffmpeg'), checkBinary('ffprobe')]);
  let dbOk = false;
  try {
    getDb().prepare('SELECT 1').get();
    dbOk = true;
  } catch {
    dbOk = false;
  }
  res.json({
    ok: dbOk,
    latencyMs: Date.now() - started,
    ffmpegAvailable: ffmpeg.available,
    ffprobeAvailable: ffprobe.available,
    dbHealthy: dbOk,
    checkedAt: new Date().toISOString(),
  });
});

systemRouter.get('/settings', (_req, res) => {
  res.json({
    maxConcurrentStreams: Number(getSetting('max_concurrent_streams', String(config.maxConcurrentStreams))),
    defaultMaxRetries: Number(getSetting('default_max_retries', '5')),
    defaultRetryBaseDelaySec: Number(getSetting('default_retry_base_delay_sec', '5')),
    storageWarningPercent: Number(getSetting('storage_warning_percent', '85')),
    historyRetentionDays: Number(getSetting('history_retention_days', '0')),
    serverLabel: getSetting('server_label', 'Oracle Cloud Streaming Node'),
    serverRegion: getSetting('server_region', 'Always Free Compute'),
    timezone: getSetting('timezone', 'UTC'),
    securityStatus: {
      explicitSessionSecret: config.hasExplicitSessionSecret,
      explicitEncryptionKey: config.hasExplicitEncryptionKey,
      adminEmail: config.adminEmail,
      envPasswordConfigured: Boolean(config.adminPasswordEnv || config.adminPasswordHashEnv),
      allowedOrigins: config.allowedOrigins,
    },
  });
});

const settingsSchema = z.object({
  maxConcurrentStreams: z.number().int().min(1).max(16).optional(),
  defaultMaxRetries: z.number().int().min(0).max(20).optional(),
  defaultRetryBaseDelaySec: z.number().int().min(2).max(120).optional(),
  storageWarningPercent: z.number().int().min(50).max(98).optional(),
  historyRetentionDays: z.number().int().min(0).max(3650).optional(),
  serverLabel: z.string().trim().min(1).max(100).optional(),
  serverRegion: z.string().trim().min(1).max(100).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
});

systemRouter.patch('/settings', (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
    return;
  }

  const map: Record<string, string | undefined> = {
    max_concurrent_streams: parsed.data.maxConcurrentStreams !== undefined ? String(parsed.data.maxConcurrentStreams) : undefined,
    default_max_retries: parsed.data.defaultMaxRetries !== undefined ? String(parsed.data.defaultMaxRetries) : undefined,
    default_retry_base_delay_sec: parsed.data.defaultRetryBaseDelaySec !== undefined ? String(parsed.data.defaultRetryBaseDelaySec) : undefined,
    storage_warning_percent: parsed.data.storageWarningPercent !== undefined ? String(parsed.data.storageWarningPercent) : undefined,
    history_retention_days: parsed.data.historyRetentionDays !== undefined ? String(parsed.data.historyRetentionDays) : undefined,
    server_label: parsed.data.serverLabel,
    server_region: parsed.data.serverRegion,
    timezone: parsed.data.timezone,
  };

  for (const [k, v] of Object.entries(map)) {
    if (v !== undefined) setSetting(k, v);
  }

  res.json({ ok: true });
});

systemRouter.get('/backups', (_req, res) => {
  if (!fs.existsSync(config.backupsDir)) {
    res.json([]);
    return;
  }
  const files = fs
    .readdirSync(config.backupsDir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((filename) => {
      const fullPath = path.join(config.backupsDir, filename);
      const stat = fs.statSync(fullPath);
      return { filename, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  res.json(files);
});

systemRouter.post('/backups', (_req, res) => {
  try {
    const backup = createDatabaseBackup();
    res.status(201).json({
      filename: backup.filename,
      sizeBytes: backup.sizeBytes,
      createdAt: backup.createdAt,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Backup failed.' });
  }
});

systemRouter.post('/backups/restore', (req, res) => {
  const parsed = z.object({ filename: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Backup filename is required.' });
    return;
  }
  try {
    restoreDatabaseBackup(parsed.data.filename);
    res.json({ ok: true, message: 'Database restored successfully.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
  }
});

systemRouter.get('/backups/:filename/download', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.resolve(config.backupsDir, safeName);
  if (!isPathInside(config.backupsDir, fullPath) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Backup not found.' });
    return;
  }
  res.download(fullPath, safeName);
});

systemRouter.delete('/backups/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.resolve(config.backupsDir, safeName);
  if (!isPathInside(config.backupsDir, fullPath) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Backup not found.' });
    return;
  }
  fs.unlinkSync(fullPath);
  res.json({ ok: true });
});
