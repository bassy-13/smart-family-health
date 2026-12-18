// Safety & privacy pages: sharing/consent + audit history, emergency contacts + SOS, notifications.
import { get, post, put, del } from '../api.js';
import { esc, on, toast, badge, empty, fmtUtc, cap, field, select, checkbox, modal, confirmBox, $ } from '../ui.js';
import { S, profile, canWrite, refreshUnread, renderPage } from '../main.js';

const run = async (fn, okMsg) => { try { await fn(); if (okMsg) toast(okMsg, 'ok'); renderPage(); } catch (e) { toast(e.message, 'err'); } };

/* ============================ SHARING & ACCESS HISTORY ============================ */
export async function sharing(root) {
  const p = profile();
  if (p.access !== 'owner') { root.innerHTML = `<div class="card empty"><h2>Sharing is managed by the patient</h2><p>Only the patient or legal guardian of ${esc(p.name)} can grant or revoke access.</p></div>`; return; }
  const [g, a] = await Promise.all([get(`/profiles/${p.id}/grants`), get(`/profiles/${p.id}/audit`)]);
  const active = g.grants.filter((x) => x.active), old = g.grants.filter((x) => !x.active);
  const who = (x) => x.org_name ? `🏥 ${esc(x.org_name)}` : `${esc(x.user_name)} <span class="muted small">${esc(x.user_email)} · ${esc(cap(x.user_role))}</span>`;
  const scopeBoxes = (scope = 'all') => `<label>Data this person may see</label><div class="row" style="gap:0 16px">${g.categories.map((c) => `<label class="check" style="flex:0 0 170px"><input type="checkbox" data-multi="1" name="scope" value="${c}" ${scope === 'all' || scope.split(',').includes(c) ? 'checked' : ''}> ${cap(c)}</label>`).join('')}</div>`;
  root.innerHTML = `<div class="pagehead"><div><h1>Sharing & access</h1><p>You decide who can see ${esc(p.name)}'s health record. Every access is logged.</p></div><button class="btn" data-act="grant">+ Share access</button></div>
  <section class="card" style="margin-bottom:16px"><h2>Who has access</h2>${active.length ? `<div class="tablewrap"><table><tr><th>Person / organization</th><th>Level</th><th>Data</th><th>Since</th><th></th></tr>${active.map((x) => `<tr><td>${who(x)}</td><td>${badge(x.level === 'manage' ? 'medium' : 'low', x.level === 'manage' ? 'Can manage' : 'View only')}</td><td class="small">${x.scope === 'all' ? 'Everything' : esc(x.scope.split(',').map(cap).join(', '))}</td><td class="small">${fmtUtc(x.created_at)}</td>
    <td class="right"><button class="btn sm sec" data-edit="${x.id}">Change</button> <button class="btn sm danger" data-revoke="${x.id}">Revoke</button></td></tr>`).join('')}</table></div>` : empty('Nobody else can see this record')}
    ${old.length ? `<p class="muted small" style="margin-top:10px">Revoked: ${old.map((x) => (x.org_name || x.user_name)).join(', ')}</p>` : ''}</section>
  <section class="card"><h2>Access history</h2><p class="muted small">Every view or change of this record, including blocked attempts.</p>${a.logs.length ? `<div class="tablewrap"><table><tr><th>When</th><th>Who</th><th>Role</th><th>Action</th><th>Result</th></tr>${a.logs.slice(0, 60).map((l) => `<tr><td class="small">${fmtUtc(l.created_at)}</td><td>${esc(l.user_name)}</td><td>${esc(cap(l.user_role))}</td><td>${esc(l.action)}</td><td>${badge(l.outcome)}</td></tr>`).join('')}</table></div>` : empty('No activity yet')}</section>`;

  on(root, 'click', '[data-act=grant]', () => { const m = modal('Share access',
    select('Share with', 'target', [['person', 'A person (by email)'], ['org', 'A hospital / clinic']]) + `<div id="tPerson">${field('Their email', 'email', { type: 'email', required: true })}</div>`
    + `<div id="tOrg" class="hidden">${select('Organization', 'org_id', g.organizations.map((o) => [o.id, o.name]))}</div>` + select('Access level', 'level', [['view', 'View only'], ['manage', 'Can manage (add and edit records)']]) + scopeBoxes(),
    { submitLabel: 'Share', onSubmit: async (v) => { const body = { level: v.level, scope: v.scope }; if (v.target === 'org') body.org_id = Number(v.org_id); else body.email = v.email; await post(`/profiles/${p.id}/grants`, body); toast('Access granted', 'ok'); renderPage(); } });
    m.form.target.onchange = () => { const org = m.form.target.value === 'org'; $('#tPerson', m.form).classList.toggle('hidden', org); $('#tOrg', m.form).classList.toggle('hidden', !org); m.form.email.required = !org; }; });
  on(root, 'click', '[data-edit]', (el) => { const x = g.grants.find((y) => y.id === Number(el.dataset.edit));
    modal('Change access', `<p><b>${esc(x.org_name || x.user_name)}</b></p>` + select('Access level', 'level', [['view', 'View only'], ['manage', 'Can manage']], x.level) + scopeBoxes(x.scope),
      { onSubmit: async (v) => { await put(`/grants/${x.id}`, { level: v.level, scope: v.scope }); toast('Access updated', 'ok'); renderPage(); } }); });
  on(root, 'click', '[data-revoke]', (el) => confirmBox('Revoke this access? They will immediately lose the ability to see this record.', async () => { await del(`/grants/${el.dataset.revoke}`); toast('Access revoked', 'ok'); renderPage(); }, 'Revoke access'));
}

