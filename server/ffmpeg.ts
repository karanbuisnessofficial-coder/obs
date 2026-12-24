import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { config, isPathInside } from './config.ts';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  durationSeconds: number;
  width: number | null;
  height: number | null;
  format: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  fps: number | null;
  bitrateBps: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface BinaryStatus {
  available: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

export async function checkBinary(name: 'ffmpeg' | 'ffprobe'): Promise<BinaryStatus> {
  const envOverride = name === 'ffmpeg' ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  const bin = envOverride && envOverride.trim() ? envOverride.trim() : name;
  try {
    const { stdout } = await execFileAsync(bin, ['-version'], { timeout: 5000 });
    const firstLine = (stdout || '').split('\n')[0]?.trim() || 'Installed';
    let resolvedPath = bin;
    try {
      const { stdout: whichOut } = await execFileAsync('which', [bin], { timeout: 3000 });
      if (whichOut.trim()) resolvedPath = whichOut.trim();
    } catch {
      // keep bin
    }
    return { available: true, path: resolvedPath, version: firstLine, error: null };
  } catch (err) {
    return {
      available: false,
      path: null,
      version: null,
      error: err instanceof Error ? err.message : `${name} not available`,
    };
  }
}

export function getFfmpegBin(): string {
  return process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
}

export function getFfprobeBin(): string {
  return process.env.FFPROBE_PATH?.trim() || 'ffprobe';
}

function parseFrameRate(raw: string | undefined): number | null {
  if (!raw || raw === '0/0') return null;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : null;
}

export async function probeVideoFile(filePath: string): Promise<MediaProbeResult> {
  if (!isPathInside(config.videosDir, filePath)) {
    throw new Error('Video path is outside the allowed storage directory.');
  }
  const { stdout } = await execFileAsync(
    getFfprobeBin(),
    [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ],
    { timeout: 25000, maxBuffer: 5 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout || '{}') as {
    format?: {
      duration?: string;
      format_name?: string;
      bit_rate?: string;
    };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
    }>;
  };

  const streams = parsed.streams || [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const durationRaw = Number(parsed.format?.duration || 0);
  const bitrateRaw = Number(parsed.format?.bit_rate || 0);

  return {
    durationSeconds: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw * 100) / 100 : 0,
    width: typeof videoStream?.width === 'number' ? videoStream.width : null,
    height: typeof videoStream?.height === 'number' ? videoStream.height : null,
    format: parsed.format?.format_name ? parsed.format.format_name.split(',')[0] : null,
    videoCodec: videoStream?.codec_name || null,
    audioCodec: audioStream?.codec_name || null,
    fps: parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
    bitrateBps: Number.isFinite(bitrateRaw) && bitrateRaw > 0 ? Math.round(bitrateRaw) : null,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
  };
}

export async function generateThumbnail(
  videoPath: string,
  videoId: string,
  durationSeconds: number
): Promise<string | null> {
  if (!isPathInside(config.videosDir, videoPath)) return null;
  const thumbFilename = `${videoId}.jpg`;
  const thumbPath = path.join(config.thumbnailsDir, thumbFilename);
  const seekAt = durationSeconds > 4 ? Math.min(Math.floor(durationSeconds * 0.15), 30) : 0;

  try {
    await execFileAsync(
      getFfmpegBin(),
      [
        '-y',
        '-ss', String(seekAt),
        '-i', videoPath,
        '-frames:v', '1',
        '-vf', 'scale=480:-2',
        '-q:v', '5',
        thumbPath,
      ],
      { timeout: 20000 }
    );
    if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 0) {
      return thumbFilename;
    }
    return null;
  } catch {
    return null;
  }
}

