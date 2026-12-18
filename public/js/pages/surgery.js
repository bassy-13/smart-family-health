// Surgical recovery: Post-Surgery Care Mode (pain tracking, rehabilitation, home-nurse visits, episode management).
import { get, post, put } from '../api.js';
import { esc, on, toast, badge, empty, fmtLocal, fmtUtc, cap, field, textarea, select, checkbox, modal, confirmBox, drawChart, COLORS, ts, shortDate, nowInput, $ } from '../ui.js';
import { S, profile, canWrite, reloadProfiles, renderPage } from '../main.js';

const run = async (fn, okMsg) => { try { await fn(); if (okMsg) toast(okMsg, 'ok'); renderPage(); } catch (e) { toast(e.message, 'err'); } };
let tab = 'pain';

export async function recovery(root) {
  const p = profile();
  const { episodes } = await get(`/profiles/${p.id}/episodes`);
  const ep = episodes.find((e) => e.status === 'active');
  const role = S.user.role;
  if (!ep) {
    root.innerHTML = `<div class="pagehead"><div><h1>Surgical recovery</h1><p>${esc(p.name)}</p></div>${role === 'surgeon' && canWrite() ? '<button class="btn" data-act="start">Activate Post-Surgery Care Mode</button>' : ''}</div>
    <section class="card">${episodes.length ? `<h2>Past recovery episodes</h2><ul class="list">${episodes.map((e) => `<li><span><b>${esc(e.procedure_name)}</b><br><span class="muted small">${esc(e.completion_notes || '')}</span></span>${badge('completed', 'Completed ' + fmtUtc(e.completed_at))}</li>`).join('')}</ul>` : empty('No active recovery episode. A surgeon can activate Post-Surgery Care Mode for this patient.')}</section>`;
    on(root, 'click', '[data-act=start]', () => modal('Activate Post-Surgery Care Mode',
      field('Surgical procedure', 'procedure_name', { required: true }) + textarea('Expected recovery milestones', 'milestones', { rows: 2 }) + `<div class="row">${field('Target recovery (days)', 'target_days', { type: 'number', value: 21, attrs: 'min="1"' })}${field('Critical pain threshold (NRS)', 'pain_threshold', { type: 'number', value: 7, attrs: 'min="1" max="9"' })}</div>`
      + `<div class="row">${field('Pain evaluation every (hours)', 'pain_interval_hours', { type: 'number', value: 6, attrs: 'min="1"' })}${field('Vital signs every (hours)', 'vitals_frequency_hours', { type: 'number', value: 12, attrs: 'min="1"' })}</div>`,
      { submitLabel: 'Activate', onSubmit: async (v) => { await post(`/profiles/${p.id}/episodes`, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ['procedure_name', 'milestones'].includes(k) ? x : Number(x)]))); await reloadProfiles(); renderPage(); } }));
    return;
  }
  const [tl, rh, vs] = await Promise.all([get(`/episodes/${ep.id}/timeline`), get(`/episodes/${ep.id}/rehab`), get(`/episodes/${ep.id}/visits`)]);
  const dayNo = Math.max(1, Math.ceil((Date.now() - new Date(ep.started_at.replace(' ', 'T') + 'Z').getTime()) / 86400000));
  root.innerHTML = `<div class="pagehead"><div><h1>${esc(ep.procedure_name)}</h1><p>${esc(p.name)} · day ${dayNo} of ${ep.target_days} · critical pain threshold NRS &gt; ${ep.pain_threshold} · pain check every ${ep.pain_interval_hours} h</p>${ep.milestones ? `<p class="small">🎯 ${esc(ep.milestones)}</p>` : ''}</div>
    ${role === 'surgeon' && canWrite() ? '<div class="row tight"><button class="btn sec" data-act="cfg">Configure</button><button class="btn danger" data-act="done">Complete recovery</button></div>' : ''}</div>
  <div class="tabs"><button data-tab="pain" class="${tab === 'pain' ? 'on' : ''}">Pain & analgesics</button><button data-tab="rehab" class="${tab === 'rehab' ? 'on' : ''}">Rehabilitation${rh.adherence !== null ? ` (${rh.adherence}%)` : ''}</button><button data-tab="visits" class="${tab === 'visits' ? 'on' : ''}">Nurse visits (${vs.visits.length})</button></div>
  ${tab === 'pain' ? `<div class="grid g2"><section class="card"><h2>Pain score vs analgesic intake ${canWrite() ? '<button class="btn sm" data-act="pain">+ Log pain</button>' : ''}</h2><div class="chartbox"><canvas id="painChart"></canvas></div><p class="muted small">Red line = critical threshold. Triangles = analgesic doses taken.</p></section>
    <section class="card"><h2>Pain log</h2>${tl.pain.length ? `<div class="tablewrap"><table><tr><th>When</th><th>NRS</th><th>State</th></tr>${[...tl.pain].reverse().slice(0, 14).map((x) => `<tr><td>${esc(fmtLocal(x.logged_at))}</td><td>${badge(x.nrs > ep.pain_threshold ? 'high' : x.nrs >= 4 ? 'medium' : 'low', x.nrs + ' / 10')}</td><td>${esc(cap(x.state))}</td></tr>`).join('')}</table></div>` : empty('No pain scores yet')}</section></div>` : ''}
  ${tab === 'rehab' ? `<div class="grid g2"><section class="card"><h2>Regimen ${role === 'surgeon' && canWrite() ? '<button class="btn sm" data-act="reg">+ Exercise</button>' : ''}</h2>
      <div class="stat">${rh.adherence ?? '–'}<small>% adherence, last 7 days (${rh.sessions_counted} sessions)</small></div><div class="bar ${rh.adherence >= 80 ? 'done' : ''}"><i style="width:${rh.adherence || 0}%"></i></div><p class="muted small">Completed = 1, partial = 0.5, deferred = 0.</p>
      ${rh.regimens.filter((r) => r.active).map((r) => `<p><b>${esc(r.exercise)}</b> — ${r.repetitions} repetitions at ${esc(r.times.split(',').join(', '))}</p>`).join('')}</section>
    <section class="card"><h2>Sessions</h2>${rh.sessions.length ? `<ul class="list">${rh.sessions.slice(0, 14).map((s) => `<li><span><b>${esc(fmtLocal(s.scheduled_at))}</b> ${esc(s.exercise)}<br><span class="muted small">${esc(s.reason || '')}</span></span><span>${badge(s.status)} ${s.status === 'pending' && canWrite() && role !== 'surgeon' ? `<button class="btn sm" data-log="${s.id}">Log</button>` : ''}</span></li>`).join('')}</ul>` : empty('No sessions yet')}</section></div>` : ''}
  ${tab === 'visits' ? `<section class="card"><h2>Home-nurse visit assessments ${role === 'nurse' ? '<button class="btn sm" data-act="visit">+ New visit</button>' : ''}</h2>${vs.visits.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Nurse</th><th>Mobility</th><th>Dressing</th><th>Vitals</th><th>Notes</th></tr>${vs.visits.map((v) => `<tr><td class="small">${fmtUtc(v.visited_at)}</td><td>${esc(v.nurse_name)}</td><td>${esc(cap(v.mobility))}</td><td>${badge(v.dressing === 'clean_dry' ? 'taken' : 'high', cap(v.dressing))}</td><td class="small">${[v.systolic && `${v.systolic}/${v.diastolic ?? '–'} mmHg`, v.heart_rate && `${v.heart_rate} bpm`, v.temperature && `${v.temperature} °C`].filter(Boolean).join(' · ') || '—'}</td><td>${esc(v.notes || '')}</td></tr>`).join('')}</table></div>` : empty('No visits recorded')}</section>` : ''}`;

  on(root, 'click', '[data-tab]', (el) => { tab = el.dataset.tab; renderPage(); });
  if (tab === 'pain' && (tl.pain.length)) {
    const pts = tl.pain.map((x) => ({ x: ts(x.logged_at), y: x.nrs }));
    drawChart($('#painChart', root), { type: 'line', data: { datasets: [
      { label: 'Pain (NRS)', data: pts, borderColor: COLORS[1], backgroundColor: COLORS[1], tension: .2, pointRadius: 4 },
      { label: 'Critical threshold', data: [{ x: pts[0].x, y: ep.pain_threshold }, { x: pts[pts.length - 1].x, y: ep.pain_threshold }], borderColor: '#999', borderDash: [6, 4], pointRadius: 0 },
      { label: 'Analgesic taken', type: 'scatter', data: tl.analgesics.map((a) => ({ x: ts(a.at), y: 0.4 })), pointStyle: 'triangle', pointRadius: 7, backgroundColor: COLORS[0], borderColor: COLORS[0] }] },
      options: { maintainAspectRatio: false, parsing: false, scales: { y: { min: 0, max: 10 }, x: { type: 'linear', ticks: { callback: shortDate, maxTicksLimit: 6 } } } } });
  }
  on(root, 'click', '[data-act=pain]', () => modal('Log pain score', field('Pain right now (0 none – 10 worst)', 'nrs', { type: 'number', value: 3, required: true, attrs: 'min="0" max="10"' }) + select('Measured', 'state', [['rest', 'At rest'], ['movement', 'During movement']]),
    { onSubmit: async (v) => { const r = await post(`/episodes/${ep.id}/pain`, { nrs: Number(v.nrs), state: v.state }); toast(r.flag_raised ? 'Pain is persistently high — your surgical team was alerted' : 'Pain score saved', r.flag_raised ? 'err' : 'ok'); renderPage(); } }));
  on(root, 'click', '[data-log]', (el) => { const m = modal('Log rehabilitation session', select('Outcome', 'status', [['completed', 'Completed'], ['partial', 'Partially completed'], ['deferred', 'Deferred']]) + field('Reason (required if not completed)', 'reason'),
    { onSubmit: async (v) => { await post(`/rehab-sessions/${el.dataset.log}/log`, v); renderPage(); } }); });
  on(root, 'click', '[data-act=reg]', () => modal('Add rehabilitation exercise', field('Exercise', 'exercise', { required: true }) + field('Repetitions per session', 'repetitions', { type: 'number', value: 10, attrs: 'min="1"' }) + field('Session times', 'times', { value: '10:00,17:00', hint: 'HH:MM, comma separated' }),
    { onSubmit: async (v) => { await post(`/episodes/${ep.id}/rehab`, { ...v, repetitions: Number(v.repetitions) }); renderPage(); } }));
  on(root, 'click', '[data-act=cfg]', () => modal('Monitoring configuration', textarea('Milestones', 'milestones', { value: ep.milestones || '', rows: 2 }) + `<div class="row">${field('Target days', 'target_days', { type: 'number', value: ep.target_days })}${field('Pain threshold', 'pain_threshold', { type: 'number', value: ep.pain_threshold, attrs: 'min="1" max="9"' })}</div><div class="row">${field('Pain check (hours)', 'pain_interval_hours', { type: 'number', value: ep.pain_interval_hours })}${field('Vitals (hours)', 'vitals_frequency_hours', { type: 'number', value: ep.vitals_frequency_hours })}</div>`,
    { onSubmit: async (v) => { await put(`/episodes/${ep.id}`, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'milestones' ? x : Number(x)]))); renderPage(); } }));
  on(root, 'click', '[data-act=done]', () => modal('Complete recovery episode', '<p class="muted">All recovery records are kept. Regular monitoring resumes.</p>' + checkbox('Recovery completion criteria are met', 'criteria_met') + textarea('Completion notes', 'completion_notes', { required: true }),
    { submitLabel: 'Complete', onSubmit: async (v) => { await post(`/episodes/${ep.id}/complete`, v); await reloadProfiles(); renderPage(); } }));
  on(root, 'click', '[data-act=visit]', () => modal('Home-nurse visit assessment', `<div class="row">${select('Mobility', 'mobility', [['independent', 'Independent'], ['assisted', 'Needs assistance'], ['bed_bound', 'Bed-bound']])}${select('Dressing condition', 'dressing', [['clean_dry', 'Clean & dry'], ['needs_change', 'Needs change'], ['signs_of_infection', 'Signs of infection']])}</div>`
    + `<div class="row">${field('Systolic', 'systolic', { type: 'number' })}${field('Diastolic', 'diastolic', { type: 'number' })}</div><div class="row">${field('Heart rate', 'heart_rate', { type: 'number' })}${field('Temperature °C', 'temperature', { type: 'number', attrs: 'step="0.1"' })}</div>` + textarea('Notes', 'notes', { rows: 2 }),
    { onSubmit: async (v) => { await post(`/episodes/${ep.id}/visits`, v); toast('Visit saved', 'ok'); renderPage(); } }));
}
