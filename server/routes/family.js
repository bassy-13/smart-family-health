// Family Care (FR2 medications, FR4 appointments) and Elderly Monitoring (FR5 check-ins, FR6 activity).
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap } from '../lib/auth.js';
import { guard, guardRecord } from '../lib/access.js';
import { bad, str, int, oneOf } from '../lib/util.js';
import { today, nowLocal, nowFull, addDays, isTime, isDay, isLocalDateTime, normLocal } from '../lib/time.js';
import { ensureDoses } from '../lib/scheduler.js';
import { notify, notifyCaregivers } from '../lib/notify.js';

const r = Router();

/* ===================== MEDICATIONS (FR2.1 - FR2.3) ===================== */
function parseTimes(v) {
  const list = (Array.isArray(v) ? v : String(v || '').split(',')).map((t) => String(t).trim()).filter(Boolean);
  if (!list.length || list.length > 6) bad('Enter between 1 and 6 administration times (HH:MM)');
  if (!list.every(isTime)) bad('Times must be in HH:MM format, for example 08:00');
  return [...new Set(list)].sort().join(',');
}

r.get('/profiles/:id/medications', guard('view', 'medications'), wrap(async (req, res) => {
  await ensureDoses(req.profile.id);
  const meds = await all('SELECT * FROM medications WHERE profile_id=? AND active=1 ORDER BY name', [req.profile.id]);
  const day = today();
  const doses = await all(
    `SELECT d.*, m.name AS med_name, m.dosage FROM dose_logs d JOIN medications m ON m.id=d.medication_id
     WHERE d.profile_id=? AND d.scheduled_at>=? AND d.scheduled_at<=? ORDER BY d.scheduled_at`,
    [req.profile.id, `${addDays(day, -6)} 00:00`, `${day} 23:59`]);
  res.json({ medications: meds, doses, today: day, now: nowLocal() });
}));

r.post('/profiles/:id/medications', guard('manage', 'medications'), wrap(async (req, res) => {
  const name = str(req.body.name, 'Medication name', { max: 80 });
  const dosage = str(req.body.dosage, 'Dosage', { max: 60 });
  const times = parseTimes(req.body.times);
  const start = str(req.body.start_date || today(), 'Start date', { max: 10 });
  const end = str(req.body.end_date, 'End date', { max: 10, required: false });
  if (!isDay(start) || (end && (!isDay(end) || end < start))) bad('Enter valid dates; the end date cannot be before the start date');
  const win = int(req.body.reminder_window_min ?? 30, 'Reminder window (minutes)', 1, 240);
  const m = await run(
    'INSERT INTO medications (profile_id,name,dosage,times,start_date,end_date,reminder_window_min,is_analgesic,created_by) VALUES (?,?,?,?,?,?,?,?,?)',
    [req.profile.id, name, dosage, times, start, end, win, req.body.is_analgesic ? 1 : 0, req.user.id]);
  await ensureDoses(req.profile.id);
  res.status(201).json({ id: m.id });
}));

r.put('/medications/:id', wrap(async (req, res) => {
  const m = await guardRecord(req, res, 'medications', 'manage', 'medications');
  if (!m) return;
  const name = str(req.body.name, 'Medication name', { max: 80 });
  const dosage = str(req.body.dosage, 'Dosage', { max: 60 });
  const times = parseTimes(req.body.times);
  const win = int(req.body.reminder_window_min ?? m.reminder_window_min, 'Reminder window (minutes)', 1, 240);
  await run('UPDATE medications SET name=?, dosage=?, times=?, reminder_window_min=?, is_analgesic=? WHERE id=?',
    [name, dosage, times, win, req.body.is_analgesic ? 1 : 0, m.id]);
  // drop future un-actioned doses of the old schedule, then regenerate
  await run("DELETE FROM dose_logs WHERE medication_id=? AND status='pending' AND reminder_sent=0 AND scheduled_at>=?", [m.id, `${today()} 00:00`]);
  await ensureDoses(m.profile_id);
  res.json({ ok: true });
}));

r.delete('/medications/:id', wrap(async (req, res) => {
  const m = await guardRecord(req, res, 'medications', 'manage', 'medications');
  if (!m) return;
  await run('UPDATE medications SET active=0 WHERE id=?', [m.id]);
  await run("DELETE FROM dose_logs WHERE medication_id=? AND status='pending' AND scheduled_at>?", [m.id, nowLocal()]);
  res.json({ ok: true });
}));

// FR2.2 – mark a dose as taken
r.post('/doses/:id/taken', wrap(async (req, res) => {
  const d = await guardRecord(req, res, 'dose_logs', 'manage', 'medications');
  if (!d) return;
  if (d.status === 'taken') return res.json({ ok: true, already: true });
  await run("UPDATE dose_logs SET status='taken', taken_at=?, taken_by=? WHERE id=?", [nowFull(), req.user.id, d.id]);
  res.json({ ok: true });
}));

