// Health records: symptoms (FR14), vitals, wounds (FR3), documents (FR13), care plan (FR15, FR16), devices (FR21).
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap, requireRole, CLINICIAN_ROLES } from '../lib/auth.js';
import { guard, guardRecord } from '../lib/access.js';
import { bad, str, int, num, oneOf } from '../lib/util.js';
import { today, nowLocal, nowFull, isDay, isLocalDateTime, normLocal } from '../lib/time.js';
import { evaluateMeasurement, evaluateSymptom } from '../lib/rules.js';
import { notify, notifyCaregivers } from '../lib/notify.js';
import { ingestActivity } from './family.js';

const r = Router();

/* ===================== SYMPTOMS (FR14) ===================== */
r.get('/profiles/:id/symptoms', guard('view', 'symptoms'), wrap(async (req, res) => {
  const { from, to, q } = req.query;
  const where = ['profile_id=?']; const args = [req.profile.id];
  if (from && isDay(from)) { where.push('occurred_at>=?'); args.push(`${from} 00:00`); }
  if (to && isDay(to)) { where.push('occurred_at<=?'); args.push(`${to} 23:59`); }
  if (q) { where.push('description LIKE ?'); args.push(`%${String(q).slice(0, 60)}%`); }
  res.json({ symptoms: await all(`SELECT * FROM symptoms WHERE ${where.join(' AND ')} ORDER BY occurred_at DESC LIMIT 200`, args) });
}));

r.post('/profiles/:id/symptoms', guard('manage', 'symptoms'), wrap(async (req, res) => {
  const description = str(req.body.description, 'Symptom', { max: 150 });
  const severity = int(req.body.severity, 'Severity', 1, 10);
  const when = req.body.occurred_at && isLocalDateTime(req.body.occurred_at) ? normLocal(req.body.occurred_at) : nowLocal();
  if (when > nowLocal()) bad('The symptom time cannot be in the future');
  const notes = str(req.body.notes, 'Notes', { max: 500, required: false });
  const s = await run('INSERT INTO symptoms (profile_id,description,severity,occurred_at,notes,recorded_by) VALUES (?,?,?,?,?,?)',
    [req.profile.id, description, severity, when, notes, req.user.id]);
  await evaluateSymptom(req.profile.id, description, severity, when);
  res.status(201).json({ id: s.id });
}));

// FR14.2 – add a note about a change in the symptom
r.post('/symptoms/:id/notes', wrap(async (req, res) => {
  const s = await guardRecord(req, res, 'symptoms', 'manage', 'symptoms');
  if (!s) return;
  const note = str(req.body.note, 'Note', { max: 300 });
  const merged = `${s.notes ? s.notes + '\n' : ''}[${nowLocal()}] ${note}`;
  await run('UPDATE symptoms SET notes=? WHERE id=?', [merged, s.id]);
  res.json({ ok: true });
}));

/* ===================== VITAL MEASUREMENTS ===================== */
const LIMITS = {
  systolic: [50, 260, 'mmHg'], diastolic: [30, 160, 'mmHg'], heart_rate: [20, 250, 'bpm'],
  temperature: [30, 44, '°C'], spo2: [50, 100, '%'], weight: [1, 400, 'kg'],
};
export async function insertMeasurement(profileId, type, value, { when, source = 'manual', deviceId = null, by = null } = {}) {
  const [min, max, unit] = LIMITS[type];
  num(value, type, min, max);                                  // validate before saving (NFR6)
  const at = when || nowLocal();
  const m = await run('INSERT INTO measurements (profile_id,device_id,type,value,unit,recorded_at,source,recorded_by) VALUES (?,?,?,?,?,?,?,?)',
    [profileId, deviceId, type, Number(value), unit, at, source, by]);
  await evaluateMeasurement(profileId, type, Number(value), at);
  return m.id;
}

r.get('/profiles/:id/measurements', guard('view', 'vitals'), wrap(async (req, res) => {
  const where = ['profile_id=?']; const args = [req.profile.id];
  if (req.query.type && LIMITS[req.query.type]) { where.push('type=?'); args.push(req.query.type); }
  if (req.query.from && isDay(req.query.from)) { where.push('recorded_at>=?'); args.push(`${req.query.from} 00:00`); }
  if (req.query.to && isDay(req.query.to)) { where.push('recorded_at<=?'); args.push(`${req.query.to} 23:59`); }
  res.json({ measurements: await all(`SELECT * FROM measurements WHERE ${where.join(' AND ')} ORDER BY recorded_at DESC, id DESC LIMIT 300`, args) });
}));

