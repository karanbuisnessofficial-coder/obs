import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import { config, isPathInside, sanitizeFilename } from '../config.ts';
import { getDb, addNotification } from '../db.ts';
import { generateId } from '../crypto.ts';
import { generateThumbnail, probeVideoFile } from '../ffmpeg.ts';
import { getDiskStats } from '../system.ts';
import { requireAuth } from '../auth.ts';

export const videosRouter = Router();
export const uploadsRouter = Router();

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.ts', '.m4v']);

interface VideoRow {
  id: string;
  title: string;
  original_filename: string;
  stored_filename: string;
  thumbnail_filename: string | null;
  mime_type: string;
  format: string | null;
  size_bytes: number;
  duration_seconds: number;
  width: number | null;
  height: number | null;
  video_codec: string | null;
  audio_codec: string | null;
  fps: number | null;
  bitrate_bps: number | null;
  status: string;
  probe_error: string | null;
  created_at: string;
  updated_at: string;
}

interface UploadSessionRow {
  id: string;
  original_filename: string;
  title: string;
  mime_type: string;
  total_size_bytes: number;
  chunk_size_bytes: number;
  received_bytes: number;
  total_chunks: number;
  uploaded_chunks_json: string;
  temp_filename: string;
  status: string;
  created_at: string;
  updated_at: string;
}

function serializeVideo(row: VideoRow) {
  return {
    id: row.id,
    title: row.title,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    format: row.format,
    sizeBytes: row.size_bytes,
    durationSeconds: row.duration_seconds,
    width: row.width,
    height: row.height,
    resolution: row.width && row.height ? `${row.width}x${row.height}` : null,
    videoCodec: row.video_codec,
    audioCodec: row.audio_codec,
    fps: row.fps,
    bitrateBps: row.bitrate_bps,
    status: row.status,
    probeError: row.probe_error,
    thumbnailUrl: row.thumbnail_filename ? `/api/videos/${row.id}/thumbnail` : null,
    previewUrl: `/api/videos/${row.id}/preview`,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------- Chunked & Resumable Uploads ----------
uploadsRouter.use(requireAuth);

const initUploadSchema = z.object({
  filename: z.string().min(1).max(240),
  title: z.string().min(1).max(160).optional(),
  mimeType: z.string().max(120).optional(),
  totalSizeBytes: z.number().int().positive(),
  chunkSizeBytes: z.number().int().positive().max(25 * 1024 * 1024).optional(),
});

uploadsRouter.get('/', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM upload_sessions WHERE status = 'uploading' ORDER BY updated_at DESC")
    .all() as unknown as UploadSessionRow[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      filename: r.original_filename,
      title: r.title,
      totalSizeBytes: r.total_size_bytes,
      chunkSizeBytes: r.chunk_size_bytes,
      receivedBytes: r.received_bytes,
      totalChunks: r.total_chunks,
      uploadedChunks: JSON.parse(r.uploaded_chunks_json || '[]'),
      status: r.status,
      updatedAt: r.updated_at,
    }))
  );
});

uploadsRouter.post('/init', async (req, res) => {
  const parsed = initUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload request.' });
    return;
  }

  const safeOriginal = sanitizeFilename(parsed.data.filename);
  const ext = path.extname(safeOriginal).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({
      error: `Unsupported video format (${ext || 'unknown'}). Allowed: ${Array.from(ALLOWED_EXTENSIONS).join(', ')}.`,
    });
    return;
  }

  if (parsed.data.totalSizeBytes > config.maxUploadBytes) {
    res.status(413).json({
      error: `File exceeds maximum allowed size (${Math.round(config.maxUploadBytes / 1024 / 1024 / 1024)} GB).`,
    });
    return;
  }

  const disk = await getDiskStats(config.videosDir);
  if (disk.availableBytes > 0 && parsed.data.totalSizeBytes + config.minFreeDiskReserveBytes > disk.availableBytes) {
    res.status(507).json({
      error: 'Insufficient available disk space on the server for this upload (512 MB safety reserve required).',
    });
    return;
  }

  const id = generateId();
  const chunkSizeBytes = parsed.data.chunkSizeBytes || config.chunkSizeBytes;
  const totalChunks = Math.ceil(parsed.data.totalSizeBytes / chunkSizeBytes);
  const tempFilename = `${id}.part`;
  const tempPath = path.join(config.uploadsDir, tempFilename);
  fs.writeFileSync(tempPath, Buffer.alloc(0));

  const title = (parsed.data.title || path.basename(safeOriginal, ext)).trim().slice(0, 160) || 'Untitled Video';
  const now = new Date().toISOString();

  getDb()
    .prepare(
      `INSERT INTO upload_sessions (id, original_filename, title, mime_type, total_size_bytes, chunk_size_bytes, received_bytes, total_chunks, uploaded_chunks_json, temp_filename, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, '[]', ?, 'uploading', ?, ?)`
    )
    .run(
      id,
      safeOriginal,
      title,
      parsed.data.mimeType || 'video/mp4',
      parsed.data.totalSizeBytes,
      chunkSizeBytes,
      totalChunks,
      tempFilename,
      now,
      now
    );

  res.status(201).json({
    uploadId: id,
    chunkSizeBytes,
    totalChunks,
    title,
    uploadedChunks: [],
  });
});

