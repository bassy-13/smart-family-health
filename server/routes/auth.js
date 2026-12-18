// Accounts: register, login, password reset, own profile (IAccountAccess).
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { get, run } from '../db.js';
import { authenticate, signToken, wrap, loginLimiter, clearAttempts } from '../lib/auth.js';
import { bad, str, oneOf, isEmail } from '../lib/util.js';

const r = Router();
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone, org_id: u.org_id });

// Self-registration is only for family-side roles. Staff accounts are created by the hospital admin (FR22.1).
r.post('/register', wrap(async (req, res) => {
  const name = str(req.body.name, 'Name', { max: 80 });
  const email = str(req.body.email, 'Email', { max: 120 }).toLowerCase();
  const password = str(req.body.password, 'Password', { max: 100 });
  const role = oneOf(req.body.role, ['patient', 'parent', 'elderly'], 'Role');
  const phone = str(req.body.phone, 'Phone', { max: 30, required: false });
  if (!isEmail(email)) bad('Enter a valid email address');
  if (password.length < 8) bad('Password must be at least 8 characters');
  if (await get('SELECT id FROM users WHERE email=?', [email])) bad('This email is already registered', 409);

  const hash = await bcrypt.hash(password, 10);
  const u = await run('INSERT INTO users (name,email,password_hash,role,phone) VALUES (?,?,?,?,?)', [name, email, hash, role, phone]);
  // patient / elderly users get their own long-term health profile
  if (role === 'patient' || role === 'elderly') {
    await run('INSERT INTO profiles (owner_user_id,name,kind) VALUES (?,?,?)', [u.id, name, role === 'elderly' ? 'elderly' : 'adult']);
  }
  const user = await get('SELECT * FROM users WHERE id=?', [u.id]);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
}));

r.post('/login', loginLimiter, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await get('SELECT * FROM users WHERE email=?', [email]);
  const ok = user && (await bcrypt.compare(String(req.body.password || ''), user.password_hash));
  if (!ok) return res.status(401).json({ error: 'Incorrect email or password' });
  if (!user.active) return res.status(403).json({ error: 'This account has been deactivated' });
  clearAttempts(req);
  res.json({ token: signToken(user), user: publicUser(user) });
}));

// Password reset. No email server is configured in this project, so the reset token is returned
// in the response when EXPOSE_RESET_TOKEN=true (demo mode) instead of being e-mailed.
r.post('/forgot', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await get('SELECT id FROM users WHERE email=? AND active=1', [email]);
  const out = { message: 'If the email exists, a reset link has been sent.' };
  if (user) {
    const token = crypto.randomBytes(16).toString('hex');
    await run("UPDATE users SET reset_token=?, reset_expires=datetime('now','+30 minutes') WHERE id=?", [token, user.id]);
    if (process.env.EXPOSE_RESET_TOKEN !== 'false') out.demo_reset_token = token;
  }
  res.json(out);
}));

r.post('/reset', wrap(async (req, res) => {
  const token = str(req.body.token, 'Reset token', { max: 64 });
  const password = str(req.body.password, 'New password', { max: 100 });
  if (password.length < 8) bad('Password must be at least 8 characters');
  const u = await get("SELECT id FROM users WHERE reset_token=? AND reset_expires > datetime('now')", [token]);
  if (!u) bad('Reset token is invalid or expired');
  await run('UPDATE users SET password_hash=?, reset_token=NULL, reset_expires=NULL WHERE id=?', [await bcrypt.hash(password, 10), u.id]);
  res.json({ ok: true });
}));

r.get('/me', authenticate, wrap(async (req, res) => {
  const org = req.user.org_id ? await get('SELECT id,name FROM organizations WHERE id=?', [req.user.org_id]) : null;
  res.json({ user: publicUser(req.user), organization: org });
}));

r.put('/me', authenticate, wrap(async (req, res) => {
  const name = str(req.body.name, 'Name', { max: 80 });
  const phone = str(req.body.phone, 'Phone', { max: 30, required: false });
  await run('UPDATE users SET name=?, phone=? WHERE id=?', [name, phone, req.user.id]);
  res.json({ user: publicUser({ ...req.user, name, phone }) });
}));

export default r;