/* ============================ EMERGENCY ============================ */
export async function emergency(root) {
  const p = profile();
  const [c, s] = await Promise.all([get(`/profiles/${p.id}/emergency/contacts`), get(`/profiles/${p.id}/sos`)]);
  const active = s.events.find((e) => e.status === 'active');
  const cForm = (x = {}) => field('Name', 'name', { value: x.name, required: true }) + field('Phone', 'phone', { value: x.phone, required: true, type: 'tel' }) + field('Relation', 'relation', { value: x.relation })
    + `<div class="row">${field('Priority (1 = first)', 'priority', { type: 'number', value: x.priority ?? 1, attrs: 'min="1" max="9"' })}${select('Alert channel', 'channel', [['sms', 'SMS'], ['app', 'In-app'], ['both', 'Both']], x.channel || 'sms')}</div>`
    + field('Contact\'s account email (for in-app alerts)', 'user_email', { type: 'email' }) + checkbox('Allow this contact to receive my location during an SOS', 'location_permitted', x.location_permitted !== 0);
  root.innerHTML = `<div class="pagehead"><div><h1>Emergency & SOS</h1><p>${esc(p.name)} · one press alerts your emergency contacts.</p></div></div>
  <section class="card" style="text-align:center;margin-bottom:16px">${active ? `<h2 style="justify-content:center;color:var(--high)">SOS is active</h2><p>Triggered ${fmtUtc(active.triggered_at)} · location ${active.location_available ? 'shared with permitted contacts' : 'not available'}</p>${canWrite() ? '<button class="btn" data-resolve="' + active.id + '">Mark as resolved & stop sharing location</button>' : ''}`
    : canWrite() ? `<button class="btn sos" data-act="sos">🆘 SOS</button><p class="muted small">Your current location is shared only with contacts you permitted below.</p>` : '<p class="muted">Only the patient or a manager can trigger SOS.</p>'}</section>
  <div class="grid g2"><section class="card"><h2>Emergency contacts ${canWrite() ? '<button class="btn sm" data-act="add">+ Add</button>' : ''}</h2>${c.contacts.length ? `<ul class="list">${c.contacts.map((x) => `<li><span><b>${x.priority}. ${esc(x.name)}</b> <span class="muted small">${esc(x.relation || '')}</span><br><span class="small">${esc(x.phone)} · ${esc(x.channel.toUpperCase())} · location ${x.location_permitted ? '✓ allowed' : '✗ not shared'}</span></span>
    ${canWrite() ? `<span><button class="btn sm sec" data-edit="${x.id}">Edit</button> <button class="btn sm ghost" data-del="${x.id}">Remove</button></span>` : ''}</li>`).join('')}</ul>` : empty('No emergency contacts yet — add at least one to use SOS')}</section>
  <section class="card"><h2>SOS history & delivery</h2>${s.events.length ? s.events.map((e) => `<div style="margin-bottom:14px"><b>${fmtUtc(e.triggered_at)}</b> ${badge(e.status === 'active' ? 'high' : 'taken', cap(e.status))}${e.lat ? `<div class="small muted">📍 ${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}</div>` : '<div class="small muted">Location not available</div>'}
    <table><tr><th>Contact</th><th>Channel</th><th>Location</th><th>Delivery</th></tr>${e.deliveries.map((d) => `<tr><td>${esc(d.contact_name)}</td><td>${esc(d.channel)}</td><td>${d.location_shared ? 'shared' : '—'}</td><td>${badge(d.status)} <span class="small muted">${d.latency_ms} ms</span></td></tr>`).join('')}</table></div>`).join('') : empty('No SOS events')}</section></div>`;

  on(root, 'click', '[data-act=add]', () => modal('Add emergency contact', cForm(), { onSubmit: async (v) => { await post(`/profiles/${p.id}/emergency/contacts`, v); renderPage(); } }));
  on(root, 'click', '[data-edit]', (el) => { const x = c.contacts.find((y) => y.id === Number(el.dataset.edit)); modal('Edit contact', cForm(x), { onSubmit: async (v) => { await put(`/emergency/contacts/${x.id}`, v); renderPage(); } }); });
  on(root, 'click', '[data-del]', (el) => confirmBox('Remove this contact?', async () => { await del(`/emergency/contacts/${el.dataset.del}`); renderPage(); }, 'Remove'));
  on(root, 'click', '[data-resolve]', (el) => run(() => post(`/sos/${el.dataset.resolve}/resolve`), 'SOS resolved — location sharing stopped'));
  on(root, 'click', '[data-act=sos]', () => confirmBox('Send an emergency alert to all your emergency contacts now?', async () => {
    const pos = await new Promise((resolve) => { if (!navigator.geolocation) return resolve(null); navigator.geolocation.getCurrentPosition((x) => resolve(x.coords), () => resolve(null), { timeout: 5000 }); });
    const r = await post(`/profiles/${p.id}/sos`, { lat: pos?.latitude ?? null, lng: pos?.longitude ?? null });
    toast(`SOS sent in ${r.seconds.toFixed(1)} s${pos ? '' : ' (location unavailable)'}`, 'ok'); renderPage();
  }, 'Send SOS'));
}

