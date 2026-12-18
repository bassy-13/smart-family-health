// Family care pages: profiles & vaccinations, medications, appointments, daily check-in, activity monitoring.
import { get, post, put, del } from '../api.js';
import { esc, on, toast, badge, empty, fmtLocal, fmtUtc, cap, age, field, textarea, select, checkbox, modal, confirmBox, drawChart, COLORS, todayStr, nowInput, $ } from '../ui.js';
import { S, profile, canWrite, isFamily, reloadProfiles, renderPage } from '../main.js';

const run = async (fn, okMsg) => { try { await fn(); if (okMsg) toast(okMsg, 'ok'); renderPage(); } catch (e) { toast(e.message, 'err'); } };

/* ============================ PROFILE & VACCINES ============================ */
export async function profilePage(root) {
  const p = profile();
  const vac = p ? (await get(`/profiles/${p.id}/vaccinations`)).vaccinations : [];
  root.innerHTML = `<div class="pagehead"><div><h1>Profiles</h1><p>Long-term health profiles you can open. Create a profile for each child or dependent you care for.</p></div>
    <button class="btn" data-act="new">+ Add profile</button></div>
  <div class="grid g3" style="margin-bottom:18px">${S.profiles.map((x) => `<div class="card ${x.id === S.pid ? '' : ''}" style="${x.id === S.pid ? 'outline:2px solid var(--brand)' : ''}"><h3>${esc(x.name)}</h3>
    <div class="muted small">${esc(cap(x.kind))}${x.dob ? ' · ' + age(x.dob) : ''}</div><div style="margin:8px 0"><span class="pill">${esc(x.access)}</span></div>
    <button class="btn sm sec" data-open="${x.id}">Open</button></div>`).join('') || empty('No profiles yet')}</div>
  ${p ? `<div class="grid g2"><section class="card"><h2>${esc(p.name)} — details ${canWrite() ? '<button class="btn sm sec" data-act="edit">Edit</button>' : ''}</h2>
      <dl class="kv"><dt>Date of birth</dt><dd>${esc(p.dob || '—')}</dd><dt>Sex</dt><dd>${esc(cap(p.sex) || '—')}</dd><dt>Type</dt><dd>${esc(cap(p.kind))}</dd><dt>Medical history</dt><dd>${esc(p.medical_history || '—')}</dd></dl></section>
    <section class="card"><h2>Vaccination records ${canWrite() ? '<button class="btn sm" data-act="vac">+ Add</button>' : ''}</h2>
      ${vac.length ? `<div class="tablewrap"><table><tr><th>Vaccine</th><th>Dose</th><th>Date given</th></tr>${vac.map((v) => `<tr><td>${esc(v.vaccine)}</td><td>${v.dose_no}</td><td>${esc(v.given_on)}</td></tr>`).join('')}</table></div>` : empty('No vaccination records')}</section></div>` : ''}`;

  on(root, 'click', '[data-open]', (el) => { S.pid = Number(el.dataset.open); renderPage(); });
  on(root, 'click', '[data-act=new]', () => modal('Add a health profile',
    field('Full name', 'name', { required: true }) + field('Date of birth', 'dob', { type: 'date', required: true, attrs: `max="${todayStr()}"` })
    + select('Type', 'kind', [['child', 'Child'], ['adult', 'Adult dependent'], ['elderly', 'Elderly dependent']]) + select('Sex', 'sex', [['', '—'], ['female', 'Female'], ['male', 'Male']])
    + textarea('Medical history / allergies', 'medical_history'),
    { onSubmit: async (v) => { const r = await post('/profiles', v); await reloadProfiles(); S.pid = r.id; toast('Profile created', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-act=edit]', () => modal('Edit profile',
    field('Full name', 'name', { value: p.name, required: true }) + field('Date of birth', 'dob', { type: 'date', value: p.dob || '' }) + select('Sex', 'sex', [['', '—'], ['female', 'Female'], ['male', 'Male']], p.sex || '')
    + textarea('Medical history / allergies', 'medical_history', { value: p.medical_history || '' }),
    { onSubmit: async (v) => { await put(`/profiles/${p.id}`, v); await reloadProfiles(); renderPage(); } }));
  on(root, 'click', '[data-act=vac]', () => modal('Add vaccination',
    field('Vaccine', 'vaccine', { required: true }) + field('Dose number', 'dose_no', { type: 'number', value: 1, attrs: 'min="1"' }) + field('Date given', 'given_on', { type: 'date', required: true, attrs: `max="${todayStr()}"` }) + field('Notes', 'notes'),
    { onSubmit: async (v) => { await post(`/profiles/${p.id}/vaccinations`, v); renderPage(); } }));
}
export { profilePage as profile };

/* ============================ MEDICATIONS ============================ */
export async function meds(root) {
  const p = profile();
  const d = await get(`/profiles/${p.id}/medications`);
  const byDay = {};
  for (const x of d.doses) (byDay[x.scheduled_at.slice(0, 10)] ||= []).push(x);
  const days = Object.keys(byDay).sort().reverse();
  const medForm = (m = {}) => field('Medication name', 'name', { value: m.name, required: true }) + field('Dosage', 'dosage', { value: m.dosage, required: true, hint: 'e.g. 5 mg, 1 tablet' })
    + field('Administration times', 'times', { value: m.times, required: true, hint: 'HH:MM separated by commas, e.g. 08:00,20:00' })
    + (m.id ? '' : `<div class="row">${field('Start date', 'start_date', { type: 'date', value: todayStr() })}${field('End date (optional)', 'end_date', { type: 'date' })}</div>`)
    + field('Reminder window (minutes)', 'reminder_window_min', { type: 'number', value: m.reminder_window_min ?? 30, attrs: 'min="1" max="240"', hint: 'If the dose is not confirmed within this time, caregivers are alerted.' })
    + checkbox('This is a pain medication (analgesic)', 'is_analgesic', !!m.is_analgesic);
  root.innerHTML = `<div class="pagehead"><div><h1>Medications</h1><p>${esc(p.name)} · reminders go to the patient and caregivers; unconfirmed doses are escalated.</p></div>${canWrite() ? '<button class="btn" data-act="add">+ Add medication</button>' : ''}</div>
  <section class="card" style="margin-bottom:16px"><h2>Schedule</h2>${d.medications.length ? `<div class="tablewrap"><table><tr><th>Medication</th><th>Dosage</th><th>Times</th><th>Period</th><th>Window</th><th></th></tr>
    ${d.medications.map((m) => `<tr><td><b>${esc(m.name)}</b>${m.is_analgesic ? ' ' + badge('low', 'Analgesic') : ''}</td><td>${esc(m.dosage)}</td><td>${esc(m.times.split(',').join(' · '))}</td><td class="small">${esc(m.start_date)} → ${esc(m.end_date || 'ongoing')}</td><td>${m.reminder_window_min} min</td>
    <td class="right">${canWrite() ? `<button class="btn sm sec" data-edit="${m.id}">Edit</button> <button class="btn sm ghost" data-del="${m.id}">Stop</button>` : ''}</td></tr>`).join('')}</table></div>` : empty('No medications scheduled')}</section>
  <section class="card"><h2>Dose log — last 7 days</h2>${days.length ? days.map((day) => `<h3 style="margin-top:12px">${day === d.today ? 'Today' : day}</h3><ul class="list">${byDay[day].map((x) => `<li><span><b>${esc(x.scheduled_at.slice(11))}</b> ${esc(x.med_name)} <span class="muted">${esc(x.dosage)}</span></span>
    <span>${badge(x.status)} ${x.taken_at ? `<span class="muted small">at ${esc(x.taken_at.slice(11, 16))}</span>` : ''} ${x.status !== 'taken' && canWrite() ? `<button class="btn sm" data-taken="${x.id}">Mark taken</button>` : ''}</span></li>`).join('')}</ul>`).join('') : empty('No doses yet')}</section>`;
  on(root, 'click', '[data-act=add]', () => modal('Add medication', medForm(), { onSubmit: async (v) => { await post(`/profiles/${p.id}/medications`, v); toast('Medication added', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-edit]', (el) => { const m = d.medications.find((x) => x.id === Number(el.dataset.edit));
    modal('Edit medication', medForm(m), { onSubmit: async (v) => { await put(`/medications/${m.id}`, v); renderPage(); } }); });
  on(root, 'click', '[data-del]', (el) => confirmBox('Stop this medication? Past dose history is kept.', async () => { await del(`/medications/${el.dataset.del}`); renderPage(); }, 'Stop medication'));
  on(root, 'click', '[data-taken]', (el) => run(() => post(`/doses/${el.dataset.taken}/taken`), 'Dose marked as taken'));
}

/* ============================ APPOINTMENTS ============================ */
export async function appts(root) {
  const p = profile();
  const [a, docs] = await Promise.all([get(`/profiles/${p.id}/appointments`), get('/doctors')]);
  const upcoming = a.appointments.filter((x) => x.status === 'scheduled').sort((x, y) => x.scheduled_at.localeCompare(y.scheduled_at));
  const past = a.appointments.filter((x) => x.status !== 'scheduled');
  const now = new Date().toLocaleString('sv-SE').slice(0, 16);
  root.innerHTML = `<div class="pagehead"><div><h1>Appointments</h1><p>${esc(p.name)}</p></div>${canWrite() ? '<button class="btn" data-act="book">+ Book appointment</button>' : ''}</div>
  <section class="card" style="margin-bottom:16px"><h2>Upcoming</h2>${upcoming.length ? `<ul class="list">${upcoming.map((x) => `<li><span><b>${esc(fmtLocal(x.scheduled_at))}</b> ${x.expedited ? badge('high', 'Expedited') : ''}<br>${esc(x.purpose)} <span class="muted small">${esc(x.doctor_name || 'No doctor selected')}</span></span>
    <span>${canWrite() ? `${x.scheduled_at <= now ? `<button class="btn sm" data-att="${x.id}:attended">Attended</button> <button class="btn sm ghost" data-att="${x.id}:missed">Missed</button>` : ''} <button class="btn sm sec" data-edit="${x.id}">Reschedule</button> <button class="btn sm ghost" data-cancel="${x.id}">Cancel</button>` : ''}</span></li>`).join('')}</ul>` : empty('No upcoming appointments')}</section>
  <section class="card"><h2>History</h2>${past.length ? `<div class="tablewrap"><table><tr><th>Date</th><th>Purpose</th><th>Doctor</th><th>Status</th></tr>${past.map((x) => `<tr><td>${esc(fmtLocal(x.scheduled_at))}</td><td>${esc(x.purpose)}</td><td>${esc(x.doctor_name || '')}</td><td>${badge(x.status)} ${x.attendance ? badge(x.attendance) : ''}</td></tr>`).join('')}</table></div>` : empty('No past appointments')}</section>`;

  on(root, 'click', '[data-act=book]', () => {
    const m = modal('Book an appointment',
      select('Doctor', 'doctor_user_id', docs.doctors.map((d) => [d.id, `${d.name} (${cap(d.role)}${d.organization ? ' – ' + d.organization : ''})`]))
      + field('Date', 'date', { type: 'date', required: true, attrs: `min="${todayStr()}"` }) + `<label for="f_time">Available time</label><select id="f_time" name="time" required><option value="">Choose a date first</option></select>`
      + field('Purpose of the visit', 'purpose', { required: true }),
      { submitLabel: 'Book', onSubmit: async (v) => { await post(`/profiles/${p.id}/appointments`, { doctor_user_id: v.doctor_user_id, scheduled_at: `${v.date} ${v.time}`, purpose: v.purpose }); toast('Appointment booked', 'ok'); renderPage(); } });
    const load = async () => {
      const f = m.form, date = f.date.value, doc = f.doctor_user_id.value; if (!date || !doc) return;
      const { slots } = await get(`/doctors/${doc}/slots?date=${date}`);
      f.time.innerHTML = slots.length ? slots.map((s) => `<option>${s}</option>`).join('') : '<option value="">No free slots — choose another day</option>';
    };
    m.form.date.onchange = load; m.form.doctor_user_id.onchange = load;
  });
  on(root, 'click', '[data-edit]', (el) => { const x = a.appointments.find((y) => y.id === Number(el.dataset.edit));
    modal('Reschedule', field('New date and time', 'scheduled_at', { type: 'datetime-local', value: x.scheduled_at.replace(' ', 'T'), required: true }) + field('Purpose', 'purpose', { value: x.purpose, required: true }),
      { onSubmit: async (v) => { await put(`/appointments/${x.id}`, v); toast('Appointment updated', 'ok'); renderPage(); } }); });
  on(root, 'click', '[data-cancel]', (el) => confirmBox('Cancel this appointment?', async () => { await put(`/appointments/${el.dataset.cancel}`, { status: 'cancelled' }); renderPage(); }, 'Cancel appointment'));
  on(root, 'click', '[data-att]', (el) => { const [id, v] = el.dataset.att.split(':'); run(() => post(`/appointments/${id}/attendance`, { attendance: v }), 'Attendance recorded'); });
}

/* ============================ DAILY CHECK-IN ============================ */
export async function checkin(root) {
  const p = profile();
  const c = await get(`/profiles/${p.id}/checkins`);
  root.innerHTML = `<div class="pagehead"><div><h1>Daily check-in</h1><p>${esc(p.name)} · due at ${esc(c.settings.checkin_time)}; caregivers are alerted if it is missed after ${c.settings.checkin_window_min} minutes.</p></div></div>
  <div class="grid g2"><section class="card"><h2>Today</h2>${c.today ? `<p>Submitted ${badge(c.today.status)}</p><p class="muted">${esc(c.today.notes || '')}</p>` : canWrite() ? `<form id="chk">
      <label>How are you feeling today?</label>${['good', 'fair', 'poor'].map((s, i) => `<label class="check"><input type="radio" name="status" value="${s}" ${i === 0 ? 'checked' : ''}> ${cap(s)}</label>`).join('')}
      ${textarea('Notes (optional)', 'notes', { rows: 2 })}<button class="btn" style="margin-top:10px">Submit check-in</button></form>` : empty('Not submitted yet')}</section>
  ${canWrite() ? `<section class="card"><h2>Check-in settings</h2><form id="cs">${field('Daily check-in time', 'checkin_time', { type: 'time', value: c.settings.checkin_time })}${field('Completion period (minutes)', 'checkin_window_min', { type: 'number', value: c.settings.checkin_window_min, attrs: 'min="5" max="720"' })}<button class="btn sec" style="margin-top:10px">Save settings</button></form></section>` : ''}</div>
  <section class="card" style="margin-top:16px"><h2>History</h2>${c.history.length ? `<div class="tablewrap"><table><tr><th>Date</th><th>Status</th><th>Notes</th></tr>${c.history.map((h) => `<tr><td>${esc(h.day)}</td><td>${badge(h.status)}</td><td>${esc(h.notes || '')}</td></tr>`).join('')}</table></div>` : empty('No check-ins yet')}</section>`;
  const chk = $('#chk', root);
  if (chk) chk.onsubmit = (e) => { e.preventDefault(); const f = new FormData(chk); run(() => post(`/profiles/${p.id}/checkins`, { status: f.get('status'), notes: f.get('notes') }), 'Check-in submitted'); };
  const cs = $('#cs', root);
  if (cs) cs.onsubmit = (e) => { e.preventDefault(); const f = new FormData(cs); run(() => put(`/profiles/${p.id}/checkin-settings`, Object.fromEntries(f)), 'Settings saved'); };
}

/* ============================ ACTIVITY ============================ */
export async function activity(root) {
  const p = profile();
  const a = await get(`/profiles/${p.id}/activity`);
  root.innerHTML = `<div class="pagehead"><div><h1>Activity monitoring</h1><p>${esc(p.name)} · data from the wearable device; abnormal patterns alert caregivers.</p></div>${canWrite() ? '<button class="btn" data-act="add">+ Add activity reading</button>' : ''}</div>
  <div class="grid g2"><section class="card"><h2>Steps</h2><div class="chartbox" style="height:240px"><canvas id="stepsChart"></canvas></div></section>
  ${canWrite() ? `<section class="card"><h2>Detection criteria</h2><form id="crit">${field('Minimum daily steps', 'min_daily_steps', { type: 'number', value: a.criteria.min_daily_steps, attrs: 'min="0"' })}${field('Maximum inactivity (minutes)', 'max_inactive_min', { type: 'number', value: a.criteria.max_inactive_min, attrs: 'min="10"' })}<button class="btn sec" style="margin-top:10px">Save criteria</button></form></section>` : ''}</div>
  <div class="grid g2" style="margin-top:16px"><section class="card"><h2>Alerts</h2>${a.alerts.length ? `<ul class="list">${a.alerts.map((x) => `<li><span>${badge('high', 'Alert')} ${esc(x.reason)}</span><span class="muted small">${fmtUtc(x.detected_at)}</span></li>`).join('')}</ul>` : empty('No abnormal activity detected')}</section>
  <section class="card"><h2>Readings</h2>${a.data.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Steps</th><th>Inactive</th><th>Fall</th><th>Source</th></tr>${a.data.slice(0, 15).map((r) => `<tr><td>${esc(fmtLocal(r.recorded_at))}</td><td>${r.steps}</td><td>${r.inactive_min} min</td><td>${r.fall_detected ? badge('high', 'Fall') : '—'}</td><td>${esc(r.source)}</td></tr>`).join('')}</table></div>` : empty('No readings yet')}</section></div>`;
  const rows = [...a.data].reverse().slice(-14);
  if (rows.length) drawChart($('#stepsChart', root), { type: 'bar', data: { labels: rows.map((r) => fmtLocal(r.recorded_at).slice(5)), datasets: [{ label: 'Steps', data: rows.map((r) => r.steps), backgroundColor: COLORS[0] }, { label: `Minimum (${a.criteria.min_daily_steps})`, type: 'line', data: rows.map(() => a.criteria.min_daily_steps), borderColor: COLORS[1], pointRadius: 0, borderDash: [6, 4] }] }, options: { maintainAspectRatio: false } });
  const crit = $('#crit', root);
  if (crit) crit.onsubmit = (e) => { e.preventDefault(); run(() => put(`/profiles/${p.id}/activity-criteria`, Object.fromEntries(new FormData(crit))), 'Criteria saved'); };
  on(root, 'click', '[data-act=add]', () => modal('Add activity reading',
    field('Steps', 'steps', { type: 'number', value: 3000, attrs: 'min="0"' }) + field('Inactive minutes', 'inactive_min', { type: 'number', value: 30, attrs: 'min="0"' })
    + checkbox('Daily summary (also compare steps with the minimum)', 'daily_summary') + checkbox('Fall detected', 'fall_detected'),
    { onSubmit: async (v) => { const r = await post(`/profiles/${p.id}/activity`, { ...v, steps: Number(v.steps), inactive_min: Number(v.inactive_min) }); toast(r.alerts.length ? `Alert sent to caregivers: ${r.alerts.join('; ')}` : 'Reading saved', r.alerts.length ? 'err' : 'ok'); renderPage(); } }));
}
