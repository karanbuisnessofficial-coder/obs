import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config, isPathInside } from '../config.ts';
import { getDb, getSetting } from '../db.ts';
import { collectSystemMetrics } from '../system.ts';
import { checkBinary } from '../ffmpeg.ts';
import { getActiveStreamCount, serializeStream, type StreamRow } from '../streamEngine.ts';
import { requireAuth } from '../auth.ts';

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth);

analyticsRouter.get('/dashboard', async (_req, res) => {
  const db = getDb();
  const totalVideos = (db.prepare('SELECT COUNT(*) as c FROM videos').get() as { c: number }).c;
  const totalPlaylists = (db.prepare('SELECT COUNT(*) as c FROM playlists').get() as { c: number }).c;
  const allStreams = db.prepare('SELECT * FROM streams ORDER BY updated_at DESC').all() as unknown as StreamRow[];
  const serializedStreams = allStreams.map(serializeStream);
  const activeStreams = serializedStreams.filter((s) => s.ffmpegRunning).length;
  const stoppedStreams = serializedStreams.length - activeStreams;

  const recentSessions = db
    .prepare('SELECT * FROM stream_sessions ORDER BY started_at DESC LIMIT 8')
    .all() as Array<{
      id: string;
      stream_id: string;
      stream_name: string;
      playlist_name: string | null;
      started_at: string;
      stopped_at: string | null;
      duration_seconds: number;
      exit_status: string;
      error_message: string | null;
      restart_events: number;
    }>;

  const notifications = db
    .prepare('SELECT id, level, title, message, is_read, created_at FROM notifications ORDER BY created_at DESC LIMIT 12')
    .all() as Array<{ id: string; level: string; title: string; message: string; is_read: number; created_at: string }>;

  const samples = db
    .prepare(
      'SELECT cpu_percent, ram_used_bytes, ram_total_bytes, disk_used_bytes, disk_total_bytes, active_streams, created_at FROM resource_samples ORDER BY id DESC LIMIT 36'
    )
    .all()
    .reverse() as Array<{
      cpu_percent: number;
      ram_used_bytes: number;
      ram_total_bytes: number;
      disk_used_bytes: number;
      disk_total_bytes: number;
      active_streams: number;
      created_at: string;
    }>;

  const [metrics, ffmpeg, ffprobe] = await Promise.all([
    collectSystemMetrics(),
    checkBinary('ffmpeg'),
    checkBinary('ffprobe'),
  ]);

  res.json({
    counts: {
      totalVideos,
      totalPlaylists,
      totalStreams: serializedStreams.length,
      activeStreams,
      stoppedStreams,
      maxConcurrentStreams: Number(getSetting('max_concurrent_streams', String(config.maxConcurrentStreams))),
    },
    streams: serializedStreams,
    metrics,
    binaries: { ffmpeg, ffprobe },
    recentSessions: recentSessions.map((r) => ({
      id: r.id,
      streamId: r.stream_id,
      streamName: r.stream_name,
      playlistName: r.playlist_name,
      startedAt: r.started_at,
      stoppedAt: r.stopped_at,
      durationSeconds: r.duration_seconds,
      exitStatus: r.exit_status,
      errorMessage: r.error_message,
      restartEvents: r.restart_events,
    })),
    notifications: notifications.map((n) => ({
      id: n.id,
      level: n.level,
      title: n.title,
      message: n.message,
      isRead: Boolean(n.is_read),
      createdAt: n.created_at,
    })),
    resourceTrend: samples.map((s) => ({
      timestamp: s.created_at,
      cpuPercent: s.cpu_percent,
      ramPercent: s.ram_total_bytes > 0 ? Math.round((s.ram_used_bytes / s.ram_total_bytes) * 1000) / 10 : 0,
      activeStreams: s.active_streams,
    })),
  });
});

