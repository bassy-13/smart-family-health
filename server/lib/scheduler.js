// Background scheduler: runs every 30 seconds inside the server process.
//   - creates the dose rows for today from each medication's times
//   - FR2.4  reminder to patient + caregivers when a dose becomes due
//   - FR2.5  alert to caregivers when a dose is still unconfirmed after the reminder window
//   - FR5.2  alert to caregivers when the daily check-in was not submitted within its window
//   - FR19.2 rehabilitation session reminders
import { all, get, run } from '../db.js';
import { addMinutes, nowLocal, today } from './time.js';
import { notifyCaregivers, notifyEveryone, notify, sendSms } from './notify.js';

export async function ensureDoses(profileId, day = today()) {
  const meds = await all(
    `SELECT * FROM medications WHERE profile_id=? AND active=1 AND start_date<=? AND (end_date IS NULL OR end_date='' OR end_date>=?)`,
    [profileId, day, day]);
  for (const m of meds) {
    for (const t of m.times.split(',').map((s) => s.trim()).filter(Boolean)) {
      await run('INSERT OR IGNORE INTO dose_logs (medication_id,profile_id,scheduled_at) VALUES (?,?,?)', [m.id, profileId, `${day} ${t}`]);
    }
  }
}

export async function ensureRehabSessions(profileId, day = today()) {
  const regs = await all(
    `SELECT r.* FROM rehab_regimens r JOIN surgery_episodes e ON e.id=r.episode_id
     WHERE r.profile_id=? AND r.active=1 AND e.status='active'`, [profileId]);
  for (const r of regs) {
    for (const t of r.times.split(',').map((s) => s.trim()).filter(Boolean)) {
      await run('INSERT OR IGNORE INTO rehab_sessions (regimen_id,profile_id,scheduled_at) VALUES (?,?,?)', [r.id, profileId, `${day} ${t}`]);
    }
  }
}

export async function tick() {
  const now = nowLocal();
  const day = today();
  const summary = { reminders: 0, escalations: 0, missedCheckins: 0, rehabReminders: 0 };

  const profiles = await all('SELECT id,name,kind,checkin_time,checkin_window_min FROM profiles');
  for (const p of profiles) { await ensureDoses(p.id, day); await ensureRehabSessions(p.id, day); }

  // FR2.4 – due dose reminders
  const due = await all(
    `SELECT d.*, m.name AS med, m.dosage, m.reminder_window_min, p.name AS patient
     FROM dose_logs d JOIN medications m ON m.id=d.medication_id JOIN profiles p ON p.id=d.profile_id
     WHERE d.status='pending' AND d.reminder_sent=0 AND d.scheduled_at<=?`, [now]);
  for (const d of due) {
    await notifyEveryone(d.profile_id, 'dose_reminder', `Time to take ${d.med}`,
      `${d.patient}: ${d.med} ${d.dosage} scheduled at ${d.scheduled_at.slice(11)}`, 'normal', true);
    await run('UPDATE dose_logs SET reminder_sent=1 WHERE id=?', [d.id]);
    summary.reminders++;
  }

  // FR2.5 – dose still unconfirmed after the reminder window -> escalate to caregivers, mark missed
  const overdue = await all(
    `SELECT d.*, m.name AS med, m.reminder_window_min, p.name AS patient
     FROM dose_logs d JOIN medications m ON m.id=d.medication_id JOIN profiles p ON p.id=d.profile_id
     WHERE d.status='pending' AND d.escalated=0`);
  for (const d of overdue) {
    if (addMinutes(d.scheduled_at, d.reminder_window_min) <= now) {
      await notifyCaregivers(d.profile_id, 'dose_unconfirmed', `Missed dose: ${d.med}`,
        `${d.patient} has not confirmed the ${d.scheduled_at.slice(11)} dose of ${d.med}`, 'high', true);
      await run("UPDATE dose_logs SET escalated=1, status='missed' WHERE id=?", [d.id]);
      summary.escalations++;
    }
  }

  // FR5.2 – missed daily check-in (elderly profiles)
  for (const p of profiles.filter((x) => x.kind === 'elderly')) {
    if (addMinutes(`${day} ${p.checkin_time}`, p.checkin_window_min) > now) continue;
    const done = await get('SELECT id FROM checkins WHERE profile_id=? AND day=?', [p.id, day]);
    const notified = await get('SELECT 1 AS x FROM checkin_misses WHERE profile_id=? AND day=?', [p.id, day]);
    if (!done && !notified) {
      await notifyCaregivers(p.id, 'checkin_missed', `Missed daily check-in: ${p.name}`,
        `${p.name} did not submit the ${p.checkin_time} check-in within ${p.checkin_window_min} minutes`, 'high', true);
      await run('INSERT INTO checkin_misses (profile_id,day) VALUES (?,?)', [p.id, day]);
      summary.missedCheckins++;
    }
  }

  // FR19.2 – rehabilitation reminders to the patient
  const sessions = await all(
    `SELECT s.*, r.exercise, r.repetitions, p.owner_user_id FROM rehab_sessions s
     JOIN rehab_regimens r ON r.id=s.regimen_id JOIN profiles p ON p.id=s.profile_id
     WHERE s.status='pending' AND s.reminder_sent=0 AND s.scheduled_at<=?`, [now]);
  for (const s of sessions) {
    await notify(s.owner_user_id, s.profile_id, 'rehab_reminder', `Rehabilitation session: ${s.exercise}`,
      `${s.repetitions} repetitions scheduled at ${s.scheduled_at.slice(11)}`);
    await run('UPDATE rehab_sessions SET reminder_sent=1 WHERE id=?', [s.id]);
    summary.rehabReminders++;
  }
  return summary;
}

export function startScheduler() {
  const safe = () => tick().catch((e) => console.error('scheduler error:', e.message));
  setTimeout(safe, 3000);
  setInterval(safe, 30 * 1000);
}
