import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { encryptSecret, extractKeyLast4, generateId } from '../crypto.ts';
import { validateRtmpUrl } from '../ffmpeg.ts';
import {
  restartStream,
  serializeStream,
  startStream,
  stopStream,
  streamEvents,
  type StreamRow,
} from '../streamEngine.ts';
import { requireAuth } from '../auth.ts';

export const streamsRouter = Router();
streamsRouter.use(requireAuth);

const streamConfigSchema = z.object({
  name: z.string().trim().min(1).max(120),
  rtmpUrl: z.string().trim().min(1).max(400),
  streamKey: z.string().trim().max(240).optional(),
  playlistId: z.string().nullable().optional(),
  resolution: z.enum(['source', '854x480', '1280x720', '1920x1080', '2560x1440', '3840x2160']).default('1920x1080'),
  fps: z.number().int().refine((n) => [24, 25, 30, 50, 60].includes(n), 'Invalid FPS').default(30),
  videoBitrateKbps: z.number().int().min(300).max(25000).default(4500),
  audioBitrateKbps: z.number().int().min(64).max(320).default(128),
  videoCodec: z.enum(['libx264', 'copy']).default('libx264'),
  audioCodec: z.enum(['aac', 'copy']).default('aac'),
  preset: z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']).default('veryfast'),
  loopMode: z.enum(['single', 'playlist', 'none']).default('playlist'),
  autoResumeOnBoot: z.boolean().default(false),
  maxRetries: z.number().int().min(0).max(20).default(5),
  retryBaseDelaySec: z.number().int().min(2).max(120).default(5),
});

streamsRouter.get('/', (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM streams ORDER BY created_at DESC').all() as unknown as StreamRow[];
  res.json(rows.map(serializeStream));
});

streamsRouter.get('/:id', (req, res) => {
  const row = getDb().prepare('SELECT * FROM streams WHERE id = ?').get(req.params.id) as StreamRow | undefined;
  if (!row) {
    res.status(404).json({ error: 'Stream configuration not found.' });
    return;
  }
  res.json(serializeStream(row));
});

