// Demo data. Runs automatically on an empty database, or manually:  npm run seed   (wipes and reloads)
// Every demo account uses the password:  Passw0rd!
import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { db, run } from './db.js';
import { migrate, TABLES } from './schema.js';
import { today, addDays, addMinutes, nowFull, nowLocal } from './lib/time.js';

const PASSWORD = 'Passw0rd!';

const svg = (bg, label, spots) => 'data:image/svg+xml;base64,' + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${bg}"/>` +
  `<ellipse cx="200" cy="150" rx="${spots}" ry="${spots * 0.6}" fill="#b5483a" opacity=".75"/>` +
  `<text x="14" y="28" font-family="sans-serif" font-size="18" fill="#333">${label}</text></svg>`).toString('base64');

const tinyPdf = (title) => Buffer.from(
  `%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
  `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n` +
  `4 0 obj<</Length 60>>stream\nBT /F1 14 Tf 20 60 Td (${title}) Tj ET\nendstream endobj\n` +
  `5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`).toString('base64');

export async function seed({ reset = false } = {}) {
  if (reset) {
    for (const t of TABLES.map((s) => s.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1]).filter(Boolean).reverse())
      await db.execute(`DROP TABLE IF EXISTS ${t}`);
  }
  await migrate();
  const hash = await bcrypt.hash(PASSWORD, 10);
  const d0 = today();
  const day = (n) => addDays(d0, n);
  const ins = async (sql, args) => (await run(sql, args)).id;

  const org = await ins('INSERT INTO organizations (name) VALUES (?)', ['Alamein General Hospital']);
  const user = (name, email, role, phone, orgId = null) =>
    ins('INSERT INTO users (name,email,password_hash,role,phone,org_id) VALUES (?,?,?,?,?,?)', [name, email, hash, role, phone, orgId]);
  const admin = await user('Hala Mostafa', 'admin@demo.com', 'admin', '+201000000001', org);
  const omar = await user('Dr. Omar Fathy', 'dr.omar@demo.com', 'doctor', '+201000000002', org);
  const layla = await user('Dr. Layla Samir', 'dr.layla@demo.com', 'surgeon', '+201000000003', org);
  const nour = await user('Nour Adel', 'nurse.nour@demo.com', 'nurse', '+201000000004', org);
  const sara = await user('Sara Ahmed', 'sara@demo.com', 'patient', '+201000000005');
  const hassan = await user('Hassan Mahmoud', 'hassan@demo.com', 'elderly', '+201000000006');
  const mona = await user('Mona Ali', 'mona@demo.com', 'parent', '+201000000007');

  const profile = (owner, guardian, name, dob, sex, kind, history) =>
    ins('INSERT INTO profiles (owner_user_id,guardian_user_id,name,dob,sex,kind,medical_history) VALUES (?,?,?,?,?,?,?)', [owner, guardian, name, dob, sex, kind, history]);
  const pSara = await profile(sara, null, 'Sara Ahmed', '1992-04-12', 'female', 'adult', 'No chronic conditions. Penicillin-free. Appendectomy episode this month.');
  const pHassan = await profile(hassan, null, 'Hassan Mahmoud', '1948-09-03', 'male', 'elderly', 'Hypertension (10 years), type 2 diabetes. Lives alone; daughter Mona is the main caregiver.');
  const pYoussef = await profile(null, mona, 'Youssef Mona', '2019-06-21', 'male', 'child', 'Born at term. No known allergies.');

  // ---- sharing & assignments ----
  const grant = (p, u, o, level, by) => ins('INSERT INTO access_grants (profile_id,grantee_user_id,grantee_org_id,level,scope,granted_by) VALUES (?,?,?,?,?,?)', [p, u, o, level, 'all', by]);
  await grant(pHassan, mona, null, 'manage', hassan);       // daughter = family caregiver
  await grant(pHassan, null, org, 'manage', hassan);        // hospital
  await grant(pSara, null, org, 'manage', sara);
  await grant(pSara, mona, null, 'view', sara);
  const assign = (p, s) => ins('INSERT INTO staff_assignments (profile_id,staff_user_id,assigned_by) VALUES (?,?,?)', [p, s, admin]);
  await assign(pHassan, omar); await assign(pHassan, nour);
  await assign(pSara, omar); await assign(pSara, layla); await assign(pSara, nour);

  // ---- medications + 6 days of dose history ----
  const med = (p, name, dosage, times, analgesic = 0) =>
    ins('INSERT INTO medications (profile_id,name,dosage,times,start_date,reminder_window_min,is_analgesic,created_by) VALUES (?,?,?,?,?,?,?,?)', [p, name, dosage, times, day(-30), 30, analgesic, 1]);
  const history = async (p, m, times) => {
    for (let n = -6; n <= 0; n++) for (const t of times.split(',')) {
      if (n === 0 && `${day(0)} ${t}` >= nowLocal()) continue;            // today's future doses stay pending (created by the scheduler)
      const missed = p === pHassan && n === -3 && t === '20:00';
      await run('INSERT INTO dose_logs (medication_id,profile_id,scheduled_at,status,taken_at,reminder_sent,escalated) VALUES (?,?,?,?,?,1,?)',
        [m, p, `${day(n)} ${t}`, missed ? 'missed' : 'taken', missed ? null : `${day(n)} ${addMinutes(`${day(n)} ${t}`, 6).slice(11)}:00`, missed ? 1 : 0]);
    }
  };
  const amlo = await med(pHassan, 'Amlodipine', '5 mg', '08:00,20:00'); await history(pHassan, amlo, '08:00,20:00');
  const metf = await med(pHassan, 'Metformin', '500 mg', '09:00'); await history(pHassan, metf, '09:00');
  const para = await med(pSara, 'Paracetamol', '500 mg', '08:00,14:00,20:00', 1); await history(pSara, para, '08:00,14:00,20:00');
  await med(pYoussef, 'Vitamin D drops', '400 IU', '09:00');

  // ---- measurements ----
  const meas = (p, type, value, unit, when, by = null, dev = null) =>
    run('INSERT INTO measurements (profile_id,device_id,type,value,unit,recorded_at,source,recorded_by) VALUES (?,?,?,?,?,?,?,?)', [p, dev, type, value, unit, when, dev ? 'device' : 'manual', by]);
  const sys = [132, 128, 135, 130, 138, 134, 136, 141, 139, 145, 148, 152, 158, 166];
  for (let i = 0; i < sys.length; i++) {
    const when = `${day(-(sys.length - 1 - i))} 08:30`;
    await meas(pHassan, 'systolic', sys[i], 'mmHg', when, hassan); await meas(pHassan, 'diastolic', 78 + Math.round(i / 2), 'mmHg', when, hassan);
    await meas(pHassan, 'heart_rate', 70 + (i % 5) * 2, 'bpm', when, hassan);
  }
  for (let i = 0; i < 10; i++) {
    const when = `${day(-(9 - i))} 09:00`;
    await meas(pSara, 'systolic', 112 + (i % 4) * 3, 'mmHg', when, sara); await meas(pSara, 'diastolic', 72 + (i % 3) * 2, 'mmHg', when, sara);
    await meas(pSara, 'temperature', i < 3 ? 37.9 - i * 0.4 : 36.7, '°C', when, sara); await meas(pSara, 'heart_rate', 82 - i, 'bpm', when, sara);
  }
  await meas(pYoussef, 'temperature', 36.8, '°C', `${day(-1)} 19:00`, mona);

  // ---- devices ----
  const dev = await ins('INSERT INTO devices (profile_id,name,type,status,last_sync,paired_by) VALUES (?,?,?,?,?,?)', [pHassan, 'OmniCuff Blood Pressure Monitor', 'bp_monitor', 'connected', nowFull(), hassan]);
  await ins('INSERT INTO devices (profile_id,name,type,status,last_sync,paired_by) VALUES (?,?,?,?,?,?)', [pHassan, 'SafeFall Fall-Detection Pendant', 'fall_pendant', 'connected', nowFull(), hassan]);
  await meas(pHassan, 'systolic', 166, 'mmHg', `${day(0)} 07:45`, null, dev);

  // ---- elderly check-ins + activity ----
  for (let n = -6; n <= -1; n++) await run('INSERT INTO checkins (profile_id,day,status,notes,submitted_by) VALUES (?,?,?,?,?)',
    [pHassan, day(n), n === -4 ? 'fair' : 'good', n === -4 ? 'A bit dizzy in the morning' : null, hassan]);
  for (let n = -5; n <= -1; n++) await run('INSERT INTO activity_data (profile_id,recorded_at,steps,inactive_min,fall_detected,source) VALUES (?,?,?,?,0,?)',
    [pHassan, `${day(n)} 20:00`, 2400 + n * 120, 90 + n * 10 + 60, 'device']);
  const act = await ins('INSERT INTO activity_data (profile_id,recorded_at,steps,inactive_min,fall_detected,source) VALUES (?,?,?,?,0,?)', [pHassan, `${day(-2)} 21:00`, 600, 300, 'device']);
  await run('INSERT INTO activity_alerts (profile_id,activity_id,reason,details) VALUES (?,?,?,?)', [pHassan, act, 'Inactive for 300 min (limit 240 min)', '{}']);

  // ---- appointments ----
  const appt = (p, doc, when, purpose, status = 'scheduled', att = null) =>
    run('INSERT INTO appointments (profile_id,doctor_user_id,scheduled_at,purpose,status,attendance,created_by) VALUES (?,?,?,?,?,?,?)', [p, doc, when, purpose, status, att, 1]);
  await appt(pHassan, omar, `${day(2)} 10:00`, 'Blood pressure review');
  await appt(pHassan, omar, `${day(-20)} 11:00`, 'Routine check-up', 'completed', 'attended');
  await appt(pSara, layla, `${day(4)} 12:00`, 'Post-operative wound review');
  await appt(pYoussef, omar, `${day(7)} 09:00`, 'Vaccination visit');

  // ---- child profile ----
  for (const [v, n, g] of [['BCG', 1, '2019-06-22'], ['Hepatitis B', 1, '2019-06-22'], ['Hepatitis B', 2, '2019-08-20'], ['MMR', 1, '2020-06-25']])
    await run('INSERT INTO vaccinations (profile_id,vaccine,dose_no,given_on,created_by) VALUES (?,?,?,?,?)', [pYoussef, v, n, g, mona]);

  // ---- symptoms ----
  const sym = (p, d, sev, when, by, notes = null) => run('INSERT INTO symptoms (profile_id,description,severity,occurred_at,notes,recorded_by) VALUES (?,?,?,?,?,?)', [p, d, sev, when, notes, by]);
  await sym(pHassan, 'Headache', 5, `${day(-1)} 09:15`, hassan, 'Worse in the morning');
  await sym(pHassan, 'Dizziness', 6, `${day(-4)} 08:45`, hassan);
  await sym(pSara, 'Abdominal pain', 5, `${day(-3)} 10:00`, sara);
  await sym(pYoussef, 'Mild cough', 3, `${day(-2)} 18:00`, mona);

  // ---- wound timeline (Sara) ----
  const wound = await ins('INSERT INTO wounds (profile_id,injury_type,injury_date,observations,created_by) VALUES (?,?,?,?,?)', [pSara, 'Surgical incision (laparoscopic port sites)', day(-5), 'Three small incisions, dressings dry.', sara]);
  for (const [n, c, sp, note] of [[-5, '#f3e3dc', 60, 'Day of surgery'], [-3, '#f6ebe5', 45, 'Redness reducing'], [-1, '#f8f1ec', 30, 'Healing well, no discharge']])
    await run('INSERT INTO wound_photos (wound_id,image_data,taken_on,note,uploaded_by) VALUES (?,?,?,?,?)', [wound, svg(c, `Day ${n + 5}`, sp), day(n), note, sara]);

  // ---- documents ----
  const doc = (p, cat, title, fn, by) => run('INSERT INTO documents (profile_id,category,title,filename,mime,size,content,uploaded_by) VALUES (?,?,?,?,?,?,?,?)',
    [p, cat, title, fn, 'application/pdf', 400, tinyPdf(title), by]);
  await doc(pSara, 'laboratory', 'Complete blood count', 'cbc-result.pdf', sara);
  await doc(pSara, 'imaging', 'Abdominal ultrasound report', 'ultrasound.pdf', sara);
  await doc(pHassan, 'laboratory', 'HbA1c result', 'hba1c.pdf', mona);

  // ---- care plan ----
  await run('INSERT INTO care_instructions (profile_id,title,description,health_condition,issued_on,issued_by) VALUES (?,?,?,?,?,?)',
    [pHassan, 'Low-salt diet', 'Keep salt under 5 g per day and walk 20 minutes after lunch. Measure blood pressure every morning before medication.', 'Hypertension', day(-20), omar]);
  await run('INSERT INTO care_targets (profile_id,kind,title,metric,comparator,target_value,unit,created_by) VALUES (?,?,?,?,?,?,?,?)', [pHassan, 'vital', 'Systolic blood pressure', 'systolic', 'lte', 130, 'mmHg', omar]);
  await run('INSERT INTO care_targets (profile_id,kind,title,comparator,target_value,current_value,unit,created_by) VALUES (?,?,?,?,?,?,?,?)', [pHassan, 'exercise', 'Walks per week', 'gte', 5, 3, 'walks', omar]);

  // ---- emergency contacts ----
  await run('INSERT INTO emergency_contacts (profile_id,name,phone,relation,priority,channel,location_permitted,user_id) VALUES (?,?,?,?,?,?,?,?)', [pHassan, 'Mona Ali', '+201000000007', 'Daughter', 1, 'both', 1, mona]);
  await run('INSERT INTO emergency_contacts (profile_id,name,phone,relation,priority,channel,location_permitted) VALUES (?,?,?,?,?,?,?)', [pHassan, 'Neighbour Ahmed', '+201000000099', 'Neighbour', 2, 'sms', 0]);
  await run('INSERT INTO emergency_contacts (profile_id,name,phone,relation,priority,channel,location_permitted,user_id) VALUES (?,?,?,?,?,?,?,?)', [pSara, 'Mona Ali', '+201000000007', 'Friend', 1, 'both', 1, mona]);

  // ---- surgical recovery episode (Sara) ----
  const ep = await ins(
    `INSERT INTO surgery_episodes (profile_id,procedure_name,milestones,target_days,pain_interval_hours,vitals_frequency_hours,pain_threshold,activated_by,started_at)
     VALUES (?,?,?,?,?,?,?,?,datetime('now','-5 days'))`,
    [pSara, 'Laparoscopic appendectomy', 'Walk unaided by day 3; return to light work by day 14', 21, 6, 12, 7, layla]);
  [[-5, 8, 'rest'], [-4, 7, 'movement'], [-4, 6, 'rest'], [-3, 6, 'movement'], [-2, 5, 'rest'], [-2, 5, 'movement'], [-1, 4, 'rest'], [-1, 3, 'rest']]
    .forEach(() => 0);
  for (const [n, nrs, st] of [[-5, 8, 'rest'], [-4, 7, 'movement'], [-4, 6, 'rest'], [-3, 6, 'movement'], [-2, 5, 'rest'], [-2, 5, 'movement'], [-1, 4, 'rest'], [-1, 3, 'rest']])
    await run('INSERT INTO pain_logs (episode_id,profile_id,nrs,state,logged_at,logged_by) VALUES (?,?,?,?,?,?)', [ep, pSara, nrs, st, `${day(n)} ${st === 'rest' ? '09:30' : '16:30'}`, sara]);
  const reg = await ins('INSERT INTO rehab_regimens (episode_id,profile_id,exercise,repetitions,times,configured_by) VALUES (?,?,?,?,?,?)', [ep, pSara, 'Assisted walking', 10, '10:00,17:00', layla]);
  for (let n = -6; n <= -1; n++) for (const t of ['10:00', '17:00'])
    await run('INSERT INTO rehab_sessions (regimen_id,profile_id,scheduled_at,status,reason,logged_at,reminder_sent) VALUES (?,?,?,?,?,?,1)',
      [reg, pSara, `${day(n)} ${t}`, n === -3 && t === '17:00' ? 'deferred' : n === -2 && t === '10:00' ? 'partial' : 'completed',
        n === -3 && t === '17:00' ? 'Felt nauseous' : n === -2 && t === '10:00' ? 'Stopped after 6 repetitions, tired' : null, `${day(n)} ${t}`]);
  await run('INSERT INTO home_visits (episode_id,profile_id,nurse_id,nurse_name,mobility,dressing,systolic,diastolic,heart_rate,temperature,notes,visited_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [ep, pSara, nour, 'Nour Adel', 'assisted', 'clean_dry', 118, 76, 80, 36.8, 'Dressing changed. Patient walking with support.', `${day(-2)} 13:00:00`]);

  // ---- an existing clinical flag for the doctor's console ----
  await run(`INSERT INTO clinical_flags (profile_id,rule_code,reason,criterion,priority,audience,details) VALUES (?,?,?,?,?,?,?)`,
    [pHassan, 'BP_SYS_HIGH', `Systolic BP of 166 mmHg recorded on ${day(0)} 08:30`, 'Systolic blood pressure ≥ 160 mmHg', 'high', 'doctor',
      JSON.stringify({ trigger: { type: 'systolic', value: 166, recorded_at: `${day(0)} 08:30` }, history: sys.slice(-5).reverse().map((v, i) => ({ value: v, unit: 'mmHg', recorded_at: `${day(-i)} 08:30` })), symptoms: [{ description: 'Headache', severity: 5, occurred_at: `${day(-1)} 09:15` }] })]);

  // sample audit trail
  for (const [p, u, name, role, action] of [[pHassan, omar, 'Dr. Omar Fathy', 'doctor', 'GET vitals'], [pHassan, mona, 'Mona Ali', 'parent', 'GET medications'], [pSara, layla, 'Dr. Layla Samir', 'surgeon', 'GET surgery']])
    await run('INSERT INTO audit_logs (profile_id,user_id,user_name,user_role,action) VALUES (?,?,?,?,?)', [p, u, name, role, action]);
  console.log('Demo data loaded.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seed({ reset: process.argv.includes('--reset') });
  process.exit(0);
}
