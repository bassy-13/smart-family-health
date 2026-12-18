// Surgical Recovery (FR17-FR20): Post-Surgery Care Mode episodes inside the same profile.
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, requireRole } from '../lib/auth.js';
import { guard, guardRecord, accessFor, writeAudit } from '../lib/access.js';
import { bad, str, int, num, oneOf } from '../lib/util.js';
import { nowLocal, today, addDays, isTime, isLocalDateTime, normLocal } from '../lib/time.js';
import { ensureRehabSessions } from '../lib/scheduler.js';
import { evaluatePain } from '../lib/rules.js';
import { notifyEveryone } from '../lib/notify.js';

const r = Router();

r.get('/profiles/:id/episodes', guard('view', 'surgery'), wrap(async (req, res) => {
  res.json({ episodes: await all('SELECT e.*, u.name AS activated_by_name FROM surgery_episodes e LEFT JOIN users u ON u.id=e.activated_by WHERE e.profile_id=? ORDER BY e.id DESC', [req.profile.id]) });
}));

// FR17.1 – activate Post-Surgery Care Mode
r.post('/profiles/:id/episodes', requireRole('surgeon'), guard('manage', 'surgery'), wrap(async (req, res) => {
  if (await get("SELECT id FROM surgery_episodes WHERE profile_id=? AND status='active'", [req.profile.id])) bad('This patient already has an active recovery episode', 409);
  const e = await run(
    `INSERT INTO surgery_episodes (profile_id,procedure_name,milestones,target_days,pain_interval_hours,vitals_frequency_hours,pain_threshold,activated_by)
     VALUES (?,?,?,?,?,?,?,?)`,
    [req.profile.id, str(req.body.procedure_name, 'Surgical procedure', { max: 120 }), str(req.body.milestones, 'Expected milestones', { max: 500, required: false }),
      int(req.body.target_days ?? 30, 'Target recovery duration (days)', 1, 365), int(req.body.pain_interval_hours ?? 6, 'Pain evaluation interval (hours)', 1, 48),
      int(req.body.vitals_frequency_hours ?? 12, 'Vital sign frequency (hours)', 1, 72), int(req.body.pain_threshold ?? 7, 'Critical pain threshold', 1, 9), req.user.id]);
  await notifyEveryone(req.profile.id, 'surgery_mode', 'Post-Surgery Care Mode activated', `${req.profile.name}: ${req.body.procedure_name}`);
  res.status(201).json({ id: e.id });
}));

// loads an episode + checks the caller's access to its profile
async function loadEpisode(req, res, need = 'view') {
  const e = await guardRecord(req, res, 'surgery_episodes', need, 'surgery');
  return e;
}

// FR17.2 – configure monitoring parameters
r.put('/episodes/:id', requireRole('surgeon'), wrap(async (req, res) => {
  const e = await loadEpisode(req, res, 'manage'); if (!e) return;
  if (e.status !== 'active') bad('Episode is already completed', 409);
  await run('UPDATE surgery_episodes SET milestones=?, target_days=?, pain_interval_hours=?, vitals_frequency_hours=?, pain_threshold=? WHERE id=?',
    [str(req.body.milestones ?? e.milestones, 'Milestones', { max: 500, required: false }), int(req.body.target_days ?? e.target_days, 'Target days', 1, 365),
      int(req.body.pain_interval_hours ?? e.pain_interval_hours, 'Pain interval', 1, 48), int(req.body.vitals_frequency_hours ?? e.vitals_frequency_hours, 'Vitals frequency', 1, 72),
      int(req.body.pain_threshold ?? e.pain_threshold, 'Pain threshold', 1, 9), e.id]);
  res.json({ ok: true });
}));

// FR17.3 – complete the episode, keep all records, return to regular monitoring
r.post('/episodes/:id/complete', requireRole('surgeon'), wrap(async (req, res) => {
  const e = await loadEpisode(req, res, 'manage'); if (!e) return;
  if (e.status !== 'active') bad('Episode is already completed', 409);
  if (!req.body.criteria_met) bad('Confirm that the recovery completion criteria are met');
  const notes = str(req.body.completion_notes, 'Completion notes', { max: 500 });
  await run("UPDATE surgery_episodes SET status='completed', completed_at=datetime('now'), completion_notes=? WHERE id=?", [notes, e.id]);
  await run('UPDATE rehab_regimens SET active=0 WHERE episode_id=?', [e.id]);
  await notifyEveryone(e.profile_id, 'surgery_mode', 'Recovery completed', 'Post-Surgery Care Mode ended. Regular monitoring resumes; all recovery records are kept.');
  res.json({ ok: true });
}));

// FR18.1 – pain NRS 0-10, at rest or during movement
r.post('/episodes/:id/pain', wrap(async (req, res) => {
  const e = await loadEpisode(req, res, 'manage'); if (!e) return;
  if (e.status !== 'active') bad('Pain logging is only available during an active recovery episode', 409);
  const when = req.body.logged_at && isLocalDateTime(req.body.logged_at) ? normLocal(req.body.logged_at) : nowLocal();
  await run('INSERT INTO pain_logs (episode_id,profile_id,nrs,state,logged_at,logged_by) VALUES (?,?,?,?,?,?)',
    [e.id, e.profile_id, int(req.body.nrs, 'Pain score', 0, 10), oneOf(req.body.state, ['rest', 'movement'], 'State'), when, req.user.id]);
  const flag = await evaluatePain(e);   // FR18.3
  res.status(201).json({ ok: true, flag_raised: !!flag });
}));