uploadsRouter.put(
  '/:uploadId/chunk',
  express.raw({ type: 'application/octet-stream', limit: '30mb' }),
  (req, res) => {
    const uploadId = req.params.uploadId;
    const chunkIndex = Number(req.query.index);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }

    const db = getDb();
    const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(uploadId) as UploadSessionRow | undefined;
    if (!session || session.status !== 'uploading') {
      res.status(404).json({ error: 'Upload session not found or already closed.' });
      return;
    }

    if (chunkIndex >= session.total_chunks) {
      res.status(400).json({ error: 'Chunk index out of range.' });
      return;
    }

    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload.' });
      return;
    }
    if (buf.length > session.chunk_size_bytes + 1024) {
      res.status(413).json({ error: 'Chunk exceeds negotiated chunk size.' });
      return;
    }

    const tempPath = path.resolve(config.uploadsDir, path.basename(session.temp_filename));
    if (!isPathInside(config.uploadsDir, tempPath)) {
      res.status(400).json({ error: 'Invalid temp path.' });
      return;
    }

    const offset = chunkIndex * session.chunk_size_bytes;
    const fd = fs.openSync(tempPath, fs.existsSync(tempPath) ? 'r+' : 'w+');
    try {
      fs.writeSync(fd, buf, 0, buf.length, offset);
    } finally {
      fs.closeSync(fd);
    }

    const uploadedSet = new Set<number>(JSON.parse(session.uploaded_chunks_json || '[]'));
    uploadedSet.add(chunkIndex);
    const uploadedArr = Array.from(uploadedSet).sort((a, b) => a - b);
    const stat = fs.statSync(tempPath);

    db.prepare(
      'UPDATE upload_sessions SET received_bytes = ?, uploaded_chunks_json = ?, updated_at = ? WHERE id = ?'
    ).run(stat.size, JSON.stringify(uploadedArr), new Date().toISOString(), uploadId);

    res.json({
      uploadId,
      chunkIndex,
      receivedBytes: stat.size,
      uploadedChunks: uploadedArr,
      totalChunks: session.total_chunks,
    });
  }
);

