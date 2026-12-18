// Institutional Administration (FR22): hospital/clinic administrator.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { all, get, run } from '../db.js';
import { wrap, requireRole } from '../lib/auth.js';
import { bad, str, oneOf, isEmail } from '../lib/util.js';

const r = Router();
r.use('/admin', requireRole('admin'));

r.get('/admin/staff', wrap(async (req, res) => {
  res.json({ staff: await all(
    `SELECT id,name,email,role,phone,active,created_at FROM users WHERE org_id=? AND role IN ('doctor','surgeon','nurse') ORDER BY active DESC, role, name`, [req.user.org_id]) });
}));

// FR22.1 – add doctor / nurse / surgeon accounts
r.post('/admin/staff', wrap(async (req, res) => {
  const name = str(req.body.name, 'Name', { max: 80 });
  const email = str(req.body.email, 'Email', { max: 120 }).toLowerCase();
  const password = str(req.body.password, 'Temporary password', { max: 100 });
  const role = oneOf(req.body.role, ['doctor', 'surgeon', 'nurse'], 'Role');
  if (!isEmail(email)) bad('Enter a valid email address');
  if (password.length < 8) bad('Password must be at least 8 characters');
  if (await get('SELECT id FROM users WHERE email=?', [email])) bad('This email is already registered', 409);
  const u = await run('INSERT INTO users (name,email,password_hash,role,phone,org_id) VALUES (?,?,?,?,?,?)',
    [name, email, await bcrypt.hash(password, 10), role, str(req.body.phone, 'Phone', { max: 30, required: false }), req.user.org_id]);
  res.status(201).json({ id: u.id });
}));

async function ownStaff(req) {
  const u = await get("SELECT * FROM users WHERE id=? AND org_id=? AND role IN ('doctor','surgeon','nurse')", [Number(req.params.id), req.user.org_id]);
  if (!u) bad('Staff member not found in your organization', 404);
  return u;
}

r.put('/admin/staff/:id', wrap(async (req, res) => {
  const u = await ownStaff(req);
  await run('UPDATE users SET name=?, phone=?, role=? WHERE id=?',
    [str(req.body.name ?? u.name, 'Name', { max: 80 }), str(req.body.phone ?? u.phone, 'Phone', { max: 30, required: false }),
      oneOf(req.body.role ?? u.role, ['doctor', 'surgeon', 'nurse'], 'Role'), u.id]);
  res.json({ ok: true });
}));

// deactivate / reactivate: a deactivated account cannot sign in and its assignments stop working
r.post('/admin/staff/:id/active', wrap(async (req, res) => {
  const u = await ownStaff(req);
  const active = req.body.active ? 1 : 0;
  await run('UPDATE users SET active=? WHERE id=?', [active, u.id]);
  if (!active) await run('UPDATE staff_assignments SET active=0 WHERE staff_user_id=?', [u.id]);
  res.json({ ok: true });
}));

// FR22.3 – patients under the organization's care, limited to what they permitted
r.get('/admin/patients', wrap(async (req, res) => {
  const rows = await all(
    `SELECT p.id,p.name,p.dob,p.kind,g.level,g.scope,g.created_at AS shared_since FROM access_grants g
     JOIN profiles p ON p.id=g.profile_id WHERE g.grantee_org_id=? AND g.active=1 ORDER BY p.name`, [req.user.org_id]);
  for (const p of rows) {
    p.assigned = await all(
      `SELECT a.id AS assignment_id,u.id,u.name,u.role FROM staff_assignments a JOIN users u ON u.id=a.staff_user_id
       WHERE a.profile_id=? AND a.active=1 AND u.org_id=?`, [p.id, req.user.org_id]);
  }
  res.json({ patients: rows });
}));

// FR22.2 – assign staff, only to patients that granted this organization access
r.post('/admin/assignments', wrap(async (req, res) => {
  const profileId = Number(req.body.profile_id), staffId = Number(req.body.staff_user_id);
  const grant = await get('SELECT id FROM access_grants WHERE profile_id=? AND grantee_org_id=? AND active=1', [profileId, req.user.org_id]);
  if (!grant) bad('This patient has not granted your organization access', 403);
  const staff = await get("SELECT id FROM users WHERE id=? AND org_id=? AND active=1 AND role IN ('doctor','surgeon','nurse')", [staffId, req.user.org_id]);
  if (!staff) bad('Staff member not found or deactivated', 404);
  if (await get('SELECT id FROM staff_assignments WHERE profile_id=? AND staff_user_id=? AND active=1', [profileId, staffId])) bad('Already assigned', 409);
  await run('INSERT INTO staff_assignments (profile_id,staff_user_id,assigned_by) VALUES (?,?,?)', [profileId, staffId, req.user.id]);
  res.status(201).json({ ok: true });
}));

r.delete('/admin/assignments/:id', wrap(async (req, res) => {
  const a = await get(
    `SELECT a.id FROM staff_assignments a JOIN users u ON u.id=a.staff_user_id WHERE a.id=? AND u.org_id=?`, [Number(req.params.id), req.user.org_id]);
  if (!a) bad('Assignment not found', 404);
  await run('UPDATE staff_assignments SET active=0 WHERE id=?', [a.id]);
  res.json({ ok: true });
}));

// Simulated SMS gateway log (shows every SMS the platform "sent")
r.get('/admin/sms-log', wrap(async (req, res) => {
  res.json({ sms: await all('SELECT * FROM sms_log ORDER BY id DESC LIMIT 100') });
}));

r.get('/admin/stats', wrap(async (req, res) => {
  const c = async (t) => (await get(`SELECT COUNT(*) AS c FROM ${t}`)).c;
  res.json({ users: await c('users'), profiles: await c('profiles'), medications: await c('medications'), measurements: await c('measurements'),
    flags: await c('clinical_flags'), audit_logs: await c('audit_logs'), sms: await c('sms_log') });
}));

export default r;