// FR18.2 – pain scores against analgesic intake on one timeline
r.get('/episodes/:id/timeline', wrap(async (req, res) => {
  const e = await loadEpisode(req, res); if (!e) return;
  const pain = await all('SELECT nrs,state,logged_at FROM pain_logs WHERE episode_id=? ORDER BY logged_at', [e.id]);
  const analgesics = await all(
    `SELECT d.taken_at AS at, m.name, m.dosage FROM dose_logs d JOIN medications m ON m.id=d.medication_id
     WHERE d.profile_id=? AND m.is_analgesic=1 AND d.status='taken' AND d.taken_at IS NOT NULL ORDER BY d.taken_at`, [e.profile_id]);
  res.json({ episode: e, pain, analgesics });
}));

// FR19.1 – configure a rehabilitation regimen
r.post('/episodes/:id/rehab', requireRole('surgeon'), wrap(async (req, res) => {
  const e = await loadEpisode(req, res, 'manage'); if (!e) return;
  if (e.status !== 'active') bad('Episode is already completed', 409);
  const times = (Array.isArray(req.body.times) ? req.body.times : String(req.body.times || '').split(',')).map((t) => t.trim()).filter(Boolean);
  if (!times.length || !times.every(isTime)) bad('Enter session times as HH:MM');
  const rg = await run('INSERT INTO rehab_regimens (episode_id,profile_id,exercise,repetitions,times,configured_by) VALUES (?,?,?,?,?,?)',
    [e.id, e.profile_id, str(req.body.exercise, 'Exercise', { max: 100 }), int(req.body.repetitions, 'Repetitions', 1, 200), [...new Set(times)].sort().join(','), req.user.id]);
  await ensureRehabSessions(e.profile_id);
  res.status(201).json({ id: rg.id });
}));

// FR19.4 – 7-day rolling adherence: completed = 1, partially completed = 0.5, deferred/missed = 0
r.get('/episodes/:id/rehab', wrap(async (req, res) => {
  const e = await loadEpisode(req, res); if (!e) return;
  await ensureRehabSessions(e.profile_id);
  const regimens = await all('SELECT * FROM rehab_regimens WHERE episode_id=? ORDER BY id DESC', [e.id]);
  const sessions = await all(
    `SELECT s.*, g.exercise, g.repetitions FROM rehab_sessions s JOIN rehab_regimens g ON g.id=s.regimen_id
     WHERE g.episode_id=? ORDER BY s.scheduled_at DESC LIMIT 100`, [e.id]);
  const since = `${addDays(today(), -6)} 00:00`, now = nowLocal();
  const due = sessions.filter((s) => s.scheduled_at >= since && s.scheduled_at <= now);
  const score = due.reduce((a, s) => a + (s.status === 'completed' ? 1 : s.status === 'partial' ? 0.5 : 0), 0);
  res.json({ regimens, sessions, adherence: due.length ? Math.round((score / due.length) * 100) : null, sessions_counted: due.length });
}));

// FR19.3 – mark exercise; reason required unless completed
r.post('/rehab-sessions/:id/log', wrap(async (req, res) => {
  const s = await guardRecord(req, res, 'rehab_sessions', 'manage', 'surgery'); if (!s) return;
  const status = oneOf(req.body.status, ['completed', 'partial', 'deferred'], 'Status');
  const reason = str(req.body.reason, 'Reason', { max: 300, required: status !== 'completed' });
  await run('UPDATE rehab_sessions SET status=?, reason=?, logged_at=? WHERE id=?', [status, reason, nowLocal(), s.id]);
  res.json({ ok: true });
}));

// FR20 – home-nurse visit assessments (only assigned nurses may sign them: FR20.4)
r.get('/episodes/:id/visits', wrap(async (req, res) => {
  const e = await loadEpisode(req, res); if (!e) return;
  res.json({ visits: await all('SELECT * FROM home_visits WHERE episode_id=? ORDER BY visited_at DESC, id DESC', [e.id]) });
}));

r.post('/episodes/:id/visits', requireRole('nurse'), wrap(async (req, res) => {
  const e = await loadEpisode(req, res, 'manage'); if (!e) return;
  if (e.status !== 'active') bad('Visits can only be added to an active recovery episode', 409);
  const assigned = await get('SELECT id FROM staff_assignments WHERE profile_id=? AND staff_user_id=? AND active=1', [e.profile_id, req.user.id]);
  if (!assigned) { await writeAudit(req.user, e.profile_id, 'POST home visit', 'denied'); bad('Only the nurse assigned to this patient can sign a visit assessment', 403); }
  const opt = (k, a, b) => (req.body[k] === '' || req.body[k] == null ? null : num(req.body[k], k, a, b));
  await run(
    `INSERT INTO home_visits (episode_id,profile_id,nurse_id,nurse_name,mobility,dressing,systolic,diastolic,heart_rate,temperature,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [e.id, e.profile_id, req.user.id, req.user.name, oneOf(req.body.mobility, ['independent', 'assisted', 'bed_bound'], 'Mobility'),
      oneOf(req.body.dressing, ['clean_dry', 'needs_change', 'signs_of_infection'], 'Dressing condition'),
      opt('systolic', 50, 260), opt('diastolic', 30, 160), opt('heart_rate', 20, 250), opt('temperature', 30, 44), str(req.body.notes, 'Notes', { max: 600, required: false })]);
  res.status(201).json({ ok: true });
}));

export default r;