uploadsRouter.post('/:uploadId/complete', async (req, res) => {
  const uploadId = req.params.uploadId;
  const db = getDb();
  const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(uploadId) as UploadSessionRow | undefined;
  if (!session || session.status !== 'uploading') {
    res.status(404).json({ error: 'Upload session not found.' });
    return;
  }

  const uploadedArr = JSON.parse(session.uploaded_chunks_json || '[]') as number[];
  if (uploadedArr.length < session.total_chunks) {
    res.status(400).json({ error: `Upload incomplete (${uploadedArr.length}/${session.total_chunks} chunks received).` });
    return;
  }

  const tempPath = path.resolve(config.uploadsDir, path.basename(session.temp_filename));
  if (!isPathInside(config.uploadsDir, tempPath) || !fs.existsSync(tempPath)) {
    res.status(404).json({ error: 'Temporary upload file missing.' });
    return;
  }

  const videoId = generateId();
  const ext = path.extname(session.original_filename).toLowerCase() || '.mp4';
  const storedFilename = `${videoId}${ext}`;
  const finalPath = path.resolve(config.videosDir, storedFilename);
  if (!isPathInside(config.videosDir, finalPath)) {
    res.status(400).json({ error: 'Invalid target storage path.' });
    return;
  }

  fs.renameSync(tempPath, finalPath);
  const finalSize = fs.statSync(finalPath).size;
  const now = new Date().toISOString();

  // Extract metadata using FFprobe & generate thumbnail
  let probeError: string | null = null;
  let status = 'ready';
  let durationSeconds = 0;
  let width: number | null = null;
  let height: number | null = null;
  let format: string | null = ext.slice(1);
  let videoCodec: string | null = null;
  let audioCodec: string | null = null;
  let fps: number | null = null;
  let bitrateBps: number | null = null;
  let thumbnailFilename: string | null = null;

  try {
    const probe = await probeVideoFile(finalPath);
    if (!probe.hasVideo && !probe.hasAudio) {
      status = 'invalid';
      probeError = 'File contains no readable video or audio streams.';
    } else {
      durationSeconds = probe.durationSeconds;
      width = probe.width;
      height = probe.height;
      format = probe.format || format;
      videoCodec = probe.videoCodec;
      audioCodec = probe.audioCodec;
      fps = probe.fps;
      bitrateBps = probe.bitrateBps;
      if (probe.hasVideo) {
        thumbnailFilename = await generateThumbnail(finalPath, videoId, durationSeconds);
      }
    }
  } catch (err) {
    status = 'invalid';
    probeError = err instanceof Error ? err.message : 'FFprobe failed to inspect uploaded file.';
  }

  db.prepare(
    `INSERT INTO videos (id, title, original_filename, stored_filename, thumbnail_filename, mime_type, format, size_bytes, duration_seconds, width, height, video_codec, audio_codec, fps, bitrate_bps, status, probe_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    videoId,
    session.title,
    session.original_filename,
    storedFilename,
    thumbnailFilename,
    session.mime_type,
    format,
    finalSize,
    durationSeconds,
    width,
    height,
    videoCodec,
    audioCodec,
    fps,
    bitrateBps,
    status,
    probeError,
    now,
    now
  );

  db.prepare("UPDATE upload_sessions SET status = 'completed', updated_at = ? WHERE id = ?").run(now, uploadId);

  if (status === 'ready') {
    addNotification('success', 'Video uploaded', `"${session.title}" is ready in cloud storage.`);
  } else {
    addNotification('warning', 'Video uploaded with warning', `"${session.title}": ${probeError}`);
  }

  const created = db.prepare('SELECT * FROM videos WHERE id = ?').get(videoId) as unknown as VideoRow;
  res.status(201).json(serializeVideo(created));
});

uploadsRouter.delete('/:uploadId', (req, res) => {
  const uploadId = req.params.uploadId;
  const db = getDb();
  const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(uploadId) as UploadSessionRow | undefined;
  if (!session) {
    res.status(404).json({ error: 'Upload session not found.' });
    return;
  }

  const tempPath = path.resolve(config.uploadsDir, path.basename(session.temp_filename));
  if (isPathInside(config.uploadsDir, tempPath) && fs.existsSync(tempPath)) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // ignore
    }
  }
  db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(uploadId);
  res.json({ ok: true });
});

// ---------- Video Library CRUD ----------
videosRouter.use(requireAuth);

videosRouter.get('/', (req, res) => {
  const db = getDb();
  const search = String(req.query.search || '').trim().toLowerCase();
  const formatFilter = String(req.query.format || '').trim().toLowerCase();
  const statusFilter = String(req.query.status || '').trim().toLowerCase();
  const sortBy = String(req.query.sortBy || 'created_at');
  const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const allowedSorts: Record<string, string> = {
    created_at: 'created_at',
    title: 'title',
    size_bytes: 'size_bytes',
    duration_seconds: 'duration_seconds',
  };
  const orderCol = allowedSorts[sortBy] || 'created_at';

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (search) {
    clauses.push('(LOWER(title) LIKE ? OR LOWER(original_filename) LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  if (formatFilter && formatFilter !== 'all') {
    clauses.push('LOWER(format) LIKE ?');
    params.push(`%${formatFilter}%`);
  }
  if (statusFilter && statusFilter !== 'all') {
    clauses.push('LOWER(status) = ?');
    params.push(statusFilter);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM videos ${where} ORDER BY ${orderCol} ${sortDir}`)
    .all(...params) as unknown as VideoRow[];

  res.json(rows.map(serializeVideo));
});

