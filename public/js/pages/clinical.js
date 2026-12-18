// Clinician pages: patient list, clinical flags + review workflow, trend dashboard, decision history, appointments.
import { get, post } from '../api.js';
import { esc, on, toast, badge, empty, fmtLocal, fmtUtc, cap, age, field, textarea, select, modal, drawChart, COLORS, ts, shortDate, todayStr, $ } from '../ui.js';
import { S, profile, isClin, renderPage } from '../main.js';

const LABEL = { systolic: 'Systolic BP (mmHg)', diastolic: 'Diastolic BP (mmHg)', heart_rate: 'Heart rate (bpm)', temperature: 'Temperature (°C)', spo2: 'SpO₂ (%)', weight: 'Weight (kg)' };

export async function patients(root) {
  const d = await get('/staff/patients');
  root.innerHTML = `<div class="pagehead"><div><h1>${S.user.role === 'nurse' ? 'My patients' : 'Patients'}</h1><p>Shown only when the patient shared their record with ${esc(S.org?.name || 'the hospital')} and the administrator assigned you.</p></div></div>
  <section class="card">${d.patients.length ? `<div class="tablewrap"><table><tr><th>Patient</th><th>Type</th><th>Age</th><th>Access</th><th>Status</th><th></th></tr>${d.patients.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td>${esc(cap(x.kind))}</td><td>${age(x.dob)}</td>
    <td><span class="pill">${esc(x.access)}</span> <span class="muted small">${x.scope === 'all' ? 'all data' : esc(x.scope)}</span></td><td>${x.open_flags ? badge('high', x.open_flags + ' open flag(s)') : ''} ${x.episode ? badge('low', 'Post-surgery: ' + x.episode.procedure_name) : ''}</td>
    <td class="right"><button class="btn sm" data-open="${x.id}">Open record</button></td></tr>`).join('')}</table></div>` : empty('No patients assigned to you yet')}</section>`;
  on(root, 'click', '[data-open]', async (el) => { S.pid = Number(el.dataset.open); try { sessionStorage.setItem('sfh_pid', S.pid); } catch { /* ignore */ } location.hash = isClin() ? '#/trends' : '#/meds'; });
}

let flagFilter = { status: '', priority: '' };
export async function flags(root) {
  const qs = new URLSearchParams(Object.entries(flagFilter).filter(([, v]) => v)).toString();
  const d = await get(`/clinical/flags?${qs}`);
  root.innerHTML = `<div class="pagehead"><div><h1>Clinical flags</h1><p>Rule-based review flags for your patients. A flag is a prompt to review — never a diagnosis.</p></div></div>
  <form class="card row" id="ff" style="margin-bottom:14px">${select('Status', 'status', [['', 'All'], ['new', 'New'], ['follow_up', 'Follow-up'], ['reviewed', 'Reviewed'], ['no_action', 'No action']], flagFilter.status)}${select('Priority', 'priority', [['', 'All'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']], flagFilter.priority)}<div class="row tight"><button class="btn sec">Apply</button></div></form>
  <div class="grid">${d.flags.map((f) => `<a class="card flagcard ${f.priority}" href="#/flag/${f.id}" style="text-decoration:none;color:inherit"><div class="row tight" style="justify-content:space-between"><span>${badge(f.priority)} ${badge(f.status)} ${f.audience === 'surgeon' ? badge('low', 'Surgical') : ''}</span><span class="muted small">${fmtUtc(f.created_at)}</span></div>
    <h3 style="margin-top:6px">${esc(f.patient_name)}</h3><div>${esc(f.reason)}</div><div class="muted small">Criterion: ${esc(f.criterion)}${f.pending_action ? ' · Pending: ' + esc(f.pending_action) : ''}</div></a>`).join('') || `<div class="card">${empty('No flags match')}</div>`}</div>`;
  const f = $('#ff', root); f.onsubmit = (e) => { e.preventDefault(); flagFilter = Object.fromEntries(new FormData(f)); renderPage(); };
}

export async function flag(root, _S, id) {
  const d = await get(`/clinical/flags/${id}`);
  const f = d.flag, det = f.details || {};
  root.innerHTML = `<div class="pagehead"><div><a href="#/flags" class="small">← All flags</a><h1>${esc(f.patient_name)}</h1><p>${badge(f.priority)} ${badge(f.status)} · created ${fmtUtc(f.created_at)}</p></div></div>
  <div class="grid g2"><section class="card flagcard ${f.priority}"><h2>Why this was flagged</h2><dl class="kv"><dt>Reason</dt><dd>${esc(f.reason)}</dd><dt>Criterion matched</dt><dd>${esc(f.criterion)}</dd><dt>Rule code</dt><dd>${esc(f.rule_code)}</dd><dt>Pending action</dt><dd>${esc(f.pending_action || '—')}</dd></dl>
    ${det.history?.length ? `<h3 style="margin-top:14px">Recent history</h3><table><tr><th>When</th><th>Value</th></tr>${det.history.map((h) => `<tr><td>${esc(fmtLocal(h.recorded_at))}</td><td>${h.value} ${esc(h.unit || '')}</td></tr>`).join('')}</table>` : ''}
    ${det.pain?.length ? `<h3 style="margin-top:14px">Recent pain scores</h3><table><tr><th>When</th><th>NRS</th><th>State</th></tr>${det.pain.map((h) => `<tr><td>${esc(fmtLocal(h.logged_at))}</td><td>${h.nrs}</td><td>${esc(h.state)}</td></tr>`).join('')}</table>` : ''}
    ${det.symptoms?.length ? `<h3 style="margin-top:14px">Related symptoms</h3><ul class="list">${det.symptoms.map((s) => `<li><span>${esc(s.description)}</span><span class="muted small">${s.severity}/10 · ${esc(fmtLocal(s.occurred_at))}</span></li>`).join('')}</ul>` : ''}</section>
  <section class="card"><h2>Your decision</h2><form id="rv">${select('Triage decision', 'decision', [['reviewed', 'Reviewed — no further action needed'], ['follow_up', 'Needs follow-up'], ['no_action', 'No action — false alarm']])}${textarea('Clinical rationale', 'rationale', { required: true, rows: 2 })}${textarea('Review notes', 'notes', { rows: 2 })}<button class="btn" style="margin-top:10px">Record decision</button></form>
    <h3 style="margin-top:18px">Follow-up</h3><div class="row tight"><button class="btn sec sm" data-act="task">Create follow-up task</button><button class="btn sec sm" data-act="expedite">Schedule expedited appointment</button><a class="btn ghost sm" href="#/trends" data-pid="${f.profile_id}">View trends</a></div></section></div>
  <div class="grid g2" style="margin-top:16px"><section class="card"><h2>Decision history for this flag</h2>${d.reviews.length ? `<ul class="list">${d.reviews.map((r) => `<li style="align-items:flex-start"><span><b>${esc(r.clinician_name)}</b> ${badge(r.decision)}<br>${esc(r.rationale || '')}<br><span class="muted small">${esc(r.notes || '')}</span></span><span class="muted small">${fmtUtc(r.created_at)}</span></li>`).join('')}</ul>` : empty('No decisions recorded yet')}</section>
  <section class="card"><h2>Follow-up tasks</h2>${d.tasks.length ? `<ul class="list">${d.tasks.map((t) => `<li><span>${esc(t.title)}</span><span class="muted small">${esc(t.due_date || '')}</span></li>`).join('')}</ul>` : empty('No tasks')}</section></div>`;
  $('#rv', root).onsubmit = async (e) => { e.preventDefault(); try { await post(`/clinical/flags/${id}/review`, Object.fromEntries(new FormData(e.target))); toast('Decision recorded', 'ok'); renderPage(); } catch (er) { toast(er.message, 'err'); } };
  on(root, 'click', '[data-pid]', (el) => { S.pid = Number(el.dataset.pid); });
  on(root, 'click', '[data-act=task]', () => modal('Create follow-up task', field('Task', 'title', { required: true }) + field('Due date', 'due_date', { type: 'date', attrs: `min="${todayStr()}"` }), { onSubmit: async (v) => { await post(`/clinical/flags/${id}/tasks`, v); toast('Task created', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-act=expedite]', () => modal('Expedited appointment', field('Date and time', 'scheduled_at', { type: 'datetime-local', required: true }), { submitLabel: 'Schedule', onSubmit: async (v) => { await post(`/clinical/flags/${id}/expedite`, v); toast('Appointment scheduled and patient notified', 'ok'); renderPage(); } }));
}

export async function trends(root) {
  const p = profile();
  const from = sessionStorage.getItem('sfh_tf') || '', to = sessionStorage.getItem('sfh_tt') || '';
  const d = await get(`/profiles/${p.id}/trends?from=${from}&to=${to}`);
  root.innerHTML = `<div class="pagehead"><div><h1>Health trends</h1><p>${esc(p.name)} · vital measurements over time with clinical flags marked.</p></div></div>
  <form class="card row" id="tf" style="margin-bottom:14px">${field('From', 'from', { type: 'date', value: from })}${field('To', 'to', { type: 'date', value: to })}<div class="row tight"><button class="btn sec">Apply range</button></div></form>
  ${d.empty ? `<div class="card empty">${esc(d.message)}</div>` : `<div class="grid g2">${Object.keys(d.series).map((t) => `<section class="card"><h2>${LABEL[t] || t}</h2><div class="chartbox" style="height:240px"><canvas id="c_${t}"></canvas></div></section>`).join('')}</div>
  <section class="card" style="margin-top:16px"><h2>Flags in this period</h2>${d.flags.length ? `<ul class="list">${d.flags.map((f) => `<li><span>${badge(f.priority)} <a href="#/flag/${f.id}">${esc(f.reason)}</a></span><span class="muted small">${fmtUtc(f.created_at)}</span></li>`).join('')}</ul>` : empty('No flags in this period')}</section>`}`;
  $('#tf', root).onsubmit = (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); sessionStorage.setItem('sfh_tf', v.from); sessionStorage.setItem('sfh_tt', v.to); renderPage(); };
  Object.entries(d.series).forEach(([t, pts], i) => {
    const maxY = Math.max(...pts.map((x) => x.y));
    drawChart($(`#c_${t}`, root), { type: 'line', data: { datasets: [
      { label: LABEL[t], data: pts.map((x) => ({ x: ts(x.x), y: x.y })), borderColor: COLORS[i % 5], backgroundColor: COLORS[i % 5], tension: .25, pointRadius: 3 },
      ...(d.flags.length ? [{ label: 'Clinical flag', type: 'scatter', data: d.flags.map((f) => ({ x: Date.parse(f.created_at.replace(' ', 'T') + 'Z'), y: maxY })), pointStyle: 'triangle', pointRadius: 8, backgroundColor: '#c62828', borderColor: '#c62828' }] : [])] },
      options: { maintainAspectRatio: false, parsing: false, scales: { x: { type: 'linear', ticks: { callback: shortDate, maxTicksLimit: 7 } } } } });
  });
}