r.post('/profiles/:id/measurements', guard('manage', 'vitals'), wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  if (!items.length || items.length > 6) bad('Send between 1 and 6 measurements');
  const ids = [];
  for (const it of items) {
    oneOf(it.type, Object.keys(LIMITS), 'Measurement type');
    const when = it.recorded_at && isLocalDateTime(it.recorded_at) ? normLocal(it.recorded_at) : nowLocal();
    ids.push(await insertMeasurement(req.profile.id, it.type, it.value, { when, by: req.user.id }));
  }
  res.status(201).json({ ids });
}));

/* ===================== WOUNDS (FR3) ===================== */
r.get('/profiles/:id/wounds', guard('view', 'wounds'), wrap(async (req, res) => {
  res.json({
    wounds: await all(
      `SELECT w.*, (SELECT COUNT(*) FROM wound_photos p WHERE p.wound_id=w.id) AS photo_count,
       (SELECT MAX(taken_on) FROM wound_photos p WHERE p.wound_id=w.id) AS last_photo_on
       FROM wounds w WHERE w.profile_id=? ORDER BY w.injury_date DESC`, [req.profile.id]),
  });
}));

r.post('/profiles/:id/wounds', guard('manage', 'wounds'), wrap(async (req, res) => {
  const type = str(req.body.injury_type, 'Injury type', { max: 80 });
  const date = str(req.body.injury_date, 'Injury date', { max: 10 });
  if (!isDay(date) || date > today()) bad('Enter a valid injury date that is not in the future');
  const w = await run('INSERT INTO wounds (profile_id,injury_type,injury_date,observations,created_by) VALUES (?,?,?,?,?)',
    [req.profile.id, type, date, str(req.body.observations, 'Observations', { max: 600, required: false }), req.user.id]);
  res.status(201).json({ id: w.id });
}));

// chronological documentation timeline of one wound (FR3.3)
r.get('/wounds/:id', wrap(async (req, res) => {
  const w = await guardRecord(req, res, 'wounds', 'view', 'wounds');
  if (!w) return;
  const photos = await all(
    `SELECT p.id,p.image_data,p.taken_on,p.note,p.created_at,u.name AS uploaded_by_name FROM wound_photos p
     LEFT JOIN users u ON u.id=p.uploaded_by WHERE p.wound_id=? ORDER BY p.taken_on ASC, p.id ASC`, [w.id]);
  res.json({ wound: w, photos });
}));

r.post('/wounds/:id/photos', wrap(async (req, res) => {
  const w = await guardRecord(req, res, 'wounds', 'manage', 'wounds');
  if (!w) return;
  const img = String(req.body.image_data || '');
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(img)) bad('Upload a JPEG, PNG or WebP image');
  if (img.length > 2_000_000) bad('Image is too large (max about 1.4 MB)', 413);
  const taken = str(req.body.taken_on || today(), 'Date', { max: 10 });
  if (!isDay(taken) || taken > today()) bad('Enter a valid photo date that is not in the future');
  const p = await run('INSERT INTO wound_photos (wound_id,image_data,taken_on,note,uploaded_by) VALUES (?,?,?,?,?)',
    [w.id, img, taken, str(req.body.note, 'Note', { max: 300, required: false }), req.user.id]);
  res.status(201).json({ id: p.id });
}));

/* ===================== MEDICAL DOCUMENTS (FR13) ===================== */
const DOC_TYPES = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' };
const MAX_DOC_BYTES = Number(process.env.MAX_DOC_BYTES || 2 * 1024 * 1024);

