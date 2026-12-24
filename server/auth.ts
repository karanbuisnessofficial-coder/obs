import type { Request, Response, NextFunction } from 'express';
import { config } from './config.ts';
import { getDb } from './db.ts';
import { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } from './crypto.ts';

export interface AdminUserRow {
  id: number;
  email: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
}

export interface AuthenticatedRequest extends Request {
  admin?: {
    email: string;
    sessionId: string;
  };
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export function getAdminUser(): AdminUserRow | undefined {
  const db = getDb();
  return db.prepare('SELECT * FROM admin_user WHERE id = 1').get() as AdminUserRow | undefined;
}

/**
 * If ADMIN_PASSWORD or ADMIN_PASSWORD_HASH is explicitly set in environment variables,
 * synchronize the single admin record atomically at boot (environment overrides DB).
 */
export async function syncAdminFromEnv(): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  let hashToSync = '';

  if (config.adminPasswordHashEnv) {
    hashToSync = config.adminPasswordHashEnv;
  } else if (config.adminPasswordEnv) {
    if (config.adminPasswordEnv.length < 8) {
      console.warn('[auth] ADMIN_PASSWORD is shorter than 8 characters; skipping env override.');
      return;
    }
    hashToSync = await hashPassword(config.adminPasswordEnv);
  }

  if (!hashToSync) return;

  const existing = getAdminUser();
  if (!existing) {
    db.prepare(
      'INSERT INTO admin_user (id, email, password_hash, created_at, updated_at, failed_attempts) VALUES (1, ?, ?, ?, ?, 0)'
    ).run(config.adminEmail, hashToSync, now, now);
    console.info(`[auth] Initialized single admin account (${config.adminEmail}) from environment.`);
  } else if (config.adminPasswordHashEnv) {
    db.prepare('UPDATE admin_user SET email = ?, password_hash = ?, updated_at = ? WHERE id = 1').run(
      config.adminEmail,
      hashToSync,
      now
    );
  } else if (config.adminPasswordEnv) {
    const matches = await verifyPassword(config.adminPasswordEnv, existing.password_hash);
    if (!matches || existing.email !== config.adminEmail) {
      db.prepare('UPDATE admin_user SET email = ?, password_hash = ?, updated_at = ? WHERE id = 1').run(
        config.adminEmail,
        hashToSync,
        now
      );
      console.info(`[auth] Synchronized admin credentials from ADMIN_PASSWORD env var.`);
    }
  }
}

export function isSetupRequired(): boolean {
  if (config.adminPasswordEnv || config.adminPasswordHashEnv) return false;
  return !getAdminUser();
}

export function isRequestSecure(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (config.isProduction) return true;
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = config.sessionTtlHours * 3600;
  const secure = isRequestSecure(req);
  const parts = [
    `${config.cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestSecure(req);
  const parts = [
    `${config.cookieName}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function createSession(req: Request, adminEmail: string): { token: string; expiresAt: string } {
  const db = getDb();
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionTtlHours * 3600 * 1000);
  const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 64);
  const ua = String(req.headers['user-agent'] || '').slice(0, 240);

  db.prepare(
    'INSERT INTO sessions (id, token_hash, admin_email, ip_address, user_agent, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, tokenHash, adminEmail, ip, ua, now.toISOString(), expires.toISOString(), now.toISOString());

  // Purge expired sessions
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());

  return { token, expiresAt: expires.toISOString() };
}

export function destroySessionByToken(token: string | undefined): void {
  if (!token) return;
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function destroyAllSessions(exceptSessionId?: string): void {
  const db = getDb();
  if (exceptSessionId) {
    db.prepare('DELETE FROM sessions WHERE id != ?').run(exceptSessionId);
  } else {
    db.prepare('DELETE FROM sessions').run();
  }
}

export function verifyCsrfProtection(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  // Custom header check (cannot be sent by simple cross-origin HTML forms)
  const customHeader = String(req.headers[config.csrfHeaderName] || '');
  if (customHeader === config.csrfHeaderValue) {
    return true;
  }

  // Fallback: verify Origin matches Host / X-Forwarded-Host / allowedOrigins
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHosts = new Set<string>();
    const host = String(req.headers.host || '').toLowerCase();
    const fwdHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    if (host) expectedHosts.add(host);
    if (fwdHost) expectedHosts.add(fwdHost);
    if (config.appUrl) {
      try {
        expectedHosts.add(new URL(config.appUrl).host.toLowerCase());
      } catch {
        // ignore invalid appUrl
      }
    }
    for (const allowed of config.allowedOrigins) {
      try {
        expectedHosts.add(new URL(allowed).host.toLowerCase());
      } catch {
        expectedHosts.add(allowed.toLowerCase());
      }
    }
    return expectedHosts.has(originHost);
  } catch {
    return false;
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const rawToken = req.cookies?.[config.cookieName] as string | undefined;
  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);
  const nowIso = new Date().toISOString();
  const session = db
    .prepare('SELECT id, admin_email, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .get(tokenHash, nowIso) as { id: string; admin_email: string; expires_at: string } | undefined;

  if (!session) {
    clearSessionCookie(req, res);
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }

  if (!verifyCsrfProtection(req)) {
    res.status(403).json({ error: 'Request blocked by CSRF protection.' });
    return;
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, session.id);
  req.admin = {
    email: session.admin_email,
    sessionId: session.id,
  };
  next();
}

export function recordFailedLogin(admin: AdminUserRow): { lockedUntil: string | null; attemptsLeft: number } {
  const db = getDb();
  const nextAttempts = (admin.failed_attempts || 0) + 1;
  let lockedUntil: string | null = null;
  if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
    lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString();
  }
  db.prepare('UPDATE admin_user SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = 1').run(
    nextAttempts,
    lockedUntil,
    new Date().toISOString()
  );
  return {
    lockedUntil,
    attemptsLeft: Math.max(0, MAX_FAILED_ATTEMPTS - nextAttempts),
  };
}

export function recordSuccessfulLogin(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE admin_user SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = 1').run(
    now,
    now
  );
}
