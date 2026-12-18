// Clinical Decision Support (FR9, FR10, FR12) + Clinical Analytics (FR11) + staff patient lists.
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, requireRole, CLINICIAN_ROLES, STAFF_ROLES } from '../lib/auth.js';
import { guard, accessibleProfiles, accessFor, writeAudit } from '../lib/access.js';
import { bad, str, oneOf } from '../lib/util.js';
import { nowLocal, isLocalDateTime, normLocal, isDay } from '../lib/time.js';
import { notify } from '../lib/notify.js';

const r = Router();

// Patients the signed-in staff member may open (grant + assignment rules are applied)
r.get('/staff/patients', requireRole(...STAFF_ROLES), wrap(async (req, res) => {
  const profiles = await accessibleProfiles(req.user);
  const out = [];
  for (const p of profiles) {
    const open = await get("SELECT COUNT(*) AS c FROM clinical_flags WHERE profile_id=? AND status IN ('new','follow_up')", [p.id]);
    const ep = await get("SELECT id,procedure_name FROM surgery_episodes WHERE profile_id=? AND status='active'", [p.id]);
    out.push({ id: p.id, name: p.name, dob: p.dob, kind: p.kind, access: p.access, scope: p.scope, open_flags: open.c, episode: ep });
  }
  res.json({ patients: out });
}));

// Flags visible to this clinician: only patients they may access (BR5); surgical flags go to surgeons only.
async function visibleFlags(user, filters = {}) {
  const ids = (await accessibleProfiles(user)).map((p) => p.id);
  if (!ids.length) return [];
  const where = [`f.profile_id IN (${ids.map(() => '?').join(',')})`]; const args = [...ids];
  if (user.role !== 'surgeon') where.push("f.audience='doctor'");
  if (filters.status) { where.push('f.status=?'); args.push(filters.status); }
  if (filters.priority) { where.push('f.priority=?'); args.push(filters.priority); }
  if (filters.profile_id) { where.push('f.profile_id=?'); args.push(Number(filters.profile_id)); }
  return all(
    `SELECT f.*, p.name AS patient_name FROM clinical_flags f JOIN profiles p ON p.id=f.profile_id
     WHERE ${where.join(' AND ')}
     ORDER BY CASE f.status WHEN 'new' THEN 0 WHEN 'follow_up' THEN 1 ELSE 2 END,
              CASE f.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, f.id DESC LIMIT 200`, args);
}

r.get('/clinical/flags', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const flags = await visibleFlags(req.user, req.query);
  for (const f of flags) await writeAudit(req.user, f.profile_id, 'GET clinical flag list');
  res.json({ flags: flags.map((f) => ({ ...f, details: undefined })) });
}));

async function loadFlag(req, res) {
  const f = await get('SELECT f.*, p.name AS patient_name FROM clinical_flags f JOIN profiles p ON p.id=f.profile_id WHERE f.id=?', [Number(req.params.id)]);
  if (!f) { res.status(404).json({ error: 'Flag not found' }); return null; }
  const a = await accessFor(req.user, f.profile_id);
  if (!a.level || (f.audience === 'surgeon' && req.user.role !== 'surgeon')) {
    await writeAudit(req.user, f.profile_id, 'GET clinical flag', 'denied');
    res.status(403).json({ error: 'You do not have permission to view this flag' }); return null;
  }
  return { f, level: a.level };
}

r.get('/clinical/flags/:id', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const x = await loadFlag(req, res); if (!x) return;
  await writeAudit(req.user, x.f.profile_id, 'GET clinical flag');
  res.json({
    flag: { ...x.f, details: JSON.parse(x.f.details || '{}') },
    reviews: await all('SELECT * FROM flag_reviews WHERE flag_id=? ORDER BY id DESC', [x.f.id]),
    tasks: await all('SELECT * FROM followup_tasks WHERE flag_id=? ORDER BY id DESC', [x.f.id]),
  });
}));

// FR10.1/10.2 + FR12.1/12.2: review decision + notes, recorded in the decision history
r.post('/clinical/flags/:id/review', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const x = await loadFlag(req, res); if (!x) return;
  const decision = oneOf(req.body.decision, ['reviewed', 'follow_up', 'no_action'], 'Decision');
  const notes = str(req.body.notes, 'Review notes', { max: 800, required: false });
  const rationale = str(req.body.rationale, 'Clinical rationale', { max: 500 });
  await run('INSERT INTO flag_reviews (flag_id,clinician_id,clinician_name,decision,notes,rationale) VALUES (?,?,?,?,?,?)',
    [x.f.id, req.user.id, req.user.name, decision, notes, rationale]);
  await run("UPDATE clinical_flags SET status=?, pending_action=?, updated_at=datetime('now') WHERE id=?",
    [decision, decision === 'follow_up' ? (x.f.pending_action || 'Follow-up required') : null, x.f.id]);
  await writeAudit(req.user, x.f.profile_id, `REVIEW flag #${x.f.id} -> ${decision}`);
  res.json({ ok: true });
}));

