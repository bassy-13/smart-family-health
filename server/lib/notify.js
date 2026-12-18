// Notifications + simulated SMS gateway (ISMS in the Level-0 diagram).
// In production this module would call a real SMS provider; here every SMS is recorded in sms_log
// so you can show it live in the demo.
import { all, run } from '../db.js';

export async function notify(userId, profileId, kind, title, body = '', priority = 'normal') {
  if (!userId) return;
  await run('INSERT INTO notifications (user_id,profile_id,kind,title,body,priority) VALUES (?,?,?,?,?,?)',
    [userId, profileId, kind, title, body, priority]);
}

export async function sendSms(phone, body, kind) {
  if (!phone) return;
  await run("INSERT INTO sms_log (to_phone,body,kind,status) VALUES (?,?,?, 'delivered')", [phone, body, kind]);
}

// The patient themself (owner), the guardian, and family caregivers with an active direct grant.
export async function caregiversOf(profileId, { includeOwner = true } = {}) {
  const users = await all(
    `SELECT DISTINCT u.id,u.name,u.phone,u.role FROM users u WHERE u.active=1 AND (
       u.id IN (SELECT owner_user_id FROM profiles WHERE id=?1)
       OR u.id IN (SELECT guardian_user_id FROM profiles WHERE id=?1)
       OR u.id IN (SELECT grantee_user_id FROM access_grants g WHERE g.profile_id=?1 AND g.active=1)
     ) AND u.role IN ('patient','parent','elderly')`, [profileId]);
  if (includeOwner) return users;
  const own = await all('SELECT owner_user_id AS id FROM profiles WHERE id=?', [profileId]);
  return users.filter((u) => u.id !== own[0]?.id);
}

// Authorized caregivers (everyone except the patient) get an in-app notification and an SMS.
export async function notifyCaregivers(profileId, kind, title, body, priority = 'normal', sms = true) {
  for (const u of await caregiversOf(profileId, { includeOwner: false })) {
    await notify(u.id, profileId, kind, title, body, priority);
    if (sms) await sendSms(u.phone, `${title}: ${body}`, kind);
  }
}

// Notify the patient and caregivers (dose reminders, FR2.4)
export async function notifyEveryone(profileId, kind, title, body, priority = 'normal', sms = false) {
  for (const u of await caregiversOf(profileId)) {
    await notify(u.id, profileId, kind, title, body, priority);
    if (sms) await sendSms(u.phone, `${title}: ${body}`, kind);
  }
}

// Staff assigned to a patient (they see flags on their console)
export async function notifyAssignedClinicians(profileId, kind, title, body, priority = 'normal', roles = ['doctor', 'surgeon']) {
  const staff = await all(
    `SELECT u.id FROM staff_assignments a JOIN users u ON u.id=a.staff_user_id
     WHERE a.profile_id=? AND a.active=1 AND u.active=1 AND u.role IN (${roles.map(() => '?').join(',')})`,
    [profileId, ...roles]);
  for (const s of staff) await notify(s.id, profileId, kind, title, body, priority);
}
