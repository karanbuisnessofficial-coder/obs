import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config, ensureDirectories } from './config.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureDirectories();
  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  initSchema(db);
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors during shutdown
    }
    dbInstance = null;
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_user (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      admin_email TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL UNIQUE,
      thumbnail_filename TEXT,
      mime_type TEXT NOT NULL,
      format TEXT,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      duration_seconds REAL NOT NULL DEFAULT 0,
      width INTEGER,
      height INTEGER,
      video_codec TEXT,
      audio_codec TEXT,
      fps REAL,
      bitrate_bps INTEGER,
      status TEXT NOT NULL DEFAULT 'ready',
      probe_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS upload_sessions (
      id TEXT PRIMARY KEY,
      original_filename TEXT NOT NULL,
      title TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      total_size_bytes INTEGER NOT NULL,
      chunk_size_bytes INTEGER NOT NULL,
      received_bytes INTEGER NOT NULL DEFAULT 0,
      total_chunks INTEGER NOT NULL,
      uploaded_chunks_json TEXT NOT NULL DEFAULT '[]',
      temp_filename TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'uploading',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      loop_enabled INTEGER NOT NULL DEFAULT 1,
      shuffle_enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlist_items (
      id TEXT PRIMARY KEY,
      playlist_id TEXT NOT NULL,
      video_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      added_at TEXT NOT NULL,
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS streams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      rtmp_url TEXT NOT NULL,
      stream_key_encrypted TEXT NOT NULL DEFAULT '',
      stream_key_last4 TEXT,
      playlist_id TEXT,
      resolution TEXT NOT NULL DEFAULT '1920x1080',
      fps INTEGER NOT NULL DEFAULT 30,
      video_bitrate_kbps INTEGER NOT NULL DEFAULT 4500,
      audio_bitrate_kbps INTEGER NOT NULL DEFAULT 128,
      video_codec TEXT NOT NULL DEFAULT 'libx264',
      audio_codec TEXT NOT NULL DEFAULT 'aac',
      preset TEXT NOT NULL DEFAULT 'veryfast',
      loop_mode TEXT NOT NULL DEFAULT 'playlist',
      auto_resume_on_boot INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 5,
      retry_base_delay_sec INTEGER NOT NULL DEFAULT 5,
      desired_state TEXT NOT NULL DEFAULT 'stopped',
      runtime_state TEXT NOT NULL DEFAULT 'stopped',
      rtmp_connected INTEGER NOT NULL DEFAULT 0,
      youtube_ingest_status TEXT NOT NULL DEFAULT 'unverified',
      pid INTEGER,
      current_video_id TEXT,
      current_video_title TEXT,
      started_at TEXT,
      stopped_at TEXT,
      last_heartbeat_at TEXT,
      last_error TEXT,
      restart_count INTEGER NOT NULL DEFAULT 0,
      current_session_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS stream_sessions (
      id TEXT PRIMARY KEY,
      stream_id TEXT NOT NULL,
      stream_name TEXT NOT NULL,
      playlist_id TEXT,
      playlist_name TEXT,
      started_at TEXT NOT NULL,
      stopped_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      exit_status TEXT NOT NULL DEFAULT 'running',
      error_message TEXT,
      restart_events INTEGER NOT NULL DEFAULT 0,
      config_snapshot_json TEXT,
      FOREIGN KEY (stream_id) REFERENCES streams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stream_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stream_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (stream_id) REFERENCES streams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      stream_id TEXT NOT NULL,
      playlist_id TEXT,
      action TEXT NOT NULL DEFAULT 'start',
      start_at TEXT,
      end_at TEXT,
      recurrence TEXT NOT NULL DEFAULT 'once',
      days_of_week_json TEXT NOT NULL DEFAULT '[]',
      time_of_day TEXT,
      duration_minutes INTEGER,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT,
      last_result TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (stream_id) REFERENCES streams(id) ON DELETE CASCADE,
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL DEFAULT 'info',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resource_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cpu_percent REAL NOT NULL,
      ram_used_bytes INTEGER NOT NULL,
      ram_total_bytes INTEGER NOT NULL,
      disk_used_bytes INTEGER NOT NULL,
      disk_total_bytes INTEGER NOT NULL,
      active_streams INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_playlist_items_playlist ON playlist_items(playlist_id, position);
    CREATE INDEX IF NOT EXISTS idx_stream_sessions_stream ON stream_sessions(stream_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_stream_logs_stream ON stream_logs(stream_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_resource_samples_time ON resource_samples(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  `);

  const now = new Date().toISOString();
  const defaultSettings: Record<string, string> = {
    max_concurrent_streams: String(config.maxConcurrentStreams),
    default_max_retries: '5',
    default_retry_base_delay_sec: '5',
    storage_warning_percent: '85',
    history_retention_days: '0', // 0 = never delete automatically
    server_label: 'Oracle Cloud Streaming Node',
    server_region: 'Always Free Compute (configure)',
    timezone: 'UTC',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v, now);
  }
}

export function getSetting(key: string, fallback = ''): string {
  const db = getDb();
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  db.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run(key, value, new Date().toISOString());
}

export function addNotification(level: 'info' | 'warning' | 'error' | 'success', title: string, message: string): void {
  const db = getDb();
  const id = cryptoRandomId();
  db.prepare(
    'INSERT INTO notifications (id, level, title, message, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(id, level, title.slice(0, 140), message.slice(0, 600), new Date().toISOString());
}

function cryptoRandomId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createDatabaseBackup(): { filename: string; path: string; sizeBytes: number; createdAt: string } {
  ensureDirectories();
  const db = getDb();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `shashitech-backup-${stamp}.sqlite`;
  const targetPath = path.join(config.backupsDir, filename);

  // Use SQLite VACUUM INTO for a consistent hot backup without blocking WAL reads
  const safeEscaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${safeEscaped}';`);

  const stat = fs.statSync(targetPath);
  return {
    filename,
    path: targetPath,
    sizeBytes: stat.size,
    createdAt: new Date().toISOString(),
  };
}

export function restoreDatabaseBackup(filename: string): void {
  const safeName = path.basename(filename);
  const backupPath = path.resolve(config.backupsDir, safeName);
  if (!backupPath.startsWith(config.backupsDir + path.sep) || !fs.existsSync(backupPath)) {
    throw new Error('Backup file not found.');
  }
  closeDb();
  const walPath = `${config.dbPath}-wal`;
  const shmPath = `${config.dbPath}-shm`;
  fs.copyFileSync(backupPath, config.dbPath);
  if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
  if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);
  getDb();
}
