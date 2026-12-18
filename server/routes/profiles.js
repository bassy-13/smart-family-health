// Health profiles (FR1), consent-based sharing (FR7) and the access/audit history (FR8).
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, requireRole, FAMILY_ROLES } from '../lib/auth.js';
import { guard, guardRecord, accessibleProfiles, writeAudit } from '../lib/access.js';
import { bad, str, oneOf, isEmail, CATEGORIES } from '../lib/util.js';
import { isDay, today } from '../lib/time.js';
import { notify } from '../lib/notify.js';

const r = Router();
const ownerOnly = (req, res, next) =>
  req.level === 'owner' ? next() : res.status(403).json({ error: 'Only the patient or legal guardian can manage sharing' });

r.get('/meta', (req, res) => res.json({ categories: CATEGORIES }));

// ---- Profiles ----
r.get('/profiles', wrap(async (req, res) => {
  const list = await accessibleProfiles(req.user);
  const eps = await all("SELECT id,profile_id FROM surgery_episodes WHERE status='active'");
  res.json({ profiles: list.map((p) => ({ ...p, active_episode_id: eps.find((e) => e.profile_id === p.id)?.id || null })) });
}));

// FR1.1 – parents/guardians create a child (or dependent) profile
r.post('/profiles', requireRole(...FAMILY_ROLES), wrap(async (req, res) => {
  const name = str(req.body.name, 'Name', { max: 80 });
  const kind = oneOf(req.body.kind || 'child', ['child', 'adult', 'elderly'], 'Kind');
  const dob = str(req.body.dob, 'Date of birth', { max: 10 });
  if (!isDay(dob) || dob > today()) bad('Enter a valid date of birth (YYYY-MM-DD)');
  const sex = str(req.body.sex, 'Sex', { max: 10, required: false });
  const history = str(req.body.medical_history, 'Medical history', { max: 2000, required: false });
  const p = await run('INSERT INTO profiles (guardian_user_id,name,dob,sex,kind,medical_history) VALUES (?,?,?,?,?,?)',
    [req.user.id, name, dob, sex, kind, history]);
  await writeAudit(req.user, p.id, 'POST profile (created)');
  res.status(201).json({ id: p.id });
}));

r.get('/profiles/:id', guard('view', 'profile'), wrap(async (req, res) => {
  const episode = await get("SELECT * FROM surgery_episodes WHERE profile_id=? AND status='active'", [req.profile.id]);
  res.json({ profile: { ...req.profile, access: req.level }, active_episode: episode });
}));

r.put('/profiles/:id', guard('manage', 'profile'), wrap(async (req, res) => {
  const name = str(req.body.name, 'Name', { max: 80 });
  const dob = str(req.body.dob, 'Date of birth', { max: 10, required: false });
  if (dob && !isDay(dob)) bad('Enter a valid date of birth (YYYY-MM-DD)');
  const history = str(req.body.medical_history, 'Medical history', { max: 2000, required: false });
  await run('UPDATE profiles SET name=?, dob=?, sex=?, medical_history=? WHERE id=?',
    [name, dob, str(req.body.sex, 'Sex', { max: 10, required: false }), history, req.profile.id]);
  res.json({ ok: true });
}));

// ---- Vaccination records (FR1.2) ----
r.get('/profiles/:id/vaccinations', guard('view', 'profile'), wrap(async (req, res) => {
  res.json({ vaccinations: await all('SELECT * FROM vaccinations WHERE profile_id=? ORDER BY given_on DESC', [req.profile.id]) });
}));
r.post('/profiles/:id/vaccinations', guard('manage', 'profile'), wrap(async (req, res) => {
  const vaccine = str(req.body.vaccine, 'Vaccine', { max: 80 });
  const given = str(req.body.given_on, 'Date given', { max: 10 });
  if (!isDay(given)) bad('Enter a valid date (YYYY-MM-DD)');
  const dose = Number(req.body.dose_no || 1);
  const v = await run('INSERT INTO vaccinations (profile_id,vaccine,dose_no,given_on,notes,created_by) VALUES (?,?,?,?,?,?)',
    [req.profile.id, vaccine, dose, given, str(req.body.notes, 'Notes', { max: 300, required: false }), req.user.id]);
  res.status(201).json({ id: v.id });
}));

