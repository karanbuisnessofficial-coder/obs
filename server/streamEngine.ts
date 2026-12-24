import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { config, isPathInside } from './config.ts';
import { getDb, addNotification, getSetting } from './db.ts';
import { decryptSecret, maskStreamKey } from './crypto.ts';
import {
  buildFfmpegRtmpArgs,
  checkBinary,
  getFfmpegBin,
  validateRtmpUrl,
  writeConcatPlaylistFile,
} from './ffmpeg.ts';

export interface StreamRow {
  id: string;
  name: string;
  rtmp_url: string;
  stream_key_encrypted: string;
  stream_key_last4: string | null;
  playlist_id: string | null;
  resolution: string;
  fps: number;
  video_bitrate_kbps: number;
  audio_bitrate_kbps: number;
  video_codec: string;
  audio_codec: string;
  preset: string;
  loop_mode: string;
  auto_resume_on_boot: number;
  max_retries: number;
  retry_base_delay_sec: number;
  desired_state: string;
  runtime_state: string;
  rtmp_connected: number;
  youtube_ingest_status: string;
  pid: number | null;
  current_video_id: string | null;
  current_video_title: string | null;
  started_at: string | null;
  stopped_at: string | null;
  last_heartbeat_at: string | null;
  last_error: string | null;
  restart_count: number;
  current_session_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ActiveJob {
  streamId: string;
  child: ChildProcess;
  secretKey: string;
  sessionId: string;
  playlistVideos: Array<{ id: string; title: string; fullPath: string }>;
  currentIndex: number;
  intentionalStop: boolean;
  lastStderrLine: string;
  stderrBuffer: string;
  rtmpHandshakeSeen: boolean;
  lastStatsAt: number;
  fps: string | null;
  bitrate: string | null;
  outTime: string | null;
}

export const streamEvents = new EventEmitter();
streamEvents.setMaxListeners(50);

const activeJobs = new Map<string, ActiveJob>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function redactSecrets(text: string, secretKey: string): string {
  let clean = text;
  if (secretKey && secretKey.length >= 4) {
    clean = clean.split(secretKey).join('***REDACTED***');
    const encoded = encodeURIComponent(secretKey);
    if (encoded !== secretKey) {
      clean = clean.split(encoded).join('***REDACTED***');
    }
  }
  // Redact any rtmp://.../streamkey trailing path segment if accidentally printed
  clean = clean.replace(/(rtmps?:\/\/[^\s/]+\/[^\s/]+\/)([^\s'"]+)/gi, '$1***REDACTED***');
  return clean;
}

export function appendStreamLog(streamId: string, level: 'info' | 'warning' | 'error' | 'stats', message: string, secretKey = ''): void {
  const safeMessage = redactSecrets(message.trim(), secretKey).slice(0, 1200);
  if (!safeMessage) return;
  const now = new Date().toISOString();
  try {
    const db = getDb();
    db.prepare('INSERT INTO stream_logs (stream_id, level, message, created_at) VALUES (?, ?, ?, ?)').run(
      streamId,
      level,
      safeMessage,
      now
    );
    // Keep latest 500 log rows per stream
    db.prepare(
      'DELETE FROM stream_logs WHERE stream_id = ? AND id NOT IN (SELECT id FROM stream_logs WHERE stream_id = ? ORDER BY id DESC LIMIT 500)'
    ).run(streamId, streamId);
  } catch {
    // ignore log persistence failure
  }
  streamEvents.emit(`log:${streamId}`, { streamId, level, message: safeMessage, createdAt: now });
}

export function serializeStream(row: StreamRow) {
  const db = getDb();
  const job = activeJobs.get(row.id);
  const playlist = row.playlist_id
    ? (db.prepare('SELECT id, name, loop_enabled FROM playlists WHERE id = ?').get(row.playlist_id) as
        | { id: string; name: string; loop_enabled: number }
        | undefined)
    : undefined;

  const hasStreamKey = Boolean(row.stream_key_encrypted && row.stream_key_encrypted.length > 0);
  const isProcessAlive = Boolean(job && job.child.exitCode === null && !job.child.killed);
  const uptimeSeconds =
    row.started_at && isProcessAlive
      ? Math.max(0, Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000))
      : 0;

  return {
    id: row.id,
    name: row.name,
    rtmpUrl: row.rtmp_url,
    hasStreamKey,
    streamKeyMasked: maskStreamKey(row.stream_key_last4, hasStreamKey),
    playlistId: row.playlist_id,
    playlistName: playlist?.name || null,
    playlistLoopEnabled: playlist ? Boolean(playlist.loop_enabled) : true,
    resolution: row.resolution,
    fps: row.fps,
    videoBitrateKbps: row.video_bitrate_kbps,
    audioBitrateKbps: row.audio_bitrate_kbps,
    videoCodec: row.video_codec,
    audioCodec: row.audio_codec,
    preset: row.preset,
    loopMode: row.loop_mode,
    autoResumeOnBoot: Boolean(row.auto_resume_on_boot),
    maxRetries: row.max_retries,
    retryBaseDelaySec: row.retry_base_delay_sec,
    desiredState: row.desired_state,
    runtimeState: isProcessAlive ? row.runtime_state : row.runtime_state === 'retrying' ? 'retrying' : 'stopped',
    ffmpegRunning: isProcessAlive,
    rtmpConnected: isProcessAlive && Boolean(row.rtmp_connected),
    youtubeIngestStatus: row.youtube_ingest_status || 'unverified',
    pid: isProcessAlive ? job?.child.pid || row.pid : null,
    currentVideoId: row.current_video_id,
    currentVideoTitle: row.current_video_title,
    startedAt: row.started_at,
    stoppedAt: row.stopped_at,
    uptimeSeconds,
    lastHeartbeatAt: row.last_heartbeat_at,
    lastError: row.last_error,
    restartCount: row.restart_count,
    liveStats: isProcessAlive && job
      ? { fps: job.fps, bitrate: job.bitrate, outTime: job.outTime }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getActiveStreamCount(): number {
  let count = 0;
  for (const job of activeJobs.values()) {
    if (job.child.exitCode === null) count++;
  }
  return count;
}

function resolvePlaylistVideos(playlistId: string | null): Array<{ id: string; title: string; fullPath: string }> {
  if (!playlistId) return [];
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT v.id, v.title, v.stored_filename, v.status
       FROM playlist_items pi
       INNER JOIN videos v ON v.id = pi.video_id
       WHERE pi.playlist_id = ?
       ORDER BY pi.position ASC`
    )
    .all(playlistId) as Array<{ id: string; title: string; stored_filename: string; status: string }>;

  const valid: Array<{ id: string; title: string; fullPath: string }> = [];
  for (const r of rows) {
    const fullPath = path.resolve(config.videosDir, path.basename(r.stored_filename));
    if (isPathInside(config.videosDir, fullPath) && fs.existsSync(fullPath) && r.status === 'ready') {
      valid.push({ id: r.id, title: r.title, fullPath });
    }
  }
  return valid;
}

function isPidAlive(pid: number | null): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function clearRetryTimer(streamId: string): void {
  const timer = retryTimers.get(streamId);
  if (timer) {
    clearTimeout(timer);
    retryTimers.delete(streamId);
  }
}

export async function startStream(streamId: string, options?: { isRetry?: boolean; playlistOverrideId?: string }): Promise<ReturnType<typeof serializeStream>> {
  const db = getDb();
  const row = db.prepare('SELECT * FROM streams WHERE id = ?').get(streamId) as StreamRow | undefined;
  if (!row) throw new Error('Stream configuration not found.');

  if (options?.playlistOverrideId) {
    db.prepare('UPDATE streams SET playlist_id = ?, updated_at = ? WHERE id = ?').run(
      options.playlistOverrideId,
      new Date().toISOString(),
      streamId
    );
    row.playlist_id = options.playlistOverrideId;
  }

  // Prevent duplicate processes
  if (activeJobs.has(streamId)) {
    const existing = activeJobs.get(streamId)!;
    if (existing.child.exitCode === null) {
      throw new Error('Stream is already running.');
    }
    activeJobs.delete(streamId);
  }
  clearRetryTimer(streamId);

  // Check concurrent stream limit from server settings
  const maxConcurrent = Math.max(1, Number(getSetting('max_concurrent_streams', String(config.maxConcurrentStreams))));
  if (!options?.isRetry && getActiveStreamCount() >= maxConcurrent) {
    throw new Error(
      `Concurrent stream limit reached (${maxConcurrent}). Adjust limit in Settings only if your server CPU and bandwidth can handle additional encodes.`
    );
  }

  // Validate FFmpeg availability
  const ffmpegStatus = await checkBinary('ffmpeg');
  if (!ffmpegStatus.available) {
    const errMsg = 'FFmpeg is not installed or not accessible on this server.';
    db.prepare('UPDATE streams SET runtime_state = ?, last_error = ?, updated_at = ? WHERE id = ?').run(
      'error',
      errMsg,
      new Date().toISOString(),
      streamId
    );
    throw new Error(errMsg);
  }

  // Validate RTMP URL & decrypted stream key
  const rtmpBase = validateRtmpUrl(row.rtmp_url);
  if (!row.stream_key_encrypted) {
    throw new Error('Stream key is not configured for this livestream.');
  }

  let secretKey = '';
  try {
    secretKey = decryptSecret(row.stream_key_encrypted);
  } catch {
    throw new Error('Unable to decrypt stream key. Verify STREAM_KEY_ENCRYPTION_KEY matches the key used when saving.');
  }
  if (!secretKey.trim() || /[\s\r\n\0]/.test(secretKey.trim())) {
    throw new Error('Decrypted stream key is invalid or empty.');
  }

  // Resolve playlist media files and verify existence
  const videos = resolvePlaylistVideos(row.playlist_id);
  if (videos.length === 0) {
    const errMsg = row.playlist_id
      ? 'Selected playlist has no available ready video files on disk.'
      : 'No playlist is assigned to this stream.';
    db.prepare('UPDATE streams SET runtime_state = ?, last_error = ?, updated_at = ? WHERE id = ?').run(
      'error',
      errMsg,
      new Date().toISOString(),
      streamId
    );
    appendStreamLog(streamId, 'error', errMsg);
    throw new Error(errMsg);
  }

  const now = new Date().toISOString();
  const fullRtmpDestination = `${rtmpBase}/${secretKey.trim()}`;
  const isSingleLoop = videos.length === 1;
  const playlistRow = row.playlist_id
    ? (db.prepare('SELECT name, loop_enabled FROM playlists WHERE id = ?').get(row.playlist_id) as
        | { name: string; loop_enabled: number }
        | undefined)
    : undefined;
  const shouldLoop = row.loop_mode !== 'none' && (playlistRow ? Boolean(playlistRow.loop_enabled) : true);

  let inputPath = videos[0].fullPath;
  let isConcatList = false;

  if (!isSingleLoop) {
    // Build a concat playlist file. For continuous looping we repeat the file entries safely or re-launch on clean EOF.
    inputPath = writeConcatPlaylistFile(
      streamId,
      videos.map((v) => v.fullPath)
    );
    isConcatList = true;
  }

  const args = buildFfmpegRtmpArgs({
    inputPath,
    isConcatList,
    fullRtmpDestination,
    encoding: {
      resolution: row.resolution,
      fps: row.fps,
      videoBitrateKbps: row.video_bitrate_kbps,
      audioBitrateKbps: row.audio_bitrate_kbps,
      videoCodec: row.video_codec,
      audioCodec: row.audio_codec,
      preset: row.preset,
      loopMode: shouldLoop ? (isSingleLoop ? 'single' : 'playlist') : 'none',
    },
  });

  // Session record
  let sessionId = row.current_session_id;
  if (!options?.isRetry || !sessionId) {
    sessionId = `ss_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    db.prepare(
      `INSERT INTO stream_sessions (id, stream_id, stream_name, playlist_id, playlist_name, started_at, exit_status, restart_events, config_snapshot_json)
       VALUES (?, ?, ?, ?, ?, ?, 'running', 0, ?)`
    ).run(
      sessionId,
      streamId,
      row.name,
      row.playlist_id,
      playlistRow?.name || null,
      now,
      JSON.stringify({
        resolution: row.resolution,
        fps: row.fps,
        videoBitrateKbps: row.video_bitrate_kbps,
        audioBitrateKbps: row.audio_bitrate_kbps,
        videoCodec: row.video_codec,
        audioCodec: row.audio_codec,
      })
    );
  }

  let child: ChildProcess;
  try {
    child = spawn(getFfmpegBin(), args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to spawn FFmpeg process.';
    db.prepare('UPDATE streams SET runtime_state = ?, desired_state = ?, last_error = ?, updated_at = ? WHERE id = ?').run(
      'error',
      'stopped',
      msg,
      new Date().toISOString(),
      streamId
    );
    db.prepare('UPDATE stream_sessions SET stopped_at = ?, exit_status = ?, error_message = ? WHERE id = ?').run(
      new Date().toISOString(),
      'spawn_failed',
      msg,
      sessionId
    );
    throw new Error(msg);
  }

  const job: ActiveJob = {
    streamId,
    child,
    secretKey,
    sessionId,
    playlistVideos: videos,
    currentIndex: 0,
    intentionalStop: false,
    lastStderrLine: '',
    stderrBuffer: '',
    rtmpHandshakeSeen: false,
    lastStatsAt: 0,
    fps: null,
    bitrate: null,
    outTime: null,
  };
  activeJobs.set(streamId, job);

  const startedAtVal = options?.isRetry && row.started_at ? row.started_at : now;
  db.prepare(
    `UPDATE streams
     SET desired_state = 'running',
         runtime_state = 'connecting',
         rtmp_connected = 0,
         youtube_ingest_status = 'unverified',
         pid = ?,
         current_video_id = ?,
         current_video_title = ?,
         started_at = ?,
         last_heartbeat_at = ?,
         last_error = NULL,
         current_session_id = ?,
         restart_count = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    child.pid || null,
    videos[0].id,
    videos[0].title,
    startedAtVal,
    now,
    sessionId,
    options?.isRetry ? row.restart_count : 0,
    now,
    streamId
  );

  appendStreamLog(
    streamId,
    'info',
    `${options?.isRetry ? 'Restarting' : 'Starting'} FFmpeg (PID ${child.pid ?? 'unknown'}) -> ${rtmpBase}/***REDACTED*** · ${videos.length} video(s) · ${row.resolution} @ ${row.fps}fps ${row.video_bitrate_kbps}k`,
    secretKey
  );

  if (!options?.isRetry) {
    addNotification('info', `Stream started: ${row.name}`, `FFmpeg PID ${child.pid ?? 'unknown'} launched with ${videos.length} video(s).`);
  }

  streamEvents.emit(`status:${streamId}`, { streamId, runtimeState: 'connecting', pid: child.pid });

  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    job.stderrBuffer += text;
    const parts = job.stderrBuffer.split(/[\r\n]+/);
    job.stderrBuffer = parts.pop() || '';

    for (const rawLine of parts) {
      const line = rawLine.trim();
      if (!line) continue;

      // Detect FFmpeg progress lines indicating frames are actively being encoded & pushed to the FLV/RTMP muxer
      if (line.includes('frame=') && (line.includes('time=') || line.includes('bitrate='))) {
        const fpsMatch = line.match(/fps=\s*([\d.]+)/);
        const bitrateMatch = line.match(/bitrate=\s*([\d.]+\s*\w+\/s)/i);
        const timeMatch = line.match(/time=\s*([\d:.]+)/);
        if (fpsMatch) job.fps = fpsMatch[1];
        if (bitrateMatch) job.bitrate = bitrateMatch[1];
        if (timeMatch) job.outTime = timeMatch[1];

        const nowMs = Date.now();
        if (!job.rtmpHandshakeSeen) {
          job.rtmpHandshakeSeen = true;
          getDb()
            .prepare(
              `UPDATE streams
               SET runtime_state = 'streaming',
                   rtmp_connected = 1,
                   last_heartbeat_at = ?,
                   updated_at = ?
               WHERE id = ?`
            )
            .run(new Date().toISOString(), new Date().toISOString(), streamId);
          appendStreamLog(streamId, 'info', 'RTMP output stream active: FFmpeg is sending frames to endpoint.', secretKey);
          streamEvents.emit(`status:${streamId}`, { streamId, runtimeState: 'streaming', rtmpConnected: true });
        }

        // Throttle DB heartbeat + SSE stats logs to every 5s
        if (nowMs - job.lastStatsAt > 5000) {
          job.lastStatsAt = nowMs;
          getDb()
            .prepare('UPDATE streams SET last_heartbeat_at = ? WHERE id = ?')
            .run(new Date().toISOString(), streamId);
          appendStreamLog(streamId, 'stats', line, secretKey);
        }
        continue;
      }

      job.lastStderrLine = redactSecrets(line, secretKey);
      const isErr = /error|failed|connection refused|broken pipe|invalid|no such file|timeout|unauthorized/i.test(line);
      if (isErr && job.rtmpHandshakeSeen) {
        job.rtmpHandshakeSeen = false;
        getDb()
          .prepare('UPDATE streams SET rtmp_connected = 0, runtime_state = ? WHERE id = ?')
          .run('error', streamId);
      }
      appendStreamLog(streamId, isErr ? 'error' : 'warning', line, secretKey);
    }
  });

  child.on('error', (err) => {
    const safeMsg = redactSecrets(err.message, secretKey);
    appendStreamLog(streamId, 'error', `FFmpeg process error: ${safeMsg}`, secretKey);
  });

  child.on('close', (code, signal) => {
    handleProcessExit(streamId, job, code, signal);
  });

  const updated = db.prepare('SELECT * FROM streams WHERE id = ?').get(streamId) as unknown as StreamRow;
  return serializeStream(updated);
}

function handleProcessExit(streamId: string, job: ActiveJob, code: number | null, signal: NodeJS.Signals | null): void {
  const db = getDb();
  if (activeJobs.get(streamId) === job) {
    activeJobs.delete(streamId);
  }

  const row = db.prepare('SELECT * FROM streams WHERE id = ?').get(streamId) as StreamRow | undefined;
  const now = new Date().toISOString();

  // Clean up playlist concat file if it exists
  const concatFile = path.join(config.runDir, `playlist-${streamId.replace(/[^a-zA-Z0-9_-]/g, '')}.txt`);
  if (isPathInside(config.runDir, concatFile) && fs.existsSync(concatFile)) {
    try {
      fs.unlinkSync(concatFile);
    } catch {
      // ignore
    }
  }

  if (!row) return;

  // Intentional stop by user or scheduler
  if (job.intentionalStop || row.desired_state === 'stopped') {
    const duration = row.started_at
      ? Math.max(0, Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000))
      : 0;
    db.prepare(
      `UPDATE streams
       SET runtime_state = 'stopped',
           rtmp_connected = 0,
           pid = NULL,
           stopped_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(now, now, streamId);

    db.prepare(
      `UPDATE stream_sessions
       SET stopped_at = ?, duration_seconds = ?, exit_status = 'stopped'
       WHERE id = ? AND stopped_at IS NULL`
    ).run(now, duration, job.sessionId);

    appendStreamLog(streamId, 'info', `Stream stopped cleanly (signal: ${signal || 'none'}, exit: ${code ?? 'null'}).`, job.secretKey);
    streamEvents.emit(`status:${streamId}`, { streamId, runtimeState: 'stopped', rtmpConnected: false });
    return;
  }

  // Playlist EOF reached cleanly with looping enabled -> restart seamlessly without counting as an error retry
  const playlistRow = row.playlist_id
    ? (db.prepare('SELECT loop_enabled FROM playlists WHERE id = ?').get(row.playlist_id) as { loop_enabled: number } | undefined)
    : undefined;
  const shouldLoop = row.loop_mode !== 'none' && (playlistRow ? Boolean(playlistRow.loop_enabled) : true);

  if (code === 0 && shouldLoop) {
    appendStreamLog(streamId, 'info', 'Playlist reached final video. Looping back to first video...', job.secretKey);
    const loopTimer = setTimeout(() => {
      startStream(streamId, { isRetry: true }).catch((err) => {
        appendStreamLog(streamId, 'error', `Loop restart failed: ${err instanceof Error ? err.message : String(err)}`, job.secretKey);
      });
    }, 1000);
    retryTimers.set(streamId, loopTimer);
    return;
  }

  if (code === 0 && !shouldLoop) {
    const duration = row.started_at
      ? Math.max(0, Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000))
      : 0;
    db.prepare(
      `UPDATE streams
       SET desired_state = 'stopped', runtime_state = 'stopped', rtmp_connected = 0, pid = NULL, stopped_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(now, now, streamId);
    db.prepare(
      `UPDATE stream_sessions
       SET stopped_at = ?, duration_seconds = ?, exit_status = 'completed'
       WHERE id = ? AND stopped_at IS NULL`
    ).run(now, duration, job.sessionId);
    appendStreamLog(streamId, 'info', 'Playlist finished (looping disabled). Stream completed.', job.secretKey);
    return;
  }

  // Unexpected failure: apply exponential backoff retry policy
  const errorMsg = job.lastStderrLine || `FFmpeg exited unexpectedly (code ${code ?? 'null'}, signal ${signal || 'none'}).`;
  const nextRetry = (row.restart_count || 0) + 1;
  const maxRetries = Math.max(0, row.max_retries ?? 5);

  if (nextRetry <= maxRetries) {
    const baseDelay = Math.max(2, row.retry_base_delay_sec || 5);
    const delaySec = Math.min(300, baseDelay * Math.pow(2, nextRetry - 1));
    db.prepare(
      `UPDATE streams
       SET runtime_state = 'retrying',
           rtmp_connected = 0,
           pid = NULL,
           last_error = ?,
           restart_count = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(errorMsg, nextRetry, now, streamId);
    db.prepare('UPDATE stream_sessions SET restart_events = restart_events + 1, error_message = ? WHERE id = ?').run(
      errorMsg,
      job.sessionId
    );

    appendStreamLog(
      streamId,
      'warning',
      `Unexpected exit (${code ?? 'null'}). Retry ${nextRetry}/${maxRetries} scheduled in ${delaySec}s. Last error: ${errorMsg}`,
      job.secretKey
    );
    addNotification(
      'warning',
      `Stream recovering: ${row.name}`,
      `Retry ${nextRetry}/${maxRetries} in ${delaySec}s after exit code ${code ?? 'null'}.`
    );

    const timer = setTimeout(() => {
      retryTimers.delete(streamId);
      const latest = db.prepare('SELECT desired_state FROM streams WHERE id = ?').get(streamId) as
        | { desired_state: string }
        | undefined;
      if (latest?.desired_state === 'running') {
        startStream(streamId, { isRetry: true }).catch((err) => {
          appendStreamLog(streamId, 'error', `Retry attempt failed: ${err instanceof Error ? err.message : String(err)}`);
        });
      }
    }, delaySec * 1000);
    retryTimers.set(streamId, timer);
  } else {
    const duration = row.started_at
      ? Math.max(0, Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000))
      : 0;
    db.prepare(
      `UPDATE streams
       SET desired_state = 'stopped',
           runtime_state = 'failed',
           rtmp_connected = 0,
           pid = NULL,
           stopped_at = ?,
           last_error = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(now, errorMsg, now, streamId);
    db.prepare(
      `UPDATE stream_sessions
       SET stopped_at = ?, duration_seconds = ?, exit_status = 'failed', error_message = ?
       WHERE id = ? AND stopped_at IS NULL`
    ).run(now, duration, errorMsg, job.sessionId);

    appendStreamLog(streamId, 'error', `Max retry limit (${maxRetries}) reached. Stream stopped. Last error: ${errorMsg}`, job.secretKey);
    addNotification('error', `Stream failed: ${row.name}`, `Stopped after ${maxRetries} recovery attempts: ${errorMsg}`);
    streamEvents.emit(`status:${streamId}`, { streamId, runtimeState: 'failed', error: errorMsg });
  }
}

export async function stopStream(streamId: string, reason = 'Stopped by administrator'): Promise<ReturnType<typeof serializeStream>> {
  const db = getDb();
  const row = db.prepare('SELECT * FROM streams WHERE id = ?').get(streamId) as StreamRow | undefined;
  if (!row) throw new Error('Stream configuration not found.');

  clearRetryTimer(streamId);
  const now = new Date().toISOString();

  // Always persist desired_state = 'stopped' BEFORE killing so exit handler knows this was intentional
  db.prepare('UPDATE streams SET desired_state = ?, updated_at = ? WHERE id = ?').run('stopped', now, streamId);

  const job = activeJobs.get(streamId);
  if (job && job.child.exitCode === null) {
    job.intentionalStop = true;
    appendStreamLog(streamId, 'info', `${reason}. Sending SIGTERM to PID ${job.child.pid ?? 'unknown'}...`, job.secretKey);

    await new Promise<void>((resolve) => {
      const killTimeout = setTimeout(() => {
        try {
          if (job.child.exitCode === null) {
            job.child.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
        resolve();
      }, 4500);

      job.child.once('close', () => {
        clearTimeout(killTimeout);
        resolve();
      });

      try {
        job.child.kill('SIGTERM');
      } catch {
        clearTimeout(killTimeout);
        resolve();
      }
    });
  } else {
    // Also clean up any orphaned PID tracked in SQLite
    if (row.pid && isPidAlive(row.pid)) {
      try {
        process.kill(row.pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    const duration = row.started_at
      ? Math.max(0, Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000))
      : 0;
    db.prepare(
      `UPDATE streams
       SET runtime_state = 'stopped', rtmp_connected = 0, pid = NULL, stopped_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(now, now, streamId);
    if (row.current_session_id) {
      db.prepare(
        `UPDATE stream_sessions SET stopped_at = ?, duration_seconds = ?, exit_status = 'stopped' WHERE id = ? AND stopped_at IS NULL`
      ).run(now, duration, row.current_session_id);
    }
  }

  addNotification('info', `Stream stopped: ${row.name}`, reason);
  const updated = db.prepare('SELECT * FROM streams WHERE id = ?').get(streamId) as unknown as StreamRow;
  return serializeStream(updated);
}

export async function restartStream(streamId: string): Promise<ReturnType<typeof serializeStream>> {
  await stopStream(streamId, 'Restart requested by administrator');
  return startStream(streamId);
}

/**
 * Reconciles database state with actual OS processes on server startup.
 * Prevents orphaned/duplicate FFmpeg jobs and optionally resumes streams marked auto_resume_on_boot.
 */
export async function initStreamEngine(): Promise<void> {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM streams').all() as unknown as StreamRow[];

  for (const row of rows) {
    if (row.pid && isPidAlive(row.pid)) {
      try {
        process.kill(row.pid, 'SIGTERM');
        appendStreamLog(row.id, 'warning', `Cleaned up stale FFmpeg PID ${row.pid} from previous server run.`);
      } catch {
        // ignore
      }
    }

    if (row.desired_state === 'running' && row.auto_resume_on_boot === 1) {
      appendStreamLog(row.id, 'info', 'Auto-resuming stream after server restart...');
      startStream(row.id, { isRetry: true }).catch((err) => {
        appendStreamLog(row.id, 'error', `Auto-resume failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    } else if (row.runtime_state !== 'stopped' && row.runtime_state !== 'failed') {
      db.prepare(
        `UPDATE streams SET runtime_state = 'stopped', desired_state = 'stopped', rtmp_connected = 0, pid = NULL WHERE id = ?`
      ).run(row.id);
      if (row.current_session_id) {
        db.prepare(
          `UPDATE stream_sessions SET stopped_at = ?, exit_status = 'server_restarted' WHERE id = ? AND stopped_at IS NULL`
        ).run(new Date().toISOString(), row.current_session_id);
      }
    }
  }
}

export async function shutdownAllStreams(): Promise<void> {
  for (const timer of retryTimers.values()) {
    clearTimeout(timer);
  }
  retryTimers.clear();

  const stopPromises: Promise<void>[] = [];
  for (const job of activeJobs.values()) {
    job.intentionalStop = true;
    stopPromises.push(
      new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          try {
            if (job.child.exitCode === null) job.child.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 3000);
        job.child.once('close', () => {
          clearTimeout(timeout);
          resolve();
        });
        try {
          if (job.child.exitCode === null) job.child.kill('SIGTERM');
          else resolve();
        } catch {
          clearTimeout(timeout);
          resolve();
        }
      })
    );
  }
  await Promise.all(stopPromises);
}
