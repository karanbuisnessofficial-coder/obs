import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret, maskStreamKey, extractKeyLast4, hashPassword, verifyPassword } from '../server/crypto.ts';
import { validateRtmpUrl, buildFfmpegRtmpArgs, checkBinary } from '../server/ffmpeg.ts';

test('AES-256-GCM encrypts and decrypts stream keys accurately', () => {
  const secret = 'abcd-1234-efgh-5678';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.ok(encrypted.startsWith('v1:'));
  assert.equal(decryptSecret(encrypted), secret);
  assert.equal(maskStreamKey(extractKeyLast4(secret), true), '••••••••••••5678');
  assert.equal(maskStreamKey(null, false), 'Not configured');
});

test('bcrypt password hashing verifies valid passwords and rejects wrong ones', async () => {
  const hash = await hashPassword('StrongPass!2026');
  assert.notEqual(hash, 'StrongPass!2026');
  assert.equal(await verifyPassword('StrongPass!2026', hash), true);
  assert.equal(await verifyPassword('WrongPass', hash), false);
});

test('RTMP URL validation accepts rtmp/rtmps and blocks unsafe inputs', () => {
  assert.equal(validateRtmpUrl('rtmp://a.rtmp.youtube.com/live2/'), 'rtmp://a.rtmp.youtube.com/live2');
  assert.equal(validateRtmpUrl('rtmps://a.rtmps.youtube.com/live2'), 'rtmps://a.rtmps.youtube.com/live2');
  assert.throws(() => validateRtmpUrl('http://evil.com/live'));
  assert.throws(() => validateRtmpUrl('rtmp://host/live;rm -rf /'));
  assert.throws(() => validateRtmpUrl('rtmp://host/live\n--arg'));
});

test('FFmpeg argument builder produces safe array with 2s GOP and expected codecs', () => {
  const args = buildFfmpegRtmpArgs({
    inputPath: '/data/videos/sample.mp4',
    isConcatList: false,
    fullRtmpDestination: 'rtmp://a.rtmp.youtube.com/live2/test-key',
    encoding: {
      resolution: '1920x1080',
      fps: 30,
      videoBitrateKbps: 4500,
      audioBitrateKbps: 128,
      videoCodec: 'libx264',
      audioCodec: 'aac',
      preset: 'veryfast',
      loopMode: 'single',
    },
  });
  assert.ok(args.includes('-stream_loop'));
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('aac'));
  assert.ok(args.includes('-g') && args[args.indexOf('-g') + 1] === '60');
  assert.equal(args[args.length - 1], 'rtmp://a.rtmp.youtube.com/live2/test-key');
});

test('FFmpeg and FFprobe binaries are detected on host', async () => {
  const [ffmpeg, ffprobe] = await Promise.all([checkBinary('ffmpeg'), checkBinary('ffprobe')]);
  assert.equal(ffmpeg.available, true);
  assert.equal(ffprobe.available, true);
});