r.get('/profiles/:id/documents', guard('view', 'documents'), wrap(async (req, res) => {
  const where = ['profile_id=?']; const args = [req.profile.id];
  if (req.query.category && ['laboratory', 'imaging', 'report'].includes(req.query.category)) { where.push('category=?'); args.push(req.query.category); }
  if (req.query.q) { where.push('(title LIKE ? OR filename LIKE ?)'); const q = `%${String(req.query.q).slice(0, 60)}%`; args.push(q, q); }
  res.json({
    documents: await all(
      `SELECT d.id,d.category,d.title,d.filename,d.mime,d.size,d.uploaded_at,u.name AS uploaded_by_name
       FROM documents d LEFT JOIN users u ON u.id=d.uploaded_by WHERE ${where.join(' AND ').replace(/profile_id/g, 'd.profile_id').replace(/category/g, 'd.category').replace(/title/g, 'd.title').replace(/filename/g, 'd.filename')}
       ORDER BY d.uploaded_at DESC, d.id DESC`, args),
    limits: { max_bytes: MAX_DOC_BYTES, types: Object.values(DOC_TYPES) },
  });
}));

r.post('/profiles/:id/documents', guard('manage', 'documents'), wrap(async (req, res) => {
  const category = oneOf(req.body.category, ['laboratory', 'imaging', 'report'], 'Category');
  const title = str(req.body.title, 'Title', { max: 120 });
  const filename = str(req.body.filename, 'File name', { max: 120 }).replace(/[^\w.\- ]/g, '_');
  const mime = String(req.body.mime || '');
  if (!DOC_TYPES[mime]) bad('Unsupported file format. Allowed: PDF, PNG, JPG.');             // FR13.5
  const b64 = String(req.body.content || '').replace(/^data:[^,]*,/, '');
  const size = Math.floor((b64.length * 3) / 4);
  if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) bad('File content is missing or invalid');
  if (size > MAX_DOC_BYTES) bad(`File is too large. Maximum size is ${(MAX_DOC_BYTES / 1048576).toFixed(0)} MB.`, 413);  // FR13.5
  const d = await run('INSERT INTO documents (profile_id,category,title,filename,mime,size,content,uploaded_by) VALUES (?,?,?,?,?,?,?,?)',
    [req.profile.id, category, title, filename, mime, size, b64, req.user.id]);
  res.status(201).json({ id: d.id });
}));