// ---- Sharing: grant / change level / revoke (FR7.1-7.3) ----
r.get('/profiles/:id/grants', guard('view', 'profile'), ownerOnly, wrap(async (req, res) => {
  res.json({
    grants: await all(
      `SELECT g.*, u.name AS user_name, u.email AS user_email, u.role AS user_role, o.name AS org_name
       FROM access_grants g LEFT JOIN users u ON u.id=g.grantee_user_id LEFT JOIN organizations o ON o.id=g.grantee_org_id
       WHERE g.profile_id=? ORDER BY g.active DESC, g.id DESC`, [req.profile.id]),
    organizations: await all('SELECT id,name FROM organizations'),
    categories: CATEGORIES,
  });
}));

r.post('/profiles/:id/grants', guard('view', 'profile'), ownerOnly, wrap(async (req, res) => {
  const level = oneOf(req.body.level, ['view', 'manage'], 'Access level');
  const cats = Array.isArray(req.body.scope) ? req.body.scope.filter((c) => CATEGORIES.includes(c)) : [];
  const scope = !cats.length || cats.length === CATEGORIES.length ? 'all' : cats.join(',');
  let userId = null, orgId = null, label;
  if (req.body.org_id) {
    const org = await get('SELECT * FROM organizations WHERE id=?', [Number(req.body.org_id)]);
    if (!org) bad('Organization not found', 404);
    orgId = org.id; label = org.name;
  } else {
    const email = str(req.body.email, 'Email', { max: 120 }).toLowerCase();
    if (!isEmail(email)) bad('Enter a valid email address');
    const u = await get('SELECT id,name FROM users WHERE email=? AND active=1', [email]);
    if (!u) bad('The selected person does not exist in the system', 404);   // alt. course, step 3
    if (u.id === req.user.id) bad('You already have full access to this profile');
    userId = u.id; label = u.name;
  }
  const existing = await get(
    'SELECT id FROM access_grants WHERE profile_id=? AND active=1 AND IFNULL(grantee_user_id,0)=? AND IFNULL(grantee_org_id,0)=?',
    [req.profile.id, userId || 0, orgId || 0]);
  if (existing) await run('UPDATE access_grants SET level=?, scope=? WHERE id=?', [level, scope, existing.id]);
  else await run('INSERT INTO access_grants (profile_id,grantee_user_id,grantee_org_id,level,scope,granted_by) VALUES (?,?,?,?,?,?)',
    [req.profile.id, userId, orgId, level, scope, req.user.id]);
  await writeAudit(req.user, req.profile.id, `GRANT access to ${label} (${level}, ${scope})`);
  if (userId) await notify(userId, req.profile.id, 'access_granted', 'Health data shared with you', `${req.profile.name}'s record was shared with you (${level} access)`);
  res.status(201).json({ ok: true });
}));

r.put('/grants/:id', wrap(async (req, res) => {
  const g = await guardRecord(req, res, 'access_grants', 'view', 'profile');
  if (!g) return;
  if (req.level !== 'owner') return res.status(403).json({ error: 'Only the patient or legal guardian can manage sharing' });
  if (!g.active) bad('Grant was already revoked', 409);
  const level = oneOf(req.body.level, ['view', 'manage'], 'Access level');
  const cats = Array.isArray(req.body.scope) ? req.body.scope.filter((c) => CATEGORIES.includes(c)) : [];
  const scope = !cats.length || cats.length === CATEGORIES.length ? 'all' : cats.join(',');
  await run('UPDATE access_grants SET level=?, scope=? WHERE id=?', [level, scope, g.id]);
  await writeAudit(req.user, g.profile_id, `CHANGE access level of grant #${g.id} to ${level} (${scope})`);
  res.json({ ok: true });
}));

r.delete('/grants/:id', wrap(async (req, res) => {
  const g = await guardRecord(req, res, 'access_grants', 'view', 'profile');
  if (!g) return;
  if (req.level !== 'owner') return res.status(403).json({ error: 'Only the patient or legal guardian can manage sharing' });
  await run("UPDATE access_grants SET active=0, revoked_at=datetime('now') WHERE id=?", [g.id]);
  await writeAudit(req.user, g.profile_id, `REVOKE access grant #${g.id}`);
  res.json({ ok: true });
}));

// ---- Access history (FR8.2) ----
r.get('/profiles/:id/audit', guard('view', 'profile'), ownerOnly, wrap(async (req, res) => {
  res.json({ logs: await all('SELECT * FROM audit_logs WHERE profile_id=? ORDER BY id DESC LIMIT 300', [req.profile.id]) });
}));

export default r;