/* ============================ NOTIFICATIONS ============================ */
export async function notifications(root) {
  const n = await get('/notifications');
  const icon = { dose_reminder: '💊', dose_unconfirmed: '⚠️', checkin_missed: '⚠️', activity_alert: '🚨', sos: '🆘', device_issue: '⌚', clinical_flag: '🚩', appointment: '📅' };
  root.innerHTML = `<div class="pagehead"><div><h1>Notifications</h1><p>${n.unread} unread</p></div><div class="row tight"><button class="btn sec" data-act="read">Mark all as read</button><button class="btn ghost" data-act="tick" title="Demo helper">⏱ Check due reminders now</button></div></div>
  <section class="card">${n.notifications.length ? `<ul class="list">${n.notifications.map((x) => `<li style="${x.is_read ? 'opacity:.65' : ''}"><span>${icon[x.kind] || '🔔'} <b>${esc(x.title)}</b> ${x.priority === 'high' ? badge('high', 'Urgent') : ''}<br><span class="muted">${esc(x.body || '')}</span></span><span class="muted small">${fmtUtc(x.created_at)}</span></li>`).join('')}</ul>` : empty('You are all caught up')}</section>`;
  on(root, 'click', '[data-act=read]', () => run(async () => { await post('/notifications/read-all'); await refreshUnread(); }));
  on(root, 'click', '[data-act=tick]', () => run(async () => { const r = await post('/demo/tick'); toast(`Scheduler ran: ${r.reminders} reminders, ${r.escalations} escalations, ${r.missedCheckins} missed check-ins`, 'ok'); }));
}
