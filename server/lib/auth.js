// Authentication: JWT bearer tokens + role guards.
import jwt from 'jsonwebtoken';
import { get } from '../db.js';

const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('WARNING: JWT_SECRET is not set. Set it in your hosting environment variables.');
}

export const signToken = (user) =>
  jwt.sign({ uid: user.id, role: user.role }, SECRET, { expiresIn: '12h' });

// Express middleware: loads req.user from the Authorization header.
export async function authenticate(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    const { uid } = jwt.verify(token, SECRET);
    const user = await get('SELECT id,name,email,role,phone,org_id,active FROM users WHERE id=?', [uid]);
    if (!user || !user.active) return res.status(401).json({ error: 'Account not found or deactivated' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: `Not allowed for role "${req.user.role}"` });

export const FAMILY_ROLES = ['patient', 'parent', 'elderly'];
export const STAFF_ROLES = ['doctor', 'surgeon', 'nurse'];
export const CLINICIAN_ROLES = ['doctor', 'surgeon'];

// async route wrapper -> forwards errors to the error handler
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// tiny in-memory rate limiter for login attempts
const attempts = new Map();
export function loginLimiter(req, res, next) {
  const key = req.ip + '|' + String(req.body?.email || '').toLowerCase();
  const now = Date.now();
  const rec = (attempts.get(key) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (rec.length >= 10) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  rec.push(now);
  attempts.set(key, rec);
  next();
}
export const clearAttempts = (req) => attempts.delete(req.ip + '|' + String(req.body?.email || '').toLowerCase());