/* ===================== APPOINTMENTS (FR4) ===================== */
r.get('/doctors', wrap(async (req, res) => {
  res.json({
    doctors: await all(
      `SELECT u.id,u.name,u.role,o.name AS organization FROM users u LEFT JOIN organizations o ON o.id=u.org_id
       WHERE u.role IN ('doctor','surgeon') AND u.active=1 ORDER BY u.name`),
  });
}));

// available hourly slots for a doctor on a date (step 4 of the use case)
r.get('/doctors/:did/slots', wrap(async (req, res) => {
  const date = String(req.query.date || '');
  if (!isDay(date)) bad('Choose a valid date');
  const taken = await all(
    "SELECT scheduled_at FROM appointments WHERE doctor_user_id=? AND status='scheduled' AND scheduled_at LIKE ?", [Number(req.params.did), `${date}%`]);
  const busy = new Set(taken.map((t) => t.scheduled_at.slice(11)));
  const slots = [];
  for (let h = 9; h <= 16; h++) {
    const t = `${String(h).padStart(2, '0')}:00`;
    if (!busy.has(t) && `${date} ${t}` > nowLocal()) slots.push(t);
  }
  res.json({ slots });
}));

r.get('/profiles/:id/appointments', guard('view', 'appointments'), wrap(async (req, res) => {
  const upcomingOnly = req.query.filter === 'upcoming';
  const rows = await all(
    `SELECT a.*, u.name AS doctor_name FROM appointments a LEFT JOIN users u ON u.id=a.doctor_user_id
     WHERE a.profile_id=? ${upcomingOnly ? "AND a.status='scheduled' AND a.scheduled_at>=?" : ''}
     ORDER BY a.scheduled_at ${upcomingOnly ? 'ASC' : 'DESC'}`,
    upcomingOnly ? [req.profile.id, nowLocal()] : [req.profile.id]);
  res.json({ appointments: rows });
}));

async function checkSlot(doctorId, when, exceptId = 0) {
  if (!doctorId) return;
  const clash = await get(
    "SELECT id FROM appointments WHERE doctor_user_id=? AND scheduled_at=? AND status='scheduled' AND id<>?", [doctorId, when, exceptId]);
  if (clash) bad('The selected time is already booked. Please choose another time.', 409);   // alt. course, step 6
}

r.post('/profiles/:id/appointments', guard('manage', 'appointments'), wrap(async (req, res) => {
  if (!isLocalDateTime(req.body.scheduled_at)) bad('Choose a date and time');
  const when = normLocal(req.body.scheduled_at);
  if (when < nowLocal()) bad('Appointment time must be in the future');
  const purpose = str(req.body.purpose, 'Purpose', { max: 200 });
  const doctorId = req.body.doctor_user_id ? Number(req.body.doctor_user_id) : null;
  if (doctorId && !(await get("SELECT id FROM users WHERE id=? AND role IN ('doctor','surgeon') AND active=1", [doctorId]))) bad('Doctor not found', 404);
  await checkSlot(doctorId, when);
  const a = await run('INSERT INTO appointments (profile_id,doctor_user_id,scheduled_at,purpose,created_by) VALUES (?,?,?,?,?)',
    [req.profile.id, doctorId, when, purpose, req.user.id]);
  if (doctorId) await notify(doctorId, req.profile.id, 'appointment', 'New appointment', `${req.profile.name} — ${when} — ${purpose}`);
  res.status(201).json({ id: a.id });
}));

r.put('/appointments/:id', wrap(async (req, res) => {
  const a = await guardRecord(req, res, 'appointments', 'manage', 'appointments');
  if (!a) return;
  const status = oneOf(req.body.status || a.status, ['scheduled', 'cancelled', 'completed'], 'Status');
  const when = req.body.scheduled_at ? normLocal(req.body.scheduled_at) : a.scheduled_at;
  if (!isLocalDateTime(when)) bad('Choose a valid date and time');
  const purpose = str(req.body.purpose ?? a.purpose, 'Purpose', { max: 200 });
  if (status === 'scheduled') await checkSlot(a.doctor_user_id, when, a.id);
  await run('UPDATE appointments SET scheduled_at=?, purpose=?, status=? WHERE id=?', [when, purpose, status, a.id]);
  res.json({ ok: true });
}));

// FR4.3 – record attendance
r.post('/appointments/:id/attendance', wrap(async (req, res) => {
  const a = await guardRecord(req, res, 'appointments', 'manage', 'appointments');
  if (!a) return;
  const attendance = oneOf(req.body.attendance, ['attended', 'missed'], 'Attendance');
  await run("UPDATE appointments SET attendance=?, status='completed' WHERE id=?", [attendance, a.id]);
  res.json({ ok: true });
}));

