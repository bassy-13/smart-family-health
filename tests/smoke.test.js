// End-to-end API smoke test: starts the server on a throw-away database and exercises every role.
// Run with:  npm test
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const PORT = 3999, BASE = `http://localhost:${PORT}/api`;
rmSync('data/test.db', { force: true });
const srv = spawn('node', ['server/index.js'], { env: { ...process.env, PORT, TURSO_DATABASE_URL: 'file:data/test.db', TURSO_AUTH_TOKEN: '' }, stdio: 'pipe' });
let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${ok ? '' : '  ' + extra}`); };
const call = async (token, method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { s: res.status, d: data };
};
const login = async (email) => (await call(null, 'POST', '/auth/login', { email, password: 'Passw0rd!' })).d.token;

try {
  console.log('AUTH');
  t('wrong password rejected', (await call(null, 'POST', '/auth/login', { email: 'sara@demo.com', password: 'x' })).s === 401);
  t('no token rejected', (await call(null, 'GET', '/profiles')).s === 401);
  const reg = await call(null, 'POST', '/auth/register', { name: 'New User', email: 'new@test.com', password: 'longenough1', role: 'patient' });
  t('register patient', reg.s === 201, JSON.stringify(reg.d));
  t('duplicate email rejected', (await call(null, 'POST', '/auth/register', { name: 'X', email: 'new@test.com', password: 'longenough1', role: 'patient' })).s === 409);
  t('cannot self-register as doctor', (await call(null, 'POST', '/auth/register', { name: 'X', email: 'd@test.com', password: 'longenough1', role: 'doctor' })).s === 400);
  const fg = await call(null, 'POST', '/auth/forgot', { email: 'new@test.com' });
  t('forgot returns demo token', !!fg.d.demo_reset_token);
  t('reset password', (await call(null, 'POST', '/auth/reset', { token: fg.d.demo_reset_token, password: 'brandnew123' })).s === 200);
  t('login with new password', (await call(null, 'POST', '/auth/login', { email: 'new@test.com', password: 'brandnew123' })).s === 200);

  const T = {};
  for (const [k, e] of Object.entries({ sara: 'sara@demo.com', hassan: 'hassan@demo.com', mona: 'mona@demo.com', omar: 'dr.omar@demo.com', layla: 'dr.layla@demo.com', nour: 'nurse.nour@demo.com', admin: 'admin@demo.com' })) T[k] = await login(e);
  const profs = async (k) => (await call(T[k], 'GET', '/profiles')).d.profiles;
  const sara = (await profs('sara'))[0], hassan = (await profs('hassan'))[0];
  const mp = await profs('mona'); const youssef = mp.find((p) => p.kind === 'child');
  t('sara sees only her own profile (+none other)', (await profs('sara')).length === 1);
  t('mona sees child + hassan + sara(view)', mp.length === 3);
  t('hassan cannot open sara', (await call(T.hassan, 'GET', `/profiles/${sara.id}`)).s === 403);
  t('mona has only VIEW on sara: cannot add medication', (await call(T.mona, 'POST', `/profiles/${sara.id}/medications`, { name: 'X', dosage: '1', times: '08:00' })).s === 403);

  console.log('MEDICATIONS / SCHEDULER');
  const med = await call(T.hassan, 'POST', `/profiles/${hassan.id}/medications`, { name: 'TestMed', dosage: '1 tab', times: '00:01', reminder_window_min: 1 });
  t('add medication', med.s === 201, JSON.stringify(med.d));
  t('invalid time rejected', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/medications`, { name: 'X', dosage: '1', times: '25:99' })).s === 400);
  const ml = await call(T.hassan, 'GET', `/profiles/${hassan.id}/medications`);
  const dose = ml.d.doses.find((d) => d.med_name === 'TestMed');
  t('doses generated for today', !!dose);
  const tick = await call(T.hassan, 'POST', '/demo/tick');
  t('scheduler tick runs', tick.s === 200 && tick.d.reminders >= 1, JSON.stringify(tick.d));
  const monaN = (await call(T.mona, 'GET', '/notifications')).d;
  t('caregiver got dose reminder/escalation', monaN.notifications.some((n) => /TestMed|Missed dose/.test(n.title + n.body)));
  t('mark dose taken', (await call(T.hassan, 'POST', `/doses/${dose.id}/taken`)).s === 200);

  console.log('APPOINTMENTS');
  const docs = (await call(T.hassan, 'GET', '/doctors')).d.doctors;
  const omarId = docs.find((d) => d.role === 'doctor').id;
  const date = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
  const slots = (await call(T.hassan, 'GET', `/doctors/${omarId}/slots?date=${date}`)).d.slots;
  t('slots listed', slots.length > 0);
  const ap = await call(T.hassan, 'POST', `/profiles/${hassan.id}/appointments`, { doctor_user_id: omarId, scheduled_at: `${date} ${slots[0]}`, purpose: 'Test visit' });
  t('book appointment', ap.s === 201, JSON.stringify(ap.d));
  t('double booking blocked', (await call(T.mona, 'POST', `/profiles/${hassan.id}/appointments`, { doctor_user_id: omarId, scheduled_at: `${date} ${slots[0]}`, purpose: 'Clash' })).s === 409);
  t('past time rejected', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/appointments`, { scheduled_at: '2020-01-01 10:00', purpose: 'x' })).s === 400);
  t('cancel appointment', (await call(T.hassan, 'PUT', `/appointments/${ap.d.id}`, { status: 'cancelled' })).s === 200);

  console.log('CHECK-IN / ACTIVITY');
  t('submit check-in', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/checkins`, { status: 'good' })).s === 201);
  t('second check-in same day blocked', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/checkins`, { status: 'good' })).s === 409);
  const before = (await call(T.mona, 'GET', '/notifications')).d.unread;
  const act = await call(T.hassan, 'POST', `/profiles/${hassan.id}/activity`, { steps: 10, inactive_min: 500, fall_detected: true });
  t('abnormal activity raises alerts', act.d.alerts?.length === 2, JSON.stringify(act.d));
  t('caregiver notified of activity alert', (await call(T.mona, 'GET', '/notifications')).d.unread > before);

  console.log('SYMPTOMS / VITALS / FLAGS');
  const sy = await call(T.sara, 'POST', `/profiles/${sara.id}/symptoms`, { description: 'Chest tightness', severity: 9 });
  t('add symptom', sy.s === 201);
  t('severity out of range rejected', (await call(T.sara, 'POST', `/profiles/${sara.id}/symptoms`, { description: 'x', severity: 11 })).s === 400);
  t('add symptom note', (await call(T.sara, 'POST', `/symptoms/${sy.d.id}/notes`, { note: 'Getting better' })).s === 200);
  t('filter symptoms', (await call(T.sara, 'GET', `/profiles/${sara.id}/symptoms?q=Chest`)).d.symptoms.length === 1);
  t('record fever (flag)', (await call(T.sara, 'POST', `/profiles/${sara.id}/measurements`, { type: 'temperature', value: 39.1 })).s === 201);
  t('impossible vital rejected', (await call(T.sara, 'POST', `/profiles/${sara.id}/measurements`, { type: 'heart_rate', value: 900 })).s === 400);
  t('family cannot read clinical flags', (await call(T.sara, 'GET', '/clinical/flags')).s === 403);
  const fl = (await call(T.omar, 'GET', '/clinical/flags')).d.flags;
  t('doctor sees flags incl. fever + severe symptom', fl.some((f) => f.rule_code === 'TEMP_HIGH') && fl.some((f) => f.rule_code === 'SYMPTOM_SEVERE'));
  await call(T.sara, 'POST', `/profiles/${sara.id}/measurements`, { type: 'temperature', value: 39.4 });
  t('duplicate flag suppressed', (await call(T.omar, 'GET', '/clinical/flags')).d.flags.filter((f) => f.rule_code === 'TEMP_HIGH').length === 1);
  const fid = fl.find((f) => f.rule_code === 'TEMP_HIGH').id;
  const fd = await call(T.omar, 'GET', `/clinical/flags/${fid}`);
  t('flag detail has context', fd.s === 200 && fd.d.flag.details.trigger.value === 39.1);
  t('review requires rationale', (await call(T.omar, 'POST', `/clinical/flags/${fid}/review`, { decision: 'reviewed' })).s === 400);
  t('review flag', (await call(T.omar, 'POST', `/clinical/flags/${fid}/review`, { decision: 'follow_up', notes: 'call patient', rationale: 'Post-op fever' })).s === 200);
  t('follow-up task', (await call(T.omar, 'POST', `/clinical/flags/${fid}/tasks`, { title: 'Call patient tomorrow', due_date: date })).s === 201);
  t('expedited appointment', (await call(T.omar, 'POST', `/clinical/flags/${fid}/expedite`, { scheduled_at: `${date} 16:30` })).s === 201);
  t('decision history', (await call(T.omar, 'GET', '/clinical/history')).d.history.length >= 1);
  t('trends', (await call(T.omar, 'GET', `/profiles/${sara.id}/trends`)).d.series.temperature?.length > 0);
  t('trends empty range message', (await call(T.omar, 'GET', `/profiles/${sara.id}/trends?from=2001-01-01&to=2001-02-01`)).d.empty === true);
  t('nurse cannot see flags', (await call(T.nour, 'GET', '/clinical/flags')).s === 403);

  console.log('WOUNDS / DOCUMENTS');
  const w = await call(T.sara, 'POST', `/profiles/${sara.id}/wounds`, { injury_type: 'Burn', injury_date: '2099-01-01' });
  t('future injury date rejected', w.s === 400);
  const w2 = await call(T.sara, 'POST', `/profiles/${sara.id}/wounds`, { injury_type: 'Burn', injury_date: '2026-12-01' });
  t('create wound', w2.s === 201);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  t('upload wound photo', (await call(T.nour, 'POST', `/wounds/${w2.d.id}/photos`, { image_data: png, taken_on: '2026-12-02', note: 'day 1' })).s === 201);
  t('non-image rejected', (await call(T.sara, 'POST', `/wounds/${w2.d.id}/photos`, { image_data: 'data:text/plain;base64,aGk=' })).s === 400);
  t('wound timeline', (await call(T.sara, 'GET', `/wounds/${w2.d.id}`)).d.photos.length === 1);
  const pdf = Buffer.from('%PDF-1.1 test').toString('base64');
  const dc = await call(T.sara, 'POST', `/profiles/${sara.id}/documents`, { category: 'laboratory', title: 'Lipid panel', filename: 'lipid.pdf', mime: 'application/pdf', content: pdf });
  t('upload document', dc.s === 201);
  t('bad document type rejected', (await call(T.sara, 'POST', `/profiles/${sara.id}/documents`, { category: 'report', title: 'x', filename: 'x.exe', mime: 'application/x-msdownload', content: pdf })).s === 400);
  t('oversized document rejected', (await call(T.sara, 'POST', `/profiles/${sara.id}/documents`, { category: 'report', title: 'big', filename: 'big.pdf', mime: 'application/pdf', content: 'A'.repeat(3_000_000) })).s === 413);
  t('search documents', (await call(T.sara, 'GET', `/profiles/${sara.id}/documents?q=lipid`)).d.documents.length === 1);
  const dl = await fetch(`${BASE}/documents/${dc.d.id}/download`, { headers: { Authorization: `Bearer ${T.sara}` } });
  t('download document', dl.status === 200 && (await dl.text()).startsWith('%PDF'));
  t('other user cannot download', (await fetch(`${BASE}/documents/${dc.d.id}/download`, { headers: { Authorization: `Bearer ${T.hassan}` } })).status === 403);

  console.log('CARE PLAN');
  t('family cannot create instruction', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/instructions`, { title: 'x', description: 'y' })).s === 403);
  const ci = await call(T.omar, 'POST', `/profiles/${hassan.id}/instructions`, { title: 'Walk daily', description: '30 min', health_condition: 'HTN' });
  t('doctor creates instruction', ci.s === 201);
  t('update bumps version', (await call(T.omar, 'PUT', `/instructions/${ci.d.id}`, { description: '45 min' })).s === 200);
  const tg = (await call(T.hassan, 'GET', `/profiles/${hassan.id}/targets`)).d.targets;
  const vt = tg.find((x) => x.kind === 'vital');
  t('vital target evaluated from data', vt && vt.current === 166 && vt.achieved === false, JSON.stringify(vt));
  const ex = tg.find((x) => x.kind === 'exercise');
  t('log exercise progress', (await call(T.hassan, 'POST', `/targets/${ex.id}/progress`, { current_value: 5 })).s === 200);

  console.log('DEVICES');
  const dv = await call(T.hassan, 'POST', `/profiles/${hassan.id}/devices`, { type: 'oximeter' });
  t('pair device', dv.s === 201);
  const sim = await call(T.hassan, 'POST', `/devices/${dv.d.id}/simulate`, { mode: 'reading', abnormal: true });
  t('device reading imported', sim.s === 200 && sim.d.imported[0].type === 'spo2');
  t('abnormal reading flagged', (await call(T.omar, 'GET', '/clinical/flags')).d.flags.some((f) => f.rule_code === 'SPO2_LOW'));
  await call(T.hassan, 'POST', `/devices/${dv.d.id}/simulate`, { mode: 'connection_lost' });
  t('lost connection notifies caregiver', (await call(T.mona, 'GET', '/notifications')).d.notifications.some((n) => n.kind === 'device_issue'));
  t('reading on disconnected device refused', (await call(T.hassan, 'POST', `/devices/${dv.d.id}/simulate`, { mode: 'reading' })).s === 409);

  console.log('SHARING / AUDIT');
  t('non-owner cannot see grants', (await call(T.mona, 'GET', `/profiles/${hassan.id}/grants`)).s === 403);
  const gr = await call(T.hassan, 'POST', `/profiles/${hassan.id}/grants`, { email: 'sara@demo.com', level: 'view', scope: ['medications'] });
  t('grant scoped access', gr.s === 201);
  t('unknown email rejected', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/grants`, { email: 'nobody@x.com', level: 'view' })).s === 404);
  t('scoped grantee sees medications', (await call(T.sara, 'GET', `/profiles/${hassan.id}/medications`)).s === 200);
  t('scoped grantee blocked outside scope', (await call(T.sara, 'GET', `/profiles/${hassan.id}/symptoms`)).s === 403);
  const g = (await call(T.hassan, 'GET', `/profiles/${hassan.id}/grants`)).d.grants.find((x) => x.user_email === 'sara@demo.com');
  t('change level', (await call(T.hassan, 'PUT', `/grants/${g.id}`, { level: 'manage', scope: ['medications'] })).s === 200);
  t('revoke', (await call(T.hassan, 'DELETE', `/grants/${g.id}`)).s === 200);
  t('revoked grantee blocked', (await call(T.sara, 'GET', `/profiles/${hassan.id}/medications`)).s === 403);
  const audit = (await call(T.hassan, 'GET', `/profiles/${hassan.id}/audit`)).d.logs;
  t('audit log records allowed + denied access', audit.some((l) => l.outcome === 'denied') && audit.some((l) => l.outcome === 'allowed'));

  console.log('EMERGENCY');
  t('SOS refused without contacts', (await call(T.mona, 'POST', `/profiles/${youssef.id}/sos`, { lat: 30, lng: 31 })).s === 400);
  const sos = await call(T.hassan, 'POST', `/profiles/${hassan.id}/sos`, { lat: 31.2, lng: 29.9 });
  t('trigger SOS', sos.s === 201, JSON.stringify(sos.d));
  const ev = (await call(T.hassan, 'GET', `/profiles/${hassan.id}/sos`)).d.events[0];
  t('location only to permitted contact', ev.deliveries[0].location_shared === 1 && ev.deliveries[1].location_shared === 0);
  t('delivery fast (<60s)', ev.deliveries.every((d) => d.latency_ms < 60000));
  t('second active SOS blocked', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/sos`, { lat: 1, lng: 1 })).s === 409);
  t('resolve SOS', (await call(T.hassan, 'POST', `/sos/${ev.id}/resolve`)).s === 200);
  t('SOS without location allowed', (await call(T.hassan, 'POST', `/profiles/${hassan.id}/sos`, {})).s === 201);

  console.log('SURGERY');
  const ep = (await call(T.layla, 'GET', `/profiles/${sara.id}/episodes`)).d.episodes.find((e) => e.status === 'active');
  t('surgeon sees episode', !!ep);
  t('doctor cannot activate episode', (await call(T.omar, 'POST', `/profiles/${hassan.id}/episodes`, { procedure_name: 'x' })).s === 403);
  t('second active episode blocked', (await call(T.layla, 'POST', `/profiles/${sara.id}/episodes`, { procedure_name: 'x' })).s === 409);
  for (let i = 0; i < 3; i++) await call(T.sara, 'POST', `/episodes/${ep.id}/pain`, { nrs: 9, state: 'movement' });
  t('3 consecutive high pain -> surgeon flag', (await call(T.layla, 'GET', '/clinical/flags')).d.flags.some((f) => f.rule_code === 'PAIN_CRITICAL'));
  t('doctor does not see surgical flag', !(await call(T.omar, 'GET', '/clinical/flags')).d.flags.some((f) => f.rule_code === 'PAIN_CRITICAL'));
  const tl = await call(T.sara, 'GET', `/episodes/${ep.id}/timeline`);
  t('pain vs analgesic timeline', tl.d.pain.length >= 10 && tl.d.analgesics.length >= 1);
  const rh = await call(T.sara, 'GET', `/episodes/${ep.id}/rehab`);
  t('rehab adherence computed', rh.d.adherence !== null && rh.d.adherence <= 100, JSON.stringify(rh.d.adherence));
  const pend = rh.d.sessions.find((s) => s.status === 'pending');
  if (pend) {
    t('rehab deferred needs reason', (await call(T.sara, 'POST', `/rehab-sessions/${pend.id}/log`, { status: 'deferred' })).s === 400);
    t('rehab log completed', (await call(T.sara, 'POST', `/rehab-sessions/${pend.id}/log`, { status: 'completed' })).s === 200);
  }
  t('surgeon configures rehab', (await call(T.layla, 'POST', `/episodes/${ep.id}/rehab`, { exercise: 'Leg raises', repetitions: 12, times: '09:00,15:00' })).s === 201);
  t('nurse adds visit', (await call(T.nour, 'POST', `/episodes/${ep.id}/visits`, { mobility: 'assisted', dressing: 'clean_dry', systolic: 120, notes: 'ok' })).s === 201);
  t('unassigned nurse blocked', (await call(T.admin, 'POST', `/episodes/${ep.id}/visits`, { mobility: 'assisted', dressing: 'clean_dry' })).s === 403);
  t('complete needs criteria', (await call(T.layla, 'POST', `/episodes/${ep.id}/complete`, { completion_notes: 'ok' })).s === 400);
  t('complete episode', (await call(T.layla, 'POST', `/episodes/${ep.id}/complete`, { criteria_met: true, completion_notes: 'Recovered' })).s === 200);
  t('pain logging stops after completion', (await call(T.sara, 'POST', `/episodes/${ep.id}/pain`, { nrs: 1, state: 'rest' })).s === 409);

  console.log('ADMIN');
  t('non-admin blocked', (await call(T.omar, 'GET', '/admin/staff')).s === 403);
  const nu = await call(T.admin, 'POST', '/admin/staff', { name: 'Dr. New', email: 'new.doc@demo.com', password: 'longenough1', role: 'doctor' });
  t('admin creates doctor', nu.s === 201);
  const pts = (await call(T.admin, 'GET', '/admin/patients')).d.patients;
  t('admin sees patients that granted org (limited fields)', pts.length === 2 && pts[0].medical_history === undefined);
  t('assign staff', (await call(T.admin, 'POST', '/admin/assignments', { profile_id: hassan.id, staff_user_id: nu.d.id })).s === 201);
  t('cannot assign to non-granting patient', (await call(T.admin, 'POST', '/admin/assignments', { profile_id: youssef.id, staff_user_id: nu.d.id })).s === 403);
  const ndoc = (await call(null, 'POST', '/auth/login', { email: 'new.doc@demo.com', password: 'longenough1' })).d.token;
  t('new doctor sees assigned patient', (await call(ndoc, 'GET', '/staff/patients')).d.patients.some((p) => p.id === hassan.id));
  t('deactivate staff', (await call(T.admin, 'POST', `/admin/staff/${nu.d.id}/active`, { active: false })).s === 200);
  t('deactivated staff cannot use session', (await call(ndoc, 'GET', '/staff/patients')).s === 401);
  t('sms gateway log has entries', (await call(T.admin, 'GET', '/admin/sms-log')).d.sms.length > 0);

  console.log('CHILD PROFILE');
  const cp = await call(T.mona, 'POST', '/profiles', { name: 'Layan', dob: '2022-03-01', kind: 'child' });
  t('parent creates child profile', cp.s === 201);
  t('add vaccination', (await call(T.mona, 'POST', `/profiles/${cp.d.id}/vaccinations`, { vaccine: 'Polio', given_on: '2022-05-01' })).s === 201);
  t('notifications mark all read', (await call(T.mona, 'POST', '/notifications/read-all')).s === 200 && (await call(T.mona, 'GET', '/notifications')).d.unread === 0);
} catch (e) {
  console.error('TEST CRASH', e); fail++;
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) console.log('--- server log ---\n' + log.slice(-2500));
srv.kill();
process.exit(fail ? 1 : 0);
