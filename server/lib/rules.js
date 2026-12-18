// Clinical Decision Support rule engine (FR9, FR18.3).
// "AI" here = predefined, transparent review criteria. Flags are only ever shown to clinicians (BR5),
// never as a diagnosis: they say WHY (reason), HOW URGENT (priority) and WHICH CRITERION matched.
import { all, get, run } from '../db.js';
import { notifyAssignedClinicians } from './notify.js';

const FLAG_WINDOW_HOURS = Number(process.env.FLAG_WINDOW_HOURS || 24);

// bands are ordered from most to least severe; the first matching band wins
const RULES = {
  systolic: [
    { code: 'BP_SYS_HIGH', priority: 'high', test: (v) => v >= 160, criterion: 'Systolic blood pressure ≥ 160 mmHg' },
    { code: 'BP_SYS_ELEV', priority: 'medium', test: (v) => v >= 140, criterion: 'Systolic blood pressure ≥ 140 mmHg' },
  ],
  diastolic: [
    { code: 'BP_DIA_HIGH', priority: 'high', test: (v) => v >= 100, criterion: 'Diastolic blood pressure ≥ 100 mmHg' },
    { code: 'BP_DIA_ELEV', priority: 'medium', test: (v) => v >= 90, criterion: 'Diastolic blood pressure ≥ 90 mmHg' },
  ],
  temperature: [
    { code: 'TEMP_HIGH', priority: 'high', test: (v) => v >= 38.5, criterion: 'Body temperature ≥ 38.5 °C' },
    { code: 'TEMP_MILD', priority: 'medium', test: (v) => v >= 37.8, criterion: 'Body temperature ≥ 37.8 °C' },
  ],
  heart_rate: [
    { code: 'HR_HIGH', priority: 'high', test: (v) => v > 120, criterion: 'Heart rate > 120 bpm' },
    { code: 'HR_LOW', priority: 'high', test: (v) => v < 45, criterion: 'Heart rate < 45 bpm' },
    { code: 'HR_ELEV', priority: 'medium', test: (v) => v > 100, criterion: 'Heart rate > 100 bpm' },
  ],
  spo2: [
    { code: 'SPO2_LOW', priority: 'high', test: (v) => v < 92, criterion: 'Oxygen saturation < 92 %' },
    { code: 'SPO2_BORDER', priority: 'medium', test: (v) => v < 95, criterion: 'Oxygen saturation < 95 %' },
  ],
};
const LABEL = { systolic: 'Systolic BP', diastolic: 'Diastolic BP', temperature: 'Temperature', heart_rate: 'Heart rate', spo2: 'SpO₂' };

// FR9.6: no duplicate ACTIVE flag for the same patient + rule inside the review window
export async function createFlag(profileId, { code, reason, criterion, priority, audience = 'doctor', details }) {
  const dup = await get(
    `SELECT id FROM clinical_flags WHERE profile_id=? AND rule_code=? AND status IN ('new','follow_up')
     AND created_at > datetime('now', ?)`, [profileId, code, `-${FLAG_WINDOW_HOURS} hours`]);
  if (dup) return null;
  const r = await run(
    `INSERT INTO clinical_flags (profile_id,rule_code,reason,criterion,priority,audience,details) VALUES (?,?,?,?,?,?,?)`,
    [profileId, code, reason, criterion, priority, audience, JSON.stringify(details || {})]);
  const p = await get('SELECT name FROM profiles WHERE id=?', [profileId]);
  await notifyAssignedClinicians(profileId, 'clinical_flag', `Clinical review flag (${priority}): ${p?.name}`, reason,
    priority === 'high' ? 'high' : 'normal', audience === 'surgeon' ? ['surgeon'] : ['doctor', 'surgeon']);
  return r.id;
}

const recent = (profileId, type, n = 5) => all(
  'SELECT value,unit,recorded_at FROM measurements WHERE profile_id=? AND type=? ORDER BY recorded_at DESC, id DESC LIMIT ?',
  [profileId, type, n]);
const recentSymptoms = (profileId) => all(
  'SELECT description,severity,occurred_at FROM symptoms WHERE profile_id=? ORDER BY occurred_at DESC LIMIT 3', [profileId]);

// Called after every new measurement (manual or from a device).
export async function evaluateMeasurement(profileId, type, value, recordedAt) {
  const created = [];
  const band = (RULES[type] || []).find((b) => b.test(value));
  if (band) {
    const unit = type === 'temperature' ? '°C' : type === 'spo2' ? '%' : type === 'heart_rate' ? 'bpm' : 'mmHg';
    const id = await createFlag(profileId, {
      code: band.code, priority: band.priority, criterion: band.criterion,
      reason: `${LABEL[type]} of ${value} ${unit} recorded on ${recordedAt}`,
      details: { trigger: { type, value, recorded_at: recordedAt }, history: await recent(profileId, type), symptoms: await recentSymptoms(profileId) },
    });
    if (id) created.push(id);
  }
  // Historical-context rule: systolic average of last 3 readings vs previous 3 readings
  if (type === 'systolic') {
    const h = await recent(profileId, 'systolic', 6);
    if (h.length === 6) {
      const avg = (a) => a.reduce((s, x) => s + x.value, 0) / a.length;
      const rise = avg(h.slice(0, 3)) - avg(h.slice(3));
      if (rise >= 20) {
        const id = await createFlag(profileId, {
          code: 'BP_TREND_RISE', priority: 'medium', criterion: 'Average systolic BP rose ≥ 20 mmHg versus the previous 3 readings',
          reason: `Systolic BP trend rising by ${rise.toFixed(0)} mmHg`, details: { history: h, symptoms: await recentSymptoms(profileId) },
        });
        if (id) created.push(id);
      }
    }
  }
  return created;
}

export async function evaluateSymptom(profileId, description, severity, when) {
  if (severity < 8) return null;
  return createFlag(profileId, {
    code: 'SYMPTOM_SEVERE', priority: severity >= 9 ? 'high' : 'medium', criterion: 'Symptom severity ≥ 8 / 10',
    reason: `Severe symptom reported: "${description}" (${severity}/10) on ${when}`,
    details: { symptoms: await recentSymptoms(profileId) },
  });
}

// FR18.3: high-priority flag on the surgical console when pain stays above the critical threshold for 3 consecutive evaluations
export async function evaluatePain(episode) {
  const last = await all('SELECT nrs,state,logged_at FROM pain_logs WHERE episode_id=? ORDER BY logged_at DESC, id DESC LIMIT 3', [episode.id]);
  if (last.length === 3 && last.every((l) => l.nrs > episode.pain_threshold)) {
    return createFlag(episode.profile_id, {
      code: 'PAIN_CRITICAL', priority: 'high', audience: 'surgeon',
      criterion: `Pain NRS > ${episode.pain_threshold} for 3 consecutive evaluations`,
      reason: `Post-operative pain stayed above ${episode.pain_threshold}/10 for 3 consecutive evaluations (${last.map((l) => l.nrs).reverse().join(' → ')})`,
      details: { pain: last, procedure: episode.procedure_name },
    });
  }
  return null;
}