export async function history(root) {
  const d = await get('/clinical/history');
  root.innerHTML = `<div class="pagehead"><div><h1>Decision history</h1><p>Audit trail of every triage decision: who decided, when, and why.</p></div></div>
  <section class="card">${d.history.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Clinician</th><th>Patient</th><th>Flag</th><th>Decision</th><th>Rationale</th></tr>${d.history.map((r) => `<tr><td class="small">${fmtUtc(r.created_at)}</td><td>${esc(r.clinician_name)}</td><td>${esc(r.patient_name)}</td><td><a href="#/flag/${r.flag_id}">${esc(r.rule_code)}</a> ${badge(r.priority)}</td><td>${badge(r.decision)}</td><td>${esc(r.rationale || '')}</td></tr>`).join('')}</table></div>` : empty('No decisions recorded yet')}</section>`;
}

export async function myappts(root) {
  const d = await get('/clinical/appointments');
  root.innerHTML = `<div class="pagehead"><div><h1>My appointments</h1><p>Upcoming appointments booked with you.</p></div></div>
  <section class="card">${d.appointments.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Patient</th><th>Purpose</th><th></th></tr>${d.appointments.map((a) => `<tr><td><b>${esc(fmtLocal(a.scheduled_at))}</b></td><td>${esc(a.patient_name)}</td><td>${esc(a.purpose)}</td><td>${a.expedited ? badge('high', 'Expedited') : ''}</td></tr>`).join('')}</table></div>` : empty('No upcoming appointments')}</section>`;
}