// FR10.3 – convert flag to follow-up task
r.post('/clinical/flags/:id/tasks', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const x = await loadFlag(req, res); if (!x) return;
  const title = str(req.body.title, 'Task', { max: 150 });
  const due = str(req.body.due_date, 'Due date', { max: 10, required: false });
  if (due && !isDay(due)) bad('Enter a valid due date');
  await run('INSERT INTO followup_tasks (flag_id,profile_id,title,due_date,created_by) VALUES (?,?,?,?,?)', [x.f.id, x.f.profile_id, title, due, req.user.id]);
  await run("UPDATE clinical_flags SET status='follow_up', pending_action=?, updated_at=datetime('now') WHERE id=?", [title, x.f.id]);
  res.status(201).json({ ok: true });
}));

// FR10.4 – expedited appointment straight from the flag
r.post('/clinical/flags/:id/expedite', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const x = await loadFlag(req, res); if (!x) return;
  if (x.level !== 'manage' && x.level !== 'owner') bad('You need "manage" access to schedule for this patient', 403);
  if (!isLocalDateTime(req.body.scheduled_at)) bad('Choose a date and time');
  const when = normLocal(req.body.scheduled_at);
  if (when < nowLocal()) bad('Appointment time must be in the future');
  if (await get("SELECT id FROM appointments WHERE doctor_user_id=? AND scheduled_at=? AND status='scheduled'", [req.user.id, when])) bad('You already have an appointment at this time', 409);
  await run("INSERT INTO appointments (profile_id,doctor_user_id,scheduled_at,purpose,expedited,created_by) VALUES (?,?,?,?,1,?)",
    [x.f.profile_id, req.user.id, when, `Expedited follow-up: ${x.f.reason}`.slice(0, 200), req.user.id]);
  await run("UPDATE clinical_flags SET status='follow_up', pending_action=?, updated_at=datetime('now') WHERE id=?", [`Expedited appointment on ${when}`, x.f.id]);
  const p = await get('SELECT owner_user_id, guardian_user_id FROM profiles WHERE id=?', [x.f.profile_id]);
  await notify(p.owner_user_id || p.guardian_user_id, x.f.profile_id, 'appointment', 'Expedited appointment scheduled', `${req.user.name} scheduled a follow-up on ${when}`, 'high');
  res.status(201).json({ ok: true });
}));

// FR12.3 – decision history of generated flags
r.get('/clinical/history', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const flags = await visibleFlags(req.user);
  if (!flags.length) return res.json({ history: [] });
  const ids = flags.map((f) => f.id);
  const rows = await all(
    `SELECT r.*, f.reason, f.priority, f.rule_code, p.name AS patient_name FROM flag_reviews r
     JOIN clinical_flags f ON f.id=r.flag_id JOIN profiles p ON p.id=f.profile_id
     WHERE r.flag_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.id DESC LIMIT 300`, ids);
  res.json({ history: rows });
}));

// doctor's own upcoming appointments
r.get('/clinical/appointments', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const ids = new Set((await accessibleProfiles(req.user)).map((p) => p.id));
  const rows = await all(
    `SELECT a.*, p.name AS patient_name FROM appointments a JOIN profiles p ON p.id=a.profile_id
     WHERE a.doctor_user_id=? AND a.status='scheduled' AND a.scheduled_at>=? ORDER BY a.scheduled_at`, [req.user.id, nowLocal()]);
  res.json({ appointments: rows.filter((a) => ids.has(a.profile_id)) });
}));

// FR11 – trend dashboard data (measurements per type + flag markers in the date range)
r.get('/profiles/:id/trends', requireRole(...CLINICIAN_ROLES), guard('view', 'vitals'), wrap(async (req, res) => {
  const from = isDay(req.query.from) ? req.query.from : '2000-01-01';
  const to = isDay(req.query.to) ? req.query.to : '2999-12-31';
  const rows = await all(
    'SELECT type,value,unit,recorded_at FROM measurements WHERE profile_id=? AND recorded_at>=? AND recorded_at<=? ORDER BY recorded_at',
    [req.profile.id, `${from} 00:00`, `${to} 23:59`]);
  const symptoms = await all('SELECT description,severity,occurred_at FROM symptoms WHERE profile_id=? AND occurred_at>=? AND occurred_at<=? ORDER BY occurred_at',
    [req.profile.id, `${from} 00:00`, `${to} 23:59`]);
  const flags = await all(
    `SELECT id,rule_code,priority,reason,created_at FROM clinical_flags WHERE profile_id=? AND created_at>=? AND created_at<=?
     ${req.user.role === 'surgeon' ? '' : "AND audience='doctor'"} ORDER BY created_at`, [req.profile.id, `${from} 00:00:00`, `${to} 23:59:59`]);
  const series = {};
  for (const m of rows) (series[m.type] ||= []).push({ x: m.recorded_at, y: m.value });
  res.json({
    series, symptoms, flags, empty: rows.length === 0,
    message: rows.length === 0 ? 'No historical measurements are available for the selected date range.' : null,
  });
}));

export default r;
