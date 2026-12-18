// Dashboards: one per role group.
import { get, post, tryGet } from '../api.js';
import { esc, on, toast, badge, empty, fmtLocal, fmtUtc, cap, age, $ } from '../ui.js';
import { S, profile, canWrite, isFamily, isClin, renderPage } from '../main.js';

export async function dashboard(root) {
  if (S.user.role === 'admin') return adminDash(root);
  if (S.user.role === 'nurse' || isClin()) return staffDash(root);
  return familyDash(root);
}

async function familyDash(root) {
  const p = profile();
  if (!p) {
    root.innerHTML = `<div class="card empty"><h2>Welcome, ${esc(S.user.name)}</h2><p>You do not have a health profile yet.</p><a class="btn" href="#/profile">Create a profile</a></div>`;
    return;
  }
  const q = (path) => tryGet(`/profiles/${p.id}/${path}`);
  const [meds, appts, vit, act, chk, ins, tg, sos] = await Promise.all([q('medications'), q('appointments?filter=upcoming'), q('measurements?limit=40'),
    p.kind === 'elderly' ? q('activity') : null, p.kind === 'elderly' ? q('checkins') : null, q('instructions'), q('targets'), q('sos')]);
  const todayDoses = (meds?.doses || []).filter((d) => d.scheduled_at.startsWith(meds.today));
  const latest = {};
  for (const m of vit?.measurements || []) latest[m.type] ||= m;
  const activeSos = sos?.events?.find((e) => e.status === 'active');
  const labels = { systolic: 'Systolic BP', diastolic: 'Diastolic BP', heart_rate: 'Heart rate', temperature: 'Temperature', spo2: 'SpO₂', weight: 'Weight' };

  root.innerHTML = `
  <div class="pagehead"><div><h1>${esc(p.name)}</h1><p>${esc(cap(p.kind))}${p.dob ? ' · ' + age(p.dob) : ''} · access: <span class="pill">${esc(p.access)}</span></p></div>
    ${p.active_episode_id ? `<a class="btn sec" href="#/recovery">🏥 Post-surgery care mode active</a>` : ''}</div>
  ${activeSos ? `<div class="err" style="margin-bottom:14px"><b>SOS active</b> since ${fmtUtc(activeSos.triggered_at)}. <a href="#/emergency">Open emergency page</a></div>` : ''}
  <div class="grid g2">
    <section class="card"><h2>Today's medications <a class="small" href="#/meds">All</a></h2>
      ${todayDoses.length ? `<ul class="list">${todayDoses.map((d) => `<li><span><b>${esc(d.scheduled_at.slice(11))}</b> ${esc(d.med_name)} <span class="muted">${esc(d.dosage)}</span></span>
        <span>${badge(d.status)} ${d.status !== 'taken' && canWrite() ? `<button class="btn sm" data-taken="${d.id}">Mark taken</button>` : ''}</span></li>`).join('')}</ul>` : empty('No doses scheduled today')}</section>
    <section class="card"><h2>Upcoming appointments <a class="small" href="#/appts">All</a></h2>
      ${appts?.appointments?.length ? `<ul class="list">${appts.appointments.slice(0, 4).map((a) => `<li><span><b>${esc(fmtLocal(a.scheduled_at))}</b><br>${esc(a.purpose)} <span class="muted small">${esc(a.doctor_name || '')}</span></span>${a.expedited ? badge('high', 'Expedited') : ''}</li>`).join('')}</ul>` : empty('No upcoming appointments')}</section>
    <section class="card"><h2>Latest vitals <a class="small" href="#/symptoms">Record</a></h2>
      ${Object.keys(latest).length ? `<div class="grid g3">${Object.values(latest).map((m) => `<div><div class="muted small">${labels[m.type]}</div><div class="stat">${esc(m.value)} <small>${esc(m.unit)}</small></div><div class="muted small">${esc(fmtLocal(m.recorded_at))}</div></div>`).join('')}</div>` : empty('No measurements yet')}</section>
    ${p.kind === 'elderly' ? `<section class="card"><h2>Daily check-in <a class="small" href="#/checkin">Open</a></h2>
      ${chk?.today ? `<p>Submitted today: ${badge(chk.today.status)}</p>` : `<p>Not submitted yet — due at <b>${esc(chk?.settings?.checkin_time || '')}</b>.</p>${canWrite() ? '<a class="btn" href="#/checkin">Check in now</a>' : ''}`}
      <h3 style="margin-top:14px">Activity alerts</h3>${act?.alerts?.length ? `<ul class="list">${act.alerts.slice(0, 3).map((a) => `<li><span>${esc(a.reason)}</span><span class="muted small">${fmtUtc(a.detected_at)}</span></li>`).join('')}</ul>` : '<p class="muted">No abnormal activity detected.</p>'}</section>` : ''}
    <section class="card"><h2>Care plan <a class="small" href="#/careplan">Open</a></h2>
      ${(tg?.targets || []).slice(0, 3).map((t) => `<div style="margin-bottom:10px"><div class="row tight" style="justify-content:space-between"><b>${esc(t.title)}</b><span class="small muted">${t.current ?? '–'} / ${t.comparator === 'lte' ? '≤' : '≥'} ${t.target_value} ${esc(t.unit || '')}</span></div><div class="bar ${t.achieved ? 'done' : ''}"><i style="width:${t.percent}%"></i></div></div>`).join('') || ''}
      ${(ins?.instructions || []).slice(0, 2).map((i) => `<p><b>${esc(i.title)}</b><br><span class="muted">${esc(i.description)}</span></p>`).join('') || (tg?.targets?.length ? '' : empty('No care instructions yet'))}</section>
  </div>`;
  on(root, 'click', '[data-taken]', async (el) => {
    try { await post(`/doses/${el.dataset.taken}/taken`); toast('Dose marked as taken', 'ok'); renderPage(); } catch (e) { toast(e.message, 'err'); }
  });
}

