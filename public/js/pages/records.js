// Health records: symptoms & vitals, wounds, documents, care plan, connected devices.
import { get, post, put, del, download } from '../api.js';
import { esc, on, toast, badge, empty, fmtLocal, fmtUtc, cap, field, textarea, select, modal, confirmBox, drawChart, COLORS, ts, shortDate, todayStr, nowInput, fileToBase64, resizeImage, $ } from '../ui.js';
import { S, profile, canWrite, isClin, renderPage } from '../main.js';

const run = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg, 'ok'); renderPage(); return r; } catch (e) { toast(e.message, 'err'); } };
const LABEL = { systolic: 'Systolic BP', diastolic: 'Diastolic BP', heart_rate: 'Heart rate', temperature: 'Temperature', spo2: 'SpO₂', weight: 'Weight' };
const UNIT = { systolic: 'mmHg', diastolic: 'mmHg', heart_rate: 'bpm', temperature: '°C', spo2: '%', weight: 'kg' };

/* ============================ SYMPTOMS & VITALS ============================ */
let symTab = 'symptoms', symFilter = { from: '', to: '', q: '' };
export async function symptoms(root) {
  const p = profile();
  const qs = new URLSearchParams(Object.entries(symFilter).filter(([, v]) => v)).toString();
  const [s, m] = await Promise.all([get(`/profiles/${p.id}/symptoms?${qs}`), get(`/profiles/${p.id}/measurements`)]);
  root.innerHTML = `<div class="pagehead"><div><h1>Symptoms & vitals</h1><p>${esc(p.name)} · severe or abnormal values are automatically flagged for clinician review.</p></div>
    ${canWrite() ? `<div class="row tight"><button class="btn" data-act="sym">+ Record symptom</button><button class="btn sec" data-act="vit">+ Record vitals</button></div>` : ''}</div>
  <div class="tabs"><button data-tab="symptoms" class="${symTab === 'symptoms' ? 'on' : ''}">Symptoms</button><button data-tab="vitals" class="${symTab === 'vitals' ? 'on' : ''}">Vital measurements</button></div>
  ${symTab === 'symptoms' ? `<form class="card row" id="symFilter" style="margin-bottom:14px">${field('From', 'from', { type: 'date', value: symFilter.from })}${field('To', 'to', { type: 'date', value: symFilter.to })}${field('Symptom contains', 'q', { value: symFilter.q })}<div class="row tight"><button class="btn sec">Filter</button><button class="btn ghost" type="button" data-act="clear">Clear</button></div></form>
    <section class="card">${s.symptoms.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Symptom</th><th>Severity</th><th>Notes</th><th></th></tr>${s.symptoms.map((x) => `<tr><td>${esc(fmtLocal(x.occurred_at))}</td><td><b>${esc(x.description)}</b></td>
      <td>${badge(x.severity >= 8 ? 'high' : x.severity >= 5 ? 'medium' : 'low', x.severity + ' / 10')}</td><td class="small" style="white-space:pre-line">${esc(x.notes || '')}</td><td>${canWrite() ? `<button class="btn sm sec" data-note="${x.id}">+ Note</button>` : ''}</td></tr>`).join('')}</table></div>` : empty('No symptoms match the filter')}</section>`
  : `<div class="grid g2"><section class="card"><h2>Trend</h2><div class="chartbox" style="height:260px"><canvas id="vitChart"></canvas></div></section>
    <section class="card"><h2>Recent measurements</h2>${m.measurements.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Type</th><th>Value</th><th>Source</th></tr>${m.measurements.slice(0, 20).map((x) => `<tr><td>${esc(fmtLocal(x.recorded_at))}</td><td>${LABEL[x.type]}</td><td><b>${x.value}</b> ${esc(x.unit)}</td><td>${esc(x.source)}</td></tr>`).join('')}</table></div>` : empty('No measurements yet')}</section></div>`}`;

  on(root, 'click', '[data-tab]', (el) => { symTab = el.dataset.tab; renderPage(); });
  const f = $('#symFilter', root);
  if (f) f.onsubmit = (e) => { e.preventDefault(); symFilter = Object.fromEntries(new FormData(f)); renderPage(); };
  on(root, 'click', '[data-act=clear]', () => { symFilter = { from: '', to: '', q: '' }; renderPage(); });
  on(root, 'click', '[data-act=sym]', () => modal('Record a symptom',
    field('Symptom', 'description', { required: true, hint: 'e.g. headache, nausea, dizziness' }) + field('Severity (1 mild – 10 worst)', 'severity', { type: 'number', value: 5, required: true, attrs: 'min="1" max="10"' })
    + field('When did it occur?', 'occurred_at', { type: 'datetime-local', value: nowInput(), attrs: `max="${nowInput()}"` }) + textarea('Notes', 'notes', { rows: 2 }),
    { onSubmit: async (v) => { await post(`/profiles/${p.id}/symptoms`, { ...v, severity: Number(v.severity) }); toast('Symptom recorded', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-note]', (el) => modal('Add a note about a change', textarea('Note', 'note', { required: true, rows: 3 }),
    { onSubmit: async (v) => { await post(`/symptoms/${el.dataset.note}/notes`, v); renderPage(); } }));
  on(root, 'click', '[data-act=vit]', () => modal('Record vital signs',
    '<p class="muted small">Fill in only what you measured.</p>' + `<div class="row">${field('Systolic (mmHg)', 'systolic', { type: 'number', attrs: 'min="50" max="260"' })}${field('Diastolic (mmHg)', 'diastolic', { type: 'number', attrs: 'min="30" max="160"' })}</div>`
    + `<div class="row">${field('Heart rate (bpm)', 'heart_rate', { type: 'number' })}${field('Temperature (°C)', 'temperature', { type: 'number', attrs: 'step="0.1"' })}</div><div class="row">${field('SpO₂ (%)', 'spo2', { type: 'number' })}${field('Weight (kg)', 'weight', { type: 'number', attrs: 'step="0.1"' })}</div>`,
    { onSubmit: async (v) => { const items = Object.keys(UNIT).filter((k) => v[k] !== '' && v[k] != null).map((k) => ({ type: k, value: Number(v[k]) })); if (!items.length) throw new Error('Enter at least one measurement'); await post(`/profiles/${p.id}/measurements`, { items }); toast('Measurements saved', 'ok'); renderPage(); } }));
  if (symTab === 'vitals' && m.measurements.length) {
    const types = [...new Set(m.measurements.map((x) => x.type))].slice(0, 4);
    drawChart($('#vitChart', root), { type: 'line', data: { datasets: types.map((t, i) => ({ label: LABEL[t], borderColor: COLORS[i], backgroundColor: COLORS[i], tension: .25, pointRadius: 2, data: m.measurements.filter((x) => x.type === t).reverse().map((x) => ({ x: ts(x.recorded_at), y: x.value })) })) },
      options: { maintainAspectRatio: false, parsing: false, scales: { x: { type: 'linear', ticks: { callback: shortDate, maxTicksLimit: 6 } } } } });
  }
}

/* ============================ WOUNDS ============================ */
export async function wounds(root, _S, param) {
  const p = profile();
  if (param) return woundDetail(root, p, Number(param));
  const w = await get(`/profiles/${p.id}/wounds`);
  root.innerHTML = `<div class="pagehead"><div><h1>Wound & injury monitoring</h1><p>${esc(p.name)} · photo documentation of healing over time.</p></div>${canWrite() ? '<button class="btn" data-act="new">+ New wound record</button>' : ''}</div>
  <div class="grid g3">${w.wounds.map((x) => `<a class="card" href="#/wounds/${x.id}" style="text-decoration:none;color:inherit"><h3>${esc(x.injury_type)}</h3><div class="muted small">Injury date: ${esc(x.injury_date)}</div><p class="small">${esc(x.observations || '')}</p><span class="pill">${x.photo_count} photo(s)</span> ${x.last_photo_on ? `<span class="muted small">last ${esc(x.last_photo_on)}</span>` : ''}</a>`).join('') || `<div class="card">${empty('No wounds documented')}</div>`}</div>`;
  on(root, 'click', '[data-act=new]', () => modal('New wound record', field('Injury type', 'injury_type', { required: true, hint: 'e.g. Burn on left forearm, surgical incision' }) + field('Injury date', 'injury_date', { type: 'date', value: todayStr(), required: true, attrs: `max="${todayStr()}"` }) + textarea('Initial observations', 'observations', { rows: 3 }),
    { onSubmit: async (v) => { const r = await post(`/profiles/${p.id}/wounds`, v); toast('Wound record created', 'ok'); location.hash = `#/wounds/${r.id}`; } }));
}

async function woundDetail(root, p, id) {
  const d = await get(`/wounds/${id}`);
  root.innerHTML = `<div class="pagehead"><div><a href="#/wounds" class="small">← All wounds</a><h1>${esc(d.wound.injury_type)}</h1><p>Injury date ${esc(d.wound.injury_date)} · ${esc(d.wound.observations || '')}</p></div>${canWrite() ? '<button class="btn" data-act="photo">+ Add photo</button>' : ''}</div>
  <section class="card"><h2>Healing timeline</h2>${d.photos.length ? `<div class="photos">${d.photos.map((x) => `<figure><img src="${x.image_data}" alt="Wound photo ${esc(x.taken_on)}"><figcaption><b>${esc(x.taken_on)}</b><br>${esc(x.note || '')}<div class="muted small">by ${esc(x.uploaded_by_name || '')}</div></figcaption></figure>`).join('')}</div>` : empty('No photos yet — add the first one')}</section>`;
  on(root, 'click', '[data-act=photo]', () => modal('Add wound photo', field('Photo', 'file', { type: 'file', required: true, attrs: 'accept="image/*"' }) + field('Date taken', 'taken_on', { type: 'date', value: todayStr(), attrs: `max="${todayStr()}"` }) + field('Note', 'note'),
    { onSubmit: async (v) => { if (!v.file) throw new Error('Choose a photo'); const image_data = await resizeImage(v.file); await post(`/wounds/${id}/photos`, { image_data, taken_on: v.taken_on, note: v.note }); toast('Photo added', 'ok'); renderPage(); } }));
}

/* ============================ DOCUMENTS ============================ */
let docFilter = { q: '', category: '' };
export async function docs(root) {
  const p = profile();
  const qs = new URLSearchParams(Object.entries(docFilter).filter(([, v]) => v)).toString();
  const d = await get(`/profiles/${p.id}/documents?${qs}`);
  const mb = (d.limits.max_bytes / 1048576).toFixed(0);
  root.innerHTML = `<div class="pagehead"><div><h1>Medical documents</h1><p>${esc(p.name)} · lab results, imaging and reports (${d.limits.types.join(', ').toUpperCase()} up to ${mb} MB).</p></div>${canWrite() ? '<button class="btn" data-act="up">+ Upload document</button>' : ''}</div>
  <form class="card row" id="docFilter" style="margin-bottom:14px">${field('Search title or file name', 'q', { value: docFilter.q })}${select('Category', 'category', [['', 'All'], ['laboratory', 'Laboratory'], ['imaging', 'Imaging'], ['report', 'Report']], docFilter.category)}<div class="row tight"><button class="btn sec">Search</button></div></form>
  <section class="card">${d.documents.length ? `<div class="tablewrap"><table><tr><th>Title</th><th>Category</th><th>File</th><th>Size</th><th>Uploaded</th><th></th></tr>${d.documents.map((x) => `<tr><td><b>${esc(x.title)}</b></td><td>${badge('low', cap(x.category))}</td><td>${esc(x.filename)}</td><td>${(x.size / 1024).toFixed(0)} KB</td><td class="small">${fmtUtc(x.uploaded_at)}<br>${esc(x.uploaded_by_name || '')}</td><td><button class="btn sm sec" data-dl="${x.id}" data-fn="${esc(x.filename)}">Download</button></td></tr>`).join('')}</table></div>` : empty('No documents found')}</section>`;
  const f = $('#docFilter', root); f.onsubmit = (e) => { e.preventDefault(); docFilter = Object.fromEntries(new FormData(f)); renderPage(); };
  on(root, 'click', '[data-dl]', async (el) => { try { await download(`/documents/${el.dataset.dl}/download`, el.dataset.fn); } catch (e) { toast(e.message, 'err'); } });
  on(root, 'click', '[data-act=up]', () => modal('Upload a medical document',
    select('Category', 'category', [['laboratory', 'Laboratory result'], ['imaging', 'Imaging study'], ['report', 'Medical report']]) + field('Title', 'title', { required: true }) + field('File (PDF, PNG or JPG)', 'file', { type: 'file', required: true, attrs: 'accept=".pdf,.png,.jpg,.jpeg"' }),
    { submitLabel: 'Upload', onSubmit: async (v) => {
      const file = v.file; if (!file) throw new Error('Choose a file');
      if (file.size > d.limits.max_bytes) throw new Error(`File is too large. Maximum size is ${mb} MB.`);
      await post(`/profiles/${p.id}/documents`, { category: v.category, title: v.title, filename: file.name, mime: file.type, content: await fileToBase64(file) });
      toast('Document uploaded', 'ok'); renderPage(); } }));
}

/* ============================ CARE PLAN ============================ */
export async function careplan(root) {
  const p = profile();
  const [i, t] = await Promise.all([get(`/profiles/${p.id}/instructions${isClin() ? '?all=1' : ''}`), get(`/profiles/${p.id}/targets`)]);
  const clin = isClin() && canWrite();
  root.innerHTML = `<div class="pagehead"><div><h1>Care plan</h1><p>${esc(p.name)} · instructions and targets set by the care team.</p></div>${clin ? '<div class="row tight"><button class="btn" data-act="ins">+ Instruction</button><button class="btn sec" data-act="tg">+ Target</button></div>' : ''}</div>
  <div class="grid g2"><section class="card"><h2>Care instructions</h2>${i.instructions.length ? `<ul class="list">${i.instructions.map((x) => `<li style="align-items:flex-start"><span><b>${esc(x.title)}</b> ${x.health_condition ? badge('low', x.health_condition) : ''} ${x.active ? '' : badge('missed', 'Inactive')}<br><span>${esc(x.description)}</span><br><span class="muted small">v${x.version} · issued ${esc(x.issued_on)} by ${esc(x.issued_by_name || '')}</span></span>
    ${clin ? `<span><button class="btn sm sec" data-ei="${x.id}">Edit</button> ${x.active ? `<button class="btn sm ghost" data-di="${x.id}">Deactivate</button>` : ''}</span>` : ''}</li>`).join('')}</ul>` : empty('No care instructions yet')}</section>
  <section class="card"><h2>Targets & progress</h2>${t.targets.length ? t.targets.map((x) => `<div style="margin-bottom:14px"><div class="row tight" style="justify-content:space-between"><span><b>${esc(x.title)}</b> ${badge(x.kind === 'vital' ? 'low' : 'medium', cap(x.kind))}</span><span class="small muted">${x.current ?? 'no data'} / ${x.comparator === 'lte' ? '≤' : '≥'} ${x.target_value} ${esc(x.unit || '')}</span></div>
    <div class="bar ${x.achieved ? 'done' : ''}"><i style="width:${x.percent}%"></i></div><div class="small muted">${x.percent}% ${x.achieved ? '— target achieved ✓' : ''}
    ${x.kind !== 'vital' && canWrite() ? `<button class="btn sm sec" data-prog="${x.id}" data-cur="${x.current ?? 0}">Log progress</button>` : ''} ${clin ? `<button class="btn sm ghost" data-arch="${x.id}">Archive</button>` : ''}</div></div>`).join('') : empty('No targets defined')}</section></div>`;
  const insForm = (x = {}) => field('Title', 'title', { value: x.title, required: true }) + field('Health condition', 'health_condition', { value: x.health_condition }) + textarea('Instruction', 'description', { value: x.description, required: true, rows: 4 });
  on(root, 'click', '[data-act=ins]', () => modal('New care instruction', insForm(), { onSubmit: async (v) => { await post(`/profiles/${p.id}/instructions`, v); renderPage(); } }));
  on(root, 'click', '[data-ei]', (el) => { const x = i.instructions.find((y) => y.id === Number(el.dataset.ei)); modal('Update instruction (new version)', insForm(x), { onSubmit: async (v) => { await put(`/instructions/${x.id}`, v); renderPage(); } }); });
  on(root, 'click', '[data-di]', (el) => confirmBox('Deactivate this instruction? The patient will no longer see it.', async () => { const x = i.instructions.find((y) => y.id === Number(el.dataset.di)); await put(`/instructions/${x.id}`, { active: false }); renderPage(); }, 'Deactivate'));
  on(root, 'click', '[data-act=tg]', () => { const m = modal('New care target',
    select('Type', 'kind', [['vital', 'Vital-sign target (auto-tracked)'], ['exercise', 'Exercise target'], ['lifestyle', 'Lifestyle target']]) + field('Title', 'title', { required: true })
    + select('Measurement (vital targets)', 'metric', Object.entries(LABEL)) + select('Goal', 'comparator', [['lte', 'At most (≤)'], ['gte', 'At least (≥)']]) + field('Target value', 'target_value', { type: 'number', required: true, attrs: 'step="any"' }) + field('Unit', 'unit'),
    { onSubmit: async (v) => { await post(`/profiles/${p.id}/targets`, { ...v, target_value: Number(v.target_value) }); renderPage(); } }); });
  on(root, 'click', '[data-arch]', (el) => run(() => put(`/targets/${el.dataset.arch}`, { archived: true }), 'Target archived'));
  on(root, 'click', '[data-prog]', (el) => modal('Log progress', field('Current value', 'current_value', { type: 'number', value: el.dataset.cur, required: true, attrs: 'step="any"' }), { onSubmit: async (v) => { await post(`/targets/${el.dataset.prog}/progress`, { current_value: Number(v.current_value) }); renderPage(); } }));
}

/* ============================ DEVICES ============================ */
export async function devices(root) {
  const p = profile();
  const [d, sup] = await Promise.all([get(`/profiles/${p.id}/devices`), get('/devices/supported')]);
  root.innerHTML = `<div class="pagehead"><div><h1>Connected devices</h1><p>${esc(p.name)} · wearable and home devices that import measurements automatically.</p></div>${canWrite() ? '<button class="btn" data-act="pair">+ Pair device</button>' : ''}</div>
  <div class="hint" style="margin-bottom:14px">No physical hardware is attached to this demo. The “Demo” buttons act as the device gateway so you can show imports, abnormal readings, lost connections and import errors.</div>
  <div class="grid g2">${d.devices.map((x) => `<div class="card"><h2>${esc(x.name)} ${badge(x.status)}</h2><div class="muted small">Last sync: ${esc(x.last_sync ? fmtLocal(x.last_sync) : 'never')}</div>
    ${x.last_error ? `<div class="err">${esc(x.last_error)}</div>` : ''}
    ${canWrite() ? `<div class="row tight" style="margin-top:12px">${x.status === 'connected' ? `<button class="btn sm" data-sim="${x.id}:reading">Demo: normal reading</button><button class="btn sm danger" data-sim="${x.id}:abnormal">Demo: abnormal reading</button><button class="btn sm ghost" data-sim="${x.id}:connection_lost">Demo: connection lost</button><button class="btn sm ghost" data-sim="${x.id}:import_error">Demo: import error</button><button class="btn sm ghost" data-dis="${x.id}">Disconnect</button>` : `<button class="btn sm" data-re="${x.id}">Reconnect</button>`}</div>` : ''}</div>`).join('') || `<div class="card">${empty('No devices paired yet')}</div>`}</div>`;
  on(root, 'click', '[data-act=pair]', () => modal('Pair a device', `<p class="muted small">Searching for supported nearby devices… (simulated)</p>` + select('Device', 'type', sup.devices.map((x) => [x.type, x.name])),
    { submitLabel: 'Pair', onSubmit: async (v) => { await post(`/profiles/${p.id}/devices`, v); toast('Device paired and syncing', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-sim]', async (el) => { const [id, mode] = el.dataset.sim.split(':'); const r = await run(() => post(`/devices/${id}/simulate`, mode === 'abnormal' ? { mode: 'reading', abnormal: true } : { mode }));
    if (r?.imported) toast(`Imported: ${r.imported.map((i) => `${LABEL[i.type] || i.type} ${i.value}`).join(', ')}`, 'ok'); else if (r) toast('Problem reported to caregivers', 'err'); });
  on(root, 'click', '[data-dis]', (el) => confirmBox('Disconnect this device?', async () => { await post(`/devices/${el.dataset.dis}/disconnect`); renderPage(); }, 'Disconnect'));
  on(root, 'click', '[data-re]', (el) => run(() => post(`/devices/${el.dataset.re}/reconnect`), 'Device reconnected'));
}