videosRouter.get('/:id', (req, res) => {
  const row = getDb().prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id) as VideoRow | undefined;
  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  res.json(serializeVideo(row));
});

const renameSchema = z.object({
  title: z.string().trim().min(1).max(160),
});

videosRouter.patch('/:id', (req, res) => {
  const parsed = renameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid title.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id) as VideoRow | undefined;
  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  db.prepare('UPDATE videos SET title = ?, updated_at = ? WHERE id = ?').run(
    parsed.data.title,
    new Date().toISOString(),
    req.params.id
  );
  const updated = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id) as unknown as VideoRow;
  res.json(serializeVideo(updated));
});

function deleteVideoFiles(row: VideoRow): void {
  const videoPath = path.resolve(config.videosDir, path.basename(row.stored_filename));
  if (isPathInside(config.videosDir, videoPath) && fs.existsSync(videoPath)) {
    try {
      fs.unlinkSync(videoPath);
    } catch {
      // ignore
    }
  }
  if (row.thumbnail_filename) {
    const thumbPath = path.resolve(config.thumbnailsDir, path.basename(row.thumbnail_filename));
    if (isPathInside(config.thumbnailsDir, thumbPath) && fs.existsSync(thumbPath)) {
      try {
        fs.unlinkSync(thumbPath);
      } catch {
        // ignore
      }
    }
  }
}

videosRouter.delete('/:id', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id) as VideoRow | undefined;
  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  deleteVideoFiles(row);
  db.prepare('DELETE FROM videos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

videosRouter.post('/bulk-delete', (req, res) => {
  const parsed = z.object({ ids: z.array(z.string().min(1)).min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide an array of video IDs.' });
    return;
  }
  const db = getDb();
  let deleted = 0;
  for (const id of parsed.data.ids) {
    const row = db.prepare('SELECT * FROM videos WHERE id = ?').get(id) as VideoRow | undefined;
    if (row) {
      deleteVideoFiles(row);
      db.prepare('DELETE FROM videos WHERE id = ?').run(id);
      deleted++;
    }
  }
  res.json({ ok: true, deleted });
});

videosRouter.get('/:id/thumbnail', (req, res) => {
  const row = getDb().prepare('SELECT thumbnail_filename FROM videos WHERE id = ?').get(req.params.id) as
    | { thumbnail_filename: string | null }
    | undefined;
  if (!row?.thumbnail_filename) {
    res.status(404).end();
    return;
  }
  const thumbPath = path.resolve(config.thumbnailsDir, path.basename(row.thumbnail_filename));
  if (!isPathInside(config.thumbnailsDir, thumbPath) || !fs.existsSync(thumbPath)) {
    res.status(404).end();
    return;
  }
  res.sendFile(thumbPath);
});

videosRouter.get('/:id/preview', (req, res) => {
  const row = getDb().prepare('SELECT stored_filename, mime_type FROM videos WHERE id = ?').get(req.params.id) as
    | { stored_filename: string; mime_type: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  const videoPath = path.resolve(config.videosDir, path.basename(row.stored_filename));
  if (!isPathInside(config.videosDir, videoPath) || !fs.existsSync(videoPath)) {
    res.status(404).json({ error: 'Video file missing on disk.' });
    return;
  }

  const stat = fs.statSync(videoPath);
  const fileSize = stat.size;
  const range = req.headers.range;
  const contentType = row.mime_type || 'video/mp4';

  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (start >= fileSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206).set({
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Type': contentType,
    });
    fs.createReadStream(videoPath, { start, end }).pipe(res);
  } else {
    res.status(200).set({
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fileSize),
      'Content-Type': contentType,
    });
    fs.createReadStream(videoPath).pipe(res);
  }
});
