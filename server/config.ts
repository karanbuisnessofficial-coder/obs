import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, 'data'));

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@shashitech.com').trim().toLowerCase(),
  adminPasswordEnv: process.env.ADMIN_PASSWORD || '',
  adminPasswordHashEnv: process.env.ADMIN_PASSWORD_HASH || '',
  appUrl: (process.env.APP_URL || '').trim(),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  dataDir: DATA_DIR,
  dbPath: path.resolve(process.env.DB_PATH || path.join(DATA_DIR, 'shashitech.sqlite')),
  videosDir: path.resolve(process.env.VIDEOS_DIR || path.join(DATA_DIR, 'videos')),
  thumbnailsDir: path.resolve(process.env.THUMBNAILS_DIR || path.join(DATA_DIR, 'thumbnails')),
  uploadsDir: path.resolve(process.env.UPLOADS_DIR || path.join(DATA_DIR, 'uploads')),
  runDir: path.resolve(process.env.RUN_DIR || path.join(DATA_DIR, 'run')),
  backupsDir: path.resolve(process.env.BACKUPS_DIR || path.join(DATA_DIR, 'backups')),
  logsDir: path.resolve(process.env.LOGS_DIR || path.join(DATA_DIR, 'logs')),
  sessionTtlHours: Math.max(1, Math.min(720, Number(process.env.SESSION_TTL_HOURS || 168))),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024 * 1024), // 10 GB default cap
  chunkSizeBytes: 5 * 1024 * 1024, // 5 MB default chunk
  minFreeDiskReserveBytes: Number(process.env.MIN_FREE_DISK_RESERVE_BYTES || 512 * 1024 * 1024), // 512 MB safety buffer
  maxConcurrentStreams: Math.max(1, Math.min(16, Number(process.env.MAX_CONCURRENT_STREAMS || 2))),
  hasExplicitSessionSecret: Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16),
  hasExplicitEncryptionKey: Boolean(process.env.STREAM_KEY_ENCRYPTION_KEY && process.env.STREAM_KEY_ENCRYPTION_KEY.length >= 16),
  sessionSecret: process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex'),
  encryptionKeyRaw: process.env.STREAM_KEY_ENCRYPTION_KEY && process.env.STREAM_KEY_ENCRYPTION_KEY.length >= 16
    ? process.env.STREAM_KEY_ENCRYPTION_KEY
    : crypto.randomBytes(32).toString('hex'),
  cookieName: 'shashitech_session',
  csrfHeaderName: 'x-requested-with',
  csrfHeaderValue: 'ShashiTech',
};

export function ensureDirectories(): void {
  const dirs = [
    config.dataDir,
    config.videosDir,
    config.thumbnailsDir,
    config.uploadsDir,
    config.runDir,
    config.backupsDir,
    config.logsDir,
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  }
}

export function isPathInside(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'video.mp4');
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  return cleaned || 'video.mp4';
}