/* ===================== DAILY CHECK-INS (FR5) ===================== */
r.get('/profiles/:id/checkins', guard('view', 'checkins'), wrap(async (req, res) => {
  const day = today();
  const history = await all('SELECT * FROM checkins WHERE profile_id=? ORDER BY day DESC LIMIT 60', [req.profile.id]);
  res.json({
    today: history.find((c) => c.day === day) || null, history,
    settings: { checkin_time: req.profile.checkin_time, checkin_window_min: req.profile.checkin_window_min },
  });
}));

r.post('/profiles/:id/checkins', guard('manage', 'checkins'), wrap(async (req, res) => {
  const status = oneOf(req.body.status, ['good', 'fair', 'poor'], 'Health status');
  const notes = str(req.body.notes, 'Notes', { max: 400, required: false });
  const day = today();
  if (await get('SELECT id FROM checkins WHERE profile_id=? AND day=?', [req.profile.id, day])) bad('Today\'s check-in was already submitted', 409);
  await run('INSERT INTO checkins (profile_id,day,status,notes,submitted_by) VALUES (?,?,?,?,?)', [req.profile.id, day, status, notes, req.user.id]);
  if (status === 'poor') await notifyCaregivers(req.profile.id, 'checkin_poor', `${req.profile.name} reported feeling poorly`, notes || 'Daily check-in: poor', 'normal', false);
  res.status(201).json({ ok: true });
}));

r.put('/profiles/:id/checkin-settings', guard('manage', 'checkins'), wrap(async (req, res) => {
  if (!isTime(req.body.checkin_time)) bad('Check-in time must be HH:MM');
  const win = int(req.body.checkin_window_min, 'Completion period (minutes)', 5, 720);
  await run('UPDATE profiles SET checkin_time=?, checkin_window_min=? WHERE id=?', [req.body.checkin_time, win, req.profile.id]);
  res.json({ ok: true });
}));

/* ===================== ACTIVITY (FR6) ===================== */
export async function ingestActivity(profile, { steps = 0, inactive_min = 0, fall_detected = 0, source = 'device', daily_summary = false, recorded_at }) {
  const when = recorded_at || nowLocal();
  const a = await run('INSERT INTO activity_data (profile_id,recorded_at,steps,inactive_min,fall_detected,source) VALUES (?,?,?,?,?,?)',
    [profile.id, when, steps, inactive_min, fall_detected ? 1 : 0, source]);
  // FR6.2: compare against the (default or caregiver-configured) detection criteria
  const reasons = [];
  if (fall_detected) reasons.push('Fall detected by the wearable device');
  if (inactive_min > profile.max_inactive_min) reasons.push(`Inactive for ${inactive_min} min (limit ${profile.max_inactive_min} min)`);
  if (daily_summary && steps < profile.min_daily_steps) reasons.push(`Only ${steps} steps today (minimum ${profile.min_daily_steps})`);
  for (const reason of reasons) {
    await run('INSERT INTO activity_alerts (profile_id,activity_id,reason,details) VALUES (?,?,?,?)',
      [profile.id, a.id, reason, JSON.stringify({ steps, inactive_min, fall_detected: !!fall_detected, recorded_at: when })]);
    await notifyCaregivers(profile.id, 'activity_alert', `Abnormal activity: ${profile.name}`, reason, 'high', true);
  }
  return { id: a.id, alerts: reasons };
}

r.get('/profiles/:id/activity', guard('view', 'activity'), wrap(async (req, res) => {
  const data = await all('SELECT * FROM activity_data WHERE profile_id=? ORDER BY recorded_at DESC LIMIT 100', [req.profile.id]);
  const alerts = await all('SELECT * FROM activity_alerts WHERE profile_id=? ORDER BY id DESC LIMIT 50', [req.profile.id]);
  res.json({
    data, alerts,
    criteria: { min_daily_steps: req.profile.min_daily_steps, max_inactive_min: req.profile.max_inactive_min },
  });
}));

r.post('/profiles/:id/activity', guard('manage', 'activity'), wrap(async (req, res) => {
  const out = await ingestActivity(req.profile, {
    steps: int(req.body.steps ?? 0, 'Steps', 0, 100000), inactive_min: int(req.body.inactive_min ?? 0, 'Inactive minutes', 0, 1440),
    fall_detected: !!req.body.fall_detected, source: 'manual', daily_summary: !!req.body.daily_summary,
  });
  res.status(201).json(out);
}));

r.put('/profiles/:id/activity-criteria', guard('manage', 'activity'), wrap(async (req, res) => {
  await run('UPDATE profiles SET min_daily_steps=?, max_inactive_min=? WHERE id=?',
    [int(req.body.min_daily_steps, 'Minimum daily steps', 0, 50000), int(req.body.max_inactive_min, 'Maximum inactivity (min)', 10, 1440), req.profile.id]);
  res.json({ ok: true });
}));

export default r;