r.get('/documents/:id/download', wrap(async (req, res) => {
  const d = await guardRecord(req, res, 'documents', 'view', 'documents');
  if (!d) return;
  res.setHeader('Content-Type', d.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/"/g, '')}"`);
  res.send(Buffer.from(d.content, 'base64'));
}));

/* ===================== CARE PLAN (FR15, FR16) ===================== */
r.get('/profiles/:id/instructions', guard('view', 'care'), wrap(async (req, res) => {
  const all_ = req.query.all === '1' && CLINICIAN_ROLES.includes(req.user.role);
  res.json({
    instructions: await all(
      `SELECT i.*, u.name AS issued_by_name FROM care_instructions i LEFT JOIN users u ON u.id=i.issued_by
       WHERE i.profile_id=? ${all_ ? '' : 'AND i.active=1'} ORDER BY i.active DESC, i.updated_at DESC`, [req.profile.id]),
  });
}));

r.post('/profiles/:id/instructions', requireRole(...CLINICIAN_ROLES), guard('manage', 'care'), wrap(async (req, res) => {
  const i = await run('INSERT INTO care_instructions (profile_id,title,description,health_condition,issued_on,issued_by) VALUES (?,?,?,?,?,?)',
    [req.profile.id, str(req.body.title, 'Title', { max: 100 }), str(req.body.description, 'Description', { max: 1500 }),
      str(req.body.health_condition, 'Health condition', { max: 100, required: false }), today(), req.user.id]);
  await notify(req.profile.owner_user_id || req.profile.guardian_user_id, req.profile.id, 'care_instruction', 'New care instruction', req.body.title);
  res.status(201).json({ id: i.id });
}));

r.put('/instructions/:id', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const i = await guardRecord(req, res, 'care_instructions', 'manage', 'care');
  if (!i) return;
  const active = req.body.active === false || req.body.active === 0 ? 0 : 1;
  await run("UPDATE care_instructions SET title=?, description=?, health_condition=?, active=?, version=version+1, updated_at=datetime('now') WHERE id=?",
    [str(req.body.title ?? i.title, 'Title', { max: 100 }), str(req.body.description ?? i.description, 'Description', { max: 1500 }),
      str(req.body.health_condition ?? i.health_condition, 'Health condition', { max: 100, required: false }), active, i.id]);
  res.json({ ok: true });
}));

// Evaluate a target against recorded data (FR16.2) -> percent + achieved
async function evaluateTarget(t) {
  let current = t.current_value;
  if (t.kind === 'vital' && t.metric) {
    const m = await get('SELECT value FROM measurements WHERE profile_id=? AND type=? ORDER BY recorded_at DESC, id DESC LIMIT 1', [t.profile_id, t.metric]);
    current = m ? m.value : null;
  }
  if (current === null || current === undefined) return { ...t, current: null, percent: 0, achieved: false };
  const achieved = t.comparator === 'lte' ? current <= t.target_value : current >= t.target_value;
  let percent = t.comparator === 'gte' ? (current / t.target_value) * 100 : (t.target_value / Math.max(current, 0.0001)) * 100;
  percent = Math.max(0, Math.min(100, Math.round(percent)));
  return { ...t, current, percent: achieved ? 100 : percent, achieved };
}

r.get('/profiles/:id/targets', guard('view', 'care'), wrap(async (req, res) => {
  const rows = await all(`SELECT * FROM care_targets WHERE profile_id=? ${req.query.archived === '1' ? '' : 'AND archived=0'} ORDER BY id DESC`, [req.profile.id]);
  res.json({ targets: await Promise.all(rows.map(evaluateTarget)) });
}));

r.post('/profiles/:id/targets', requireRole(...CLINICIAN_ROLES), guard('manage', 'care'), wrap(async (req, res) => {
  const kind = oneOf(req.body.kind, ['vital', 'exercise', 'lifestyle'], 'Target type');
  const metric = kind === 'vital' ? oneOf(req.body.metric, ['systolic', 'diastolic', 'heart_rate', 'temperature', 'spo2', 'weight'], 'Measurement') : null;
  const t = await run('INSERT INTO care_targets (profile_id,kind,title,metric,comparator,target_value,unit,created_by) VALUES (?,?,?,?,?,?,?,?)',
    [req.profile.id, kind, str(req.body.title, 'Title', { max: 100 }), metric, oneOf(req.body.comparator || 'lte', ['lte', 'gte'], 'Comparison'),
      num(req.body.target_value, 'Target value', 0, 100000), str(req.body.unit, 'Unit', { max: 20, required: false }), req.user.id]);
  res.status(201).json({ id: t.id });
}));

r.put('/targets/:id', requireRole(...CLINICIAN_ROLES), wrap(async (req, res) => {
  const t = await guardRecord(req, res, 'care_targets', 'manage', 'care');
  if (!t) return;
  await run('UPDATE care_targets SET title=?, target_value=?, archived=? WHERE id=?',
    [str(req.body.title ?? t.title, 'Title', { max: 100 }), num(req.body.target_value ?? t.target_value, 'Target value', 0, 100000), req.body.archived ? 1 : 0, t.id]);
  res.json({ ok: true });
}));

// patients/caregivers log progress for exercise & lifestyle targets
r.post('/targets/:id/progress', wrap(async (req, res) => {
  const t = await guardRecord(req, res, 'care_targets', 'manage', 'care');
  if (!t) return;
  if (t.kind === 'vital') bad('Vital targets are evaluated automatically from measurements');
  await run('UPDATE care_targets SET current_value=? WHERE id=?', [num(req.body.current_value, 'Progress', 0, 100000), t.id]);
  res.json({ ok: true });
}));

/* ===================== CONNECTED DEVICES (FR21) ===================== */
const SUPPORTED = [
  { type: 'smartwatch', name: 'FitBand Smartwatch' }, { type: 'bp_monitor', name: 'OmniCuff Blood Pressure Monitor' },
  { type: 'thermometer', name: 'ThermoSense Thermometer' }, { type: 'hr_monitor', name: 'PulseStrap Heart-Rate Monitor' },
  { type: 'oximeter', name: 'OxiClip Pulse Oximeter' }, { type: 'fall_pendant', name: 'SafeFall Fall-Detection Pendant' },
];

r.get('/devices/supported', (req, res) => res.json({ devices: SUPPORTED }));

r.get('/profiles/:id/devices', guard('view', 'devices'), wrap(async (req, res) => {
  res.json({ devices: await all('SELECT * FROM devices WHERE profile_id=? ORDER BY id DESC', [req.profile.id]) });
}));

// FR21.1 – pair a supported device (the Bluetooth search is simulated)
r.post('/profiles/:id/devices', guard('manage', 'devices'), wrap(async (req, res) => {
  const dev = SUPPORTED.find((d) => d.type === req.body.type);
  if (!dev) bad('This device is not supported');
  if (await get("SELECT id FROM devices WHERE profile_id=? AND type=? AND status<>'disconnected'", [req.profile.id, dev.type])) bad('A device of this type is already paired', 409);
  const d = await run("INSERT INTO devices (profile_id,name,type,status,last_sync,paired_by) VALUES (?,?,?,'connected',?,?)",
    [req.profile.id, dev.name, dev.type, nowFull(), req.user.id]);
  res.status(201).json({ id: d.id });
}));

r.post('/devices/:id/disconnect', wrap(async (req, res) => {
  const d = await guardRecord(req, res, 'devices', 'manage', 'devices');
  if (!d) return;
  await run("UPDATE devices SET status='disconnected' WHERE id=?", [d.id]);
  res.json({ ok: true });
}));
r.post('/devices/:id/reconnect', wrap(async (req, res) => {
  const d = await guardRecord(req, res, 'devices', 'manage', 'devices');
  if (!d) return;
  await run("UPDATE devices SET status='connected', last_error=NULL, last_sync=? WHERE id=?", [nowFull(), d.id]);
  res.json({ ok: true });
}));

// Stand-in for the wearable/IoT gateway (IDeviceGW): lets you generate a reading, a lost connection or an import error.
r.post('/devices/:id/simulate', wrap(async (req, res) => {
  const d = await guardRecord(req, res, 'devices', 'manage', 'devices');
  if (!d) return;
  const mode = oneOf(req.body.mode, ['reading', 'connection_lost', 'import_error'], 'Mode');
  const profile = await get('SELECT * FROM profiles WHERE id=?', [d.profile_id]);
  if (mode !== 'reading') {
    const msg = mode === 'connection_lost' ? 'Bluetooth connection lost' : 'Measurement import failed (corrupted payload)';
    await run('UPDATE devices SET status=?, last_error=? WHERE id=?', [mode === 'connection_lost' ? 'disconnected' : 'error', msg, d.id]);
    const text = `${d.name}: ${msg}. Last successful sync: ${d.last_sync || 'never'}`;
    await notifyCaregivers(d.profile_id, 'device_issue', `Device problem: ${profile.name}`, text, 'normal', false);   // FR21.4
    await notify(profile.owner_user_id, d.profile_id, 'device_issue', `Device problem`, text);
    return res.json({ ok: true, status: mode === 'connection_lost' ? 'disconnected' : 'error' });
  }
  if (d.status !== 'connected') bad('Device is not connected. Reconnect it first.', 409);
  const abn = !!req.body.abnormal;
  const rnd = (a, b, dp = 0) => Number((a + Math.random() * (b - a)).toFixed(dp));
  const ctx = { when: nowLocal(), source: 'device', deviceId: d.id, by: req.user.id };
  const imported = [];
  const add = async (type, v) => { await insertMeasurement(d.profile_id, type, v, ctx); imported.push({ type, value: v }); };
  if (d.type === 'bp_monitor') { await add('systolic', abn ? rnd(165, 185) : rnd(112, 128)); await add('diastolic', abn ? rnd(100, 110) : rnd(70, 84)); }
  else if (d.type === 'thermometer') await add('temperature', abn ? rnd(38.6, 39.6, 1) : rnd(36.4, 37.1, 1));
  else if (d.type === 'hr_monitor') await add('heart_rate', abn ? rnd(125, 150) : rnd(62, 82));
  else if (d.type === 'oximeter') await add('spo2', abn ? rnd(86, 91) : rnd(96, 99));
  else if (d.type === 'smartwatch') { await add('heart_rate', abn ? rnd(125, 150) : rnd(62, 82)); await add('spo2', abn ? rnd(86, 91) : rnd(96, 99)); }
  else if (d.type === 'fall_pendant') {
    const out = await ingestActivity(profile, { steps: 0, inactive_min: abn ? 0 : 5, fall_detected: abn, source: 'device' });
    imported.push({ type: 'activity', value: abn ? 'FALL' : 'normal', alerts: out.alerts });
  }
  await run('UPDATE devices SET last_sync=?, last_error=NULL WHERE id=?', [nowFull(), d.id]);
  res.json({ ok: true, imported });
}));

export default r;