export function validateRtmpUrl(urlStr: string): string {
  const trimmed = (urlStr || '').trim();
  if (!trimmed || /[\s\r\n\0;'"`<>|\\]/.test(trimmed)) {
    throw new Error('RTMP URL contains invalid characters.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid RTMP URL format.');
  }
  if (parsed.protocol !== 'rtmp:' && parsed.protocol !== 'rtmps:') {
    throw new Error('RTMP URL must start with rtmp:// or rtmps://.');
  }
  if (!parsed.hostname) {
    throw new Error('RTMP URL must include a valid host.');
  }
  return trimmed.replace(/\/+$/, '');
}

const ALLOWED_RESOLUTIONS = new Set(['source', '854x480', '1280x720', '1920x1080', '2560x1440', '3840x2160']);
const ALLOWED_VIDEO_CODECS = new Set(['libx264', 'copy']);
const ALLOWED_AUDIO_CODECS = new Set(['aac', 'copy']);
const ALLOWED_PRESETS = new Set(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']);
const ALLOWED_FPS = new Set([24, 25, 30, 50, 60]);

export interface SafeStreamEncodingOptions {
  resolution: string;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  videoCodec: string;
  audioCodec: string;
  preset: string;
  loopMode: 'single' | 'playlist' | 'none';
}

export function buildFfmpegRtmpArgs(params: {
  inputPath: string;
  isConcatList: boolean;
  fullRtmpDestination: string;
  encoding: SafeStreamEncodingOptions;
}): string[] {
  const { inputPath, isConcatList, fullRtmpDestination, encoding } = params;

  const resolution = ALLOWED_RESOLUTIONS.has(encoding.resolution) ? encoding.resolution : '1920x1080';
  const fps = ALLOWED_FPS.has(encoding.fps) ? encoding.fps : 30;
  const videoCodec = ALLOWED_VIDEO_CODECS.has(encoding.videoCodec) ? encoding.videoCodec : 'libx264';
  const audioCodec = ALLOWED_AUDIO_CODECS.has(encoding.audioCodec) ? encoding.audioCodec : 'aac';
  const preset = ALLOWED_PRESETS.has(encoding.preset) ? encoding.preset : 'veryfast';
  const videoBitrateKbps = Math.max(300, Math.min(25000, Math.round(encoding.videoBitrateKbps || 4500)));
  const audioBitrateKbps = Math.max(64, Math.min(320, Math.round(encoding.audioBitrateKbps || 128)));
  const gopSize = fps * 2; // 2-second keyframe interval recommended by YouTube Live

  const args: string[] = ['-hide_banner', '-loglevel', 'warning', '-stats', '-re'];

  if (encoding.loopMode !== 'none' && !isConcatList) {
    args.push('-stream_loop', '-1');
  }

  if (isConcatList) {
    args.push('-f', 'concat', '-safe', '0', '-i', inputPath);
  } else {
    args.push('-i', inputPath);
  }

  if (videoCodec === 'copy') {
    args.push('-c:v', 'copy');
  } else {
    args.push('-c:v', 'libx264', '-preset', preset, '-tune', 'zerolatency');
    if (resolution !== 'source') {
      const [w, h] = resolution.split('x');
      args.push(
        '-vf',
        `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`
      );
    } else {
      args.push('-pix_fmt', 'yuv420p');
    }
    args.push(
      '-r', String(fps),
      '-g', String(gopSize),
      '-keyint_min', String(gopSize),
      '-sc_threshold', '0',
      '-b:v', `${videoBitrateKbps}k`,
      '-maxrate', `${videoBitrateKbps}k`,
      '-bufsize', `${videoBitrateKbps * 2}k`
    );
  }

  if (audioCodec === 'copy') {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', 'aac', '-b:a', `${audioBitrateKbps}k`, '-ar', '44100', '-ac', '2');
  }

  args.push('-f', 'flv', '-flvflags', 'no_duration_filesize', fullRtmpDestination);
  return args;
}

export function writeConcatPlaylistFile(streamId: string, filePaths: string[]): string {
  const safeId = streamId.replace(/[^a-zA-Z0-9_-]/g, '');
  const concatPath = path.join(config.runDir, `playlist-${safeId}.txt`);
  const lines = filePaths.map((fp) => {
    const resolved = path.resolve(fp);
    if (!isPathInside(config.videosDir, resolved)) {
      throw new Error('Playlist contains a file path outside video storage.');
    }
    // FFmpeg concat demuxer escaping for single quotes
    const escaped = resolved.replace(/'/g, "'\\''");
    return `file '${escaped}'`;
  });
  fs.writeFileSync(concatPath, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
  return concatPath;
}