analyticsRouter.get('/history', (req, res) => {
  const db = getDb();
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim().toLowerCase();
  const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200)));

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (search) {
    clauses.push('(LOWER(stream_name) LIKE ? OR LOWER(COALESCE(playlist_name, \'\')) LIKE ? OR LOWER(COALESCE(error_message, \'\')) LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (status && status !== 'all') {
    clauses.push('LOWER(exit_status) = ?');
    params.push(status);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM stream_sessions ${where} ORDER BY started_at DESC LIMIT ?`)
    .all(...params, limit) as Array<{
      id: string;
      stream_id: string;
      stream_name: string;
      playlist_id: string | null;
      playlist_name: string | null;
      started_at: string;
      stopped_at: string | null;
      duration_seconds: number;
      exit_status: string;
      error_message: string | null;
      restart_events: number;
      config_snapshot_json: string | null;
    }>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      streamId: r.stream_id,
      streamName: r.stream_name,
      playlistId: r.playlist_id,
      playlistName: r.playlist_name,
      startedAt: r.started_at,
      stoppedAt: r.stopped_at,
      durationSeconds: r.duration_seconds,
      exitStatus: r.exit_status,
      errorMessage: r.error_message,
      restartEvents: r.restart_events,
      configSnapshot: r.config_snapshot_json ? JSON.parse(r.config_snapshot_json) : null,
    }))
  );
});

analyticsRouter.get('/analytics', async (_req, res) => {
  const db = getDb();
  const sessionAgg = db
    .prepare(
      `SELECT
         COUNT(*) as total_sessions,
         COALESCE(SUM(duration_seconds), 0) as total_duration_seconds,
         COALESCE(AVG(NULLIF(duration_seconds, 0)), 0) as avg_duration_seconds,
         SUM(CASE WHEN exit_status IN ('running', 'stopped', 'completed') THEN 1 ELSE 0 END) as successful_sessions,
         SUM(CASE WHEN exit_status IN ('failed', 'spawn_failed') THEN 1 ELSE 0 END) as failed_sessions,
         COALESCE(SUM(restart_events), 0) as total_restarts
       FROM stream_sessions`
    )
    .get() as {
      total_sessions: number;
      total_duration_seconds: number;
      avg_duration_seconds: number;
      successful_sessions: number;
      failed_sessions: number;
      total_restarts: number;
    };

  const playlistUsage = db
    .prepare(
      `SELECT COALESCE(p.name, 'Unassigned') as name, COUNT(DISTINCT pi.video_id) as videos, COUNT(DISTINCT ss.id) as sessions
       FROM playlists p
       LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
       LEFT JOIN stream_sessions ss ON ss.playlist_id = p.id
       GROUP BY p.id
       ORDER BY sessions DESC, videos DESC
       LIMIT 10`
    )
    .all() as Array<{ name: string; videos: number; sessions: number }>;

  const statusBreakdown = db
    .prepare('SELECT exit_status as status, COUNT(*) as count FROM stream_sessions GROUP BY exit_status')
    .all() as Array<{ status: string; count: number }>;

  const resourceHistory = db
    .prepare(
      'SELECT cpu_percent, ram_used_bytes, ram_total_bytes, disk_used_bytes, disk_total_bytes, active_streams, created_at FROM resource_samples ORDER BY id DESC LIMIT 120'
    )
    .all()
    .reverse() as Array<{
      cpu_percent: number;
      ram_used_bytes: number;
      ram_total_bytes: number;
      disk_used_bytes: number;
      disk_total_bytes: number;
      active_streams: number;
      created_at: string;
    }>;

  const metrics = await collectSystemMetrics();

  res.json({
    summary: {
      totalSessions: sessionAgg.total_sessions || 0,
      totalStreamingHours: Math.round(((sessionAgg.total_duration_seconds || 0) / 3600) * 100) / 100,
      averageSessionMinutes: Math.round(((sessionAgg.avg_duration_seconds || 0) / 60) * 10) / 10,
      successfulStarts: sessionAgg.successful_sessions || 0,
      failedSessions: sessionAgg.failed_sessions || 0,
      totalRestartEvents: sessionAgg.total_restarts || 0,
      activeStreamsNow: getActiveStreamCount(),
    },
    statusBreakdown,
    playlistUsage,
    resourceHistory: resourceHistory.map((r) => ({
      timestamp: r.created_at,
      cpuPercent: r.cpu_percent,
      ramPercent: r.ram_total_bytes > 0 ? Math.round((r.ram_used_bytes / r.ram_total_bytes) * 1000) / 10 : 0,
      diskPercent: r.disk_total_bytes > 0 ? Math.round((r.disk_used_bytes / r.disk_total_bytes) * 1000) / 10 : 0,
      activeStreams: r.active_streams,
    })),
    storage: {
      disk: metrics.disk,
      breakdown: metrics.storageBreakdown,
    },
    network: metrics.network,
    youtubeAnalyticsConnected: false,
  });
});

analyticsRouter.get('/storage', async (_req, res) => {
  const db = getDb();
  const metrics = await collectSystemMetrics();
  const byFormat = db
    .prepare(
      "SELECT COALESCE(NULLIF(format, ''), 'unknown') as format, COUNT(*) as count, COALESCE(SUM(size_bytes), 0) as total_bytes FROM videos GROUP BY format ORDER BY total_bytes DESC"
    )
    .all() as Array<{ format: string; count: number; total_bytes: number }>;

  const largestVideos = db
    .prepare('SELECT id, title, format, size_bytes, duration_seconds, created_at FROM videos ORDER BY size_bytes DESC LIMIT 10')
    .all() as Array<{ id: string; title: string; format: string | null; size_bytes: number; duration_seconds: number; created_at: string }>;

  const staleUploads = db
    .prepare("SELECT id, original_filename, received_bytes, total_size_bytes, updated_at FROM upload_sessions WHERE status = 'uploading' ORDER BY updated_at DESC")
    .all() as Array<{ id: string; original_filename: string; received_bytes: number; total_size_bytes: number; updated_at: string }>;

  res.json({
    disk: metrics.disk,
    breakdown: metrics.storageBreakdown,
    byFormat: byFormat.map((f) => ({ format: f.format, count: f.count, totalBytes: f.total_bytes })),
    largestVideos: largestVideos.map((v) => ({
      id: v.id,
      title: v.title,
      format: v.format,
      sizeBytes: v.size_bytes,
      durationSeconds: v.duration_seconds,
      createdAt: v.created_at,
    })),
    staleUploads: staleUploads.map((u) => ({
      id: u.id,
      filename: u.original_filename,
      receivedBytes: u.received_bytes,
      totalSizeBytes: u.total_size_bytes,
      updatedAt: u.updated_at,
    })),
    minReserveBytes: config.minFreeDiskReserveBytes,
    warningPercent: Number(getSetting('storage_warning_percent', '85')),
    paths: {
      dataDir: config.dataDir,
      videosDir: config.videosDir,
      backupsDir: config.backupsDir,
    },
  });
});

analyticsRouter.post('/storage/cleanup-temp', (_req, res) => {
  const db = getDb();
  let removed = 0;
  let freedBytes = 0;
  const activeSessions = db
    .prepare("SELECT temp_filename FROM upload_sessions WHERE status = 'uploading'")
    .all() as Array<{ temp_filename: string }>;
  const activeNames = new Set(activeSessions.map((s) => path.basename(s.temp_filename)));

  if (fs.existsSync(config.uploadsDir)) {
    for (const file of fs.readdirSync(config.uploadsDir)) {
      if (activeNames.has(file)) continue;
      const fullPath = path.resolve(config.uploadsDir, file);
      if (isPathInside(config.uploadsDir, fullPath)) {
        try {
          freedBytes += fs.statSync(fullPath).size;
          fs.unlinkSync(fullPath);
          removed++;
        } catch {
          // ignore
        }
      }
    }
  }
  res.json({ ok: true, removedFiles: removed, freedBytes });
});

analyticsRouter.post('/notifications/read-all', (_req, res) => {
  getDb().prepare('UPDATE notifications SET is_read = 1').run();
  res.json({ ok: true });
});
