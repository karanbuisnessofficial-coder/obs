import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from './config.ts';

const BCRYPT_ROUNDS = 12;

function getEncryptionKey(): Buffer {
  const raw = config.encryptionKeyRaw;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

/**
 * Encrypts sensitive values (such as YouTube RTMP stream keys) using AES-256-GCM.
 * Returns a versioned string: v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(encoded: string): string {
  if (!encoded) return '';
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format.');
  }
  const key = getEncryptionKey();
  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskStreamKey(last4: string | null | undefined, hasKey: boolean): string {
  if (!hasKey) return 'Not configured';
  if (!last4) return '••••••••';
  return `••••••••••••${last4}`;
}

export function extractKeyLast4(streamKey: string): string {
  const trimmed = streamKey.trim();
  if (trimmed.length <= 4) return '••••';
  return trimmed.slice(-4);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!password || !hash) return false;
  return bcrypt.compare(password, hash);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(token, 'utf8')
    .digest('hex');
}

export function generateId(): string {
  return crypto.randomUUID();
}