async function staffDash(root) {
  const [pt, fl, ap] = await Promise.all([get('/staff/patients'), isClin() ? tryGet('/clinical/flags') : null, isClin() ? tryGet('/clinical/appointments') : null]);
  const open = (fl?.flags || []).filter((f) => ['new', 'follow_up'].includes(f.status));
  const count = (pr) => open.filter((f) => f.priority === pr).length;
  root.innerHTML = `<div class="pagehead"><div><h1>Hello, ${esc(S.user.name)}</h1><p>${esc(S.org?.name || '')} · only patients who shared their record with the hospital <i>and</i> were assigned to you are listed.</p></div></div>
  <div class="grid g3" style="margin-bottom:16px">
    <div class="card"><div class="muted small">My patients</div><div class="stat">${pt.patients.length}</div></div>
    ${isClin() ? `<div class="card"><div class="muted small">Open flags — high</div><div class="stat" style="color:var(--high)">${count('high')}</div></div>
    <div class="card"><div class="muted small">Open flags — medium / low</div><div class="stat">${count('medium') + count('low')}</div></div>` : ''}</div>
  <div class="grid g2">
    <section class="card"><h2>Patients <a class="small" href="#/patients">Open list</a></h2>${pt.patients.length ? `<ul class="list">${pt.patients.map((x) => `<li><span><b>${esc(x.name)}</b> <span class="muted small">${esc(cap(x.kind))} · ${age(x.dob)}</span></span><span>${x.open_flags ? badge('high', x.open_flags + ' open flag(s)') : ''} ${x.episode ? badge('low', 'Post-surgery') : ''}</span></li>`).join('')}</ul>` : empty('No patients assigned to you yet')}</section>
    ${isClin() ? `<section class="card"><h2>Flags awaiting review <a class="small" href="#/flags">All</a></h2>${open.length ? `<ul class="list">${open.slice(0, 5).map((f) => `<li><span>${badge(f.priority)} <a href="#/flag/${f.id}"><b>${esc(f.patient_name)}</b></a><br><span class="muted small">${esc(f.reason)}</span></span></li>`).join('')}</ul>` : empty('Nothing waiting for review')}</section>
    <section class="card"><h2>Upcoming appointments</h2>${ap?.appointments?.length ? `<ul class="list">${ap.appointments.slice(0, 5).map((a) => `<li><span><b>${esc(fmtLocal(a.scheduled_at))}</b> ${esc(a.patient_name)}<br><span class="muted small">${esc(a.purpose)}</span></span>${a.expedited ? badge('high', 'Expedited') : ''}</li>`).join('')}</ul>` : empty('No upcoming appointments')}</section>` : ''}
  </div>`;
}

async function adminDash(root) {
  const [st, staff, pts] = await Promise.all([get('/admin/stats'), get('/admin/staff'), get('/admin/patients')]);
  root.innerHTML = `<div class="pagehead"><div><h1>${esc(S.org?.name || 'Organization')}</h1><p>Hospital administration. Administrators manage accounts and assignments, never clinical data.</p></div></div>
  <div class="grid g3" style="margin-bottom:16px">
    <div class="card"><div class="muted small">Active staff</div><div class="stat">${staff.staff.filter((s) => s.active).length}</div></div>
    <div class="card"><div class="muted small">Patients who shared with us</div><div class="stat">${pts.patients.length}</div></div>
    <div class="card"><div class="muted small">Platform records</div><div class="stat">${st.users + st.profiles + st.measurements}<small> rows (users, profiles, vitals)</small></div></div></div>
  <div class="grid g2"><section class="card"><h2>Staff <a class="small" href="#/staff">Manage</a></h2><ul class="list">${staff.staff.map((s) => `<li><span><b>${esc(s.name)}</b> <span class="muted small">${esc(s.email)}</span></span>${badge(s.role)}</li>`).join('')}</ul></section>
  <section class="card"><h2>Patients <a class="small" href="#/adminpatients">Assign staff</a></h2><ul class="list">${pts.patients.map((x) => `<li><span><b>${esc(x.name)}</b></span><span class="muted small">${x.assigned.map((a) => esc(a.name)).join(', ') || 'Unassigned'}</span></li>`).join('')}</ul></section></div>`;
}
