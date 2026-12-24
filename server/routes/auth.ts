import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.ts';
import { getDb, addNotification } from '../db.ts';
import { hashPassword, verifyPassword } from '../crypto.ts';
import {
  clearSessionCookie,
  createSession,
  destroyAllSessions,
  destroySessionByToken,
  getAdminUser,
  isSetupRequired,
  recordFailedLogin,
  recordSuccessfulLogin,
  requireAuth,
  setSessionCookie,
  verifyCsrfProtection,
  type AuthenticatedRequest,
} from '../auth.ts';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
});

const setupSchema = z.object({
  email: z.string().email().max(180).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  confirmPassword: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
});

// Public endpoint: returns only non-sensitive auth state (never returns passwords/hashes/tokens)
authRouter.get('/status', (req, res) => {
  const setupRequired = isSetupRequired();
  const rawToken = req.cookies?.[config.cookieName] as string | undefined;
  let authenticated = false;
  let email: string | null = null;
  let lastLoginAt: string | null = null;

  if (rawToken) {
    const db = getDb();
    const { hashSessionToken } = requireHashHelper();
    const tokenHash = hashSessionToken(rawToken);
    const session = db
      .prepare('SELECT admin_email FROM sessions WHERE token_hash = ? AND expires_at > ?')
      .get(tokenHash, new Date().toISOString()) as { admin_email: string } | undefined;
    if (session) {
      authenticated = true;
      email = session.admin_email;
      const admin = getAdminUser();
      lastLoginAt = admin?.last_login_at || null;
    }
  }

  res.json({
    setupRequired,
    authenticated,
    adminEmail: config.adminEmail,
    email,
    lastLoginAt,
    envPasswordConfigured: Boolean(config.adminPasswordEnv || config.adminPasswordHashEnv),
  });
});

// Helper avoiding circular import issues in ESM
import { hashSessionToken as _hashSessionToken } from '../crypto.ts';
function requireHashHelper() {
  return { hashSessionToken: _hashSessionToken };
}

// One-time initial administrator claim route (locked permanently once configured or if ADMIN_PASSWORD env is set)
authRouter.post('/setup', loginLimiter, async (req, res) => {
  if (!verifyCsrfProtection(req)) {
    res.status(403).json({ error: 'Request blocked by CSRF protection.' });
    return;
  }
  if (!isSetupRequired()) {
    res.status(403).json({ error: 'Administrator account is already configured.' });
    return;
  }

  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup input.' });
    return;
  }

  if (parsed.data.confirmPassword && parsed.data.password !== parsed.data.confirmPassword) {
    res.status(400).json({ error: 'Passwords do not match.' });
    return;
  }

  const targetEmail = config.adminEmail;
  if (parsed.data.email && parsed.data.email.trim().toLowerCase() !== targetEmail) {
    res.status(400).json({ error: `Single administrator account must use ${targetEmail}.` });
    return;
  }

  const db = getDb();
  const passwordHash = await hashPassword(parsed.data.password);
  const now = new Date().toISOString();

  try {
    db.prepare(
      'INSERT INTO admin_user (id, email, password_hash, created_at, updated_at, last_login_at, failed_attempts) VALUES (1, ?, ?, ?, ?, ?, 0)'
    ).run(targetEmail, passwordHash, now, now, now);
  } catch {
    res.status(409).json({ error: 'Administrator account was already created.' });
    return;
  }

  const session = createSession(req, targetEmail);
  setSessionCookie(req, res, session.token);
  addNotification('success', 'Administrator configured', `Private admin account (${targetEmail}) initialized.`);

  res.status(201).json({
    authenticated: true,
    email: targetEmail,
    expiresAt: session.expiresAt,
  });
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  if (!verifyCsrfProtection(req)) {
    res.status(403).json({ error: 'Request blocked by CSRF protection.' });
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }

  const admin = getAdminUser();
  if (!admin) {
    res.status(403).json({ error: 'Administrator account is not set up yet.' });
    return;
  }

  if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
    const minsLeft = Math.ceil((new Date(admin.locked_until).getTime() - Date.now()) / 60000);
    res.status(429).json({ error: `Account temporarily locked after repeated failures. Try again in ${minsLeft} minute(s).` });
    return;
  }

  const inputEmail = parsed.data.email.trim().toLowerCase();
  const emailMatches = inputEmail === admin.email.toLowerCase();
  const passwordMatches = await verifyPassword(parsed.data.password, admin.password_hash);

  if (!emailMatches || !passwordMatches) {
    const { lockedUntil, attemptsLeft } = recordFailedLogin(admin);
    if (lockedUntil) {
      res.status(429).json({ error: 'Too many failed login attempts. Account locked for 15 minutes.' });
      return;
    }
    res.status(401).json({ error: `Invalid email or password. ${attemptsLeft} attempt(s) remaining before temporary lockout.` });
    return;
  }

  recordSuccessfulLogin();
  const session = createSession(req, admin.email);
  setSessionCookie(req, res, session.token);

  res.json({
    authenticated: true,
    email: admin.email,
    expiresAt: session.expiresAt,
  });
});

authRouter.post('/logout', (req, res) => {
  if (!verifyCsrfProtection(req)) {
    res.status(403).json({ error: 'Request blocked by CSRF protection.' });
    return;
  }
  const rawToken = req.cookies?.[config.cookieName] as string | undefined;
  destroySessionByToken(rawToken);
  clearSessionCookie(req, res);
  res.json({ authenticated: false });
});

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const admin = getAdminUser();
  res.json({
    email: req.admin!.email,
    lastLoginAt: admin?.last_login_at || null,
    updatedAt: admin?.updated_at || null,
  });
});

authRouter.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password input.' });
    return;
  }

  const admin = getAdminUser();
  if (!admin) {
    res.status(404).json({ error: 'Admin user not found.' });
    return;
  }

  const matches = await verifyPassword(parsed.data.currentPassword, admin.password_hash);
  if (!matches) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const newHash = await hashPassword(parsed.data.newPassword);
  const db = getDb();
  db.prepare('UPDATE admin_user SET password_hash = ?, updated_at = ? WHERE id = 1').run(
    newHash,
    new Date().toISOString()
  );

  // Invalidate all other active sessions
  destroyAllSessions(req.admin!.sessionId);
  addNotification('info', 'Password changed', 'Administrator password was updated and other sessions were signed out.');

  res.json({ ok: true, message: 'Password updated successfully.' });
});