streamsRouter.post('/', (req, res) => {
  const parsed = streamConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid stream configuration.' });
    return;
  }

  let validatedUrl = '';
  try {
    validatedUrl = validateRtmpUrl(parsed.data.rtmpUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid RTMP URL.' });
    return;
  }

  const rawKey = (parsed.data.streamKey || '').trim();
  const encryptedKey = rawKey ? encryptSecret(rawKey) : '';
  const last4 = rawKey ? extractKeyLast4(rawKey) : null;
  const id = generateId();
  const now = new Date().toISOString();

  getDb()
    .prepare(
      `INSERT INTO streams (id, name, rtmp_url, stream_key_encrypted, stream_key_last4, playlist_id, resolution, fps, video_bitrate_kbps, audio_bitrate_kbps, video_codec, audio_codec, preset, loop_mode, auto_resume_on_boot, max_retries, retry_base_delay_sec, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      parsed.data.name,
      validatedUrl,
      encryptedKey,
      last4,
      parsed.data.playlistId || null,
      parsed.data.resolution,
      parsed.data.fps,
      parsed.data.videoBitrateKbps,
      parsed.data.audioBitrateKbps,
      parsed.data.videoCodec,
      parsed.data.audioCodec,
      parsed.data.preset,
      parsed.data.loopMode,
      parsed.data.autoResumeOnBoot ? 1 : 0,
      parsed.data.maxRetries,
      parsed.data.retryBaseDelaySec,
      now,
      now
    );

  const created = getDb().prepare('SELECT * FROM streams WHERE id = ?').get(id) as unknown as StreamRow;
  res.status(201).json(serializeStream(created));
});

streamsRouter.patch('/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM streams WHERE id = ?').get(req.params.id) as StreamRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Stream configuration not found.' });
    return;
  }

  const parsed = streamConfigSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid stream update.' });
    return;
  }

  let validatedUrl = existing.rtmp_url;
  if (parsed.data.rtmpUrl !== undefined) {
    try {
      validatedUrl = validateRtmpUrl(parsed.data.rtmpUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid RTMP URL.' });
      return;
    }
  }

  // Only replace stream key when a non-empty value is explicitly submitted
  let encryptedKey = existing.stream_key_encrypted;
  let last4 = existing.stream_key_last4;
  if (typeof parsed.data.streamKey === 'string' && parsed.data.streamKey.trim().length > 0) {
    const rawKey = parsed.data.streamKey.trim();
    encryptedKey = encryptSecret(rawKey);
    last4 = extractKeyLast4(rawKey);
  }

  db.prepare(
    `UPDATE streams
     SET name = ?, rtmp_url = ?, stream_key_encrypted = ?, stream_key_last4 = ?, playlist_id = ?,
         resolution = ?, fps = ?, video_bitrate_kbps = ?, audio_bitrate_kbps = ?,
         video_codec = ?, audio_codec = ?, preset = ?, loop_mode = ?,
         auto_resume_on_boot = ?, max_retries = ?, retry_base_delay_sec = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    parsed.data.name ?? existing.name,
    validatedUrl,
    encryptedKey,
    last4,
    parsed.data.playlistId === undefined ? existing.playlist_id : parsed.data.playlistId,
    parsed.data.resolution ?? existing.resolution,
    parsed.data.fps ?? existing.fps,
    parsed.data.videoBitrateKbps ?? existing.video_bitrate_kbps,
    parsed.data.audioBitrateKbps ?? existing.audio_bitrate_kbps,
    parsed.data.videoCodec ?? existing.video_codec,
    parsed.data.audioCodec ?? existing.audio_codec,
    parsed.data.preset ?? existing.preset,
    parsed.data.loopMode ?? existing.loop_mode,
    parsed.data.autoResumeOnBoot === undefined ? existing.auto_resume_on_boot : parsed.data.autoResumeOnBoot ? 1 : 0,
    parsed.data.maxRetries ?? existing.max_retries,
    parsed.data.retryBaseDelaySec ?? existing.retry_base_delay_sec,
    new Date().toISOString(),
    req.params.id
  );

  const updated = db.prepare('SELECT * FROM streams WHERE id = ?').get(req.params.id) as unknown as StreamRow;
  res.json(serializeStream(updated));
});

streamsRouter.delete('/:id', async (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM streams WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Stream configuration not found.' });
    return;
  }
  await stopStream(req.params.id, 'Stream configuration deleted');
  db.prepare('DELETE FROM streams WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

streamsRouter.post('/:id/start', async (req, res) => {
  try {
    const result = await startStream(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start stream.' });
  }
});

streamsRouter.post('/:id/stop', async (req, res) => {
  try {
    const result = await stopStream(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to stop stream.' });
  }
});

streamsRouter.post('/:id/restart', async (req, res) => {
  try {
    const result = await restartStream(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to restart stream.' });
  }
});

streamsRouter.get('/:id/logs', (req, res) => {
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));
  const rows = getDb()
    .prepare('SELECT id, stream_id, level, message, created_at FROM stream_logs WHERE stream_id = ? ORDER BY id DESC LIMIT ?')
    .all(req.params.id, limit) as Array<{ id: number; stream_id: string; level: string; message: string; created_at: string }>;
  res.json(
    rows
      .reverse()
      .map((r) => ({ id: r.id, streamId: r.stream_id, level: r.level, message: r.message, createdAt: r.created_at }))
  );
});

// Live SSE stream for real-time logs and status updates
streamsRouter.get('/:id/events', (req, res) => {
  const streamId = req.params.id;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (eventName: string, data: unknown) => {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const onLog = (payload: unknown) => sendEvent('log', payload);
  const onStatus = (payload: unknown) => sendEvent('status', payload);
  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 15000);

  streamEvents.on(`log:${streamId}`, onLog);
  streamEvents.on(`status:${streamId}`, onStatus);

  sendEvent('connected', { streamId, ts: new Date().toISOString() });

  req.on('close', () => {
    clearInterval(heartbeat);
    streamEvents.off(`log:${streamId}`, onLog);
    streamEvents.off(`status:${streamId}`, onStatus);
  });
});
