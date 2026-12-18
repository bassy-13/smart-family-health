// Hospital administration: staff accounts, patient assignments, simulated SMS gateway log.
import { get, post, put, del } from '../api.js';
import { esc, on, toast, badge, empty, fmtUtc, cap, age, field, select, modal, confirmBox } from '../ui.js';
import { S, renderPage } from '../main.js';

export async function staff(root) {
  const d = await get('/admin/staff');
  const form = (u = {}) => field('Full name', 'name', { value: u.name, required: true }) + (u.id ? '' : field('Email', 'email', { type: 'email', required: true }) + field('Temporary password (min 8)', 'password', { type: 'password', required: true, attrs: 'minlength="8"' }))
    + field('Phone', 'phone', { value: u.phone }) + select('Role', 'role', [['doctor', 'Doctor'], ['surgeon', 'Surgeon'], ['nurse', 'Home nurse']], u.role);
  root.innerHTML = `<div class="pagehead"><div><h1>Staff accounts</h1><p>Create and manage doctors, surgeons and nurses of ${esc(S.org?.name || '')}.</p></div><button class="btn" data-act="add">+ Add staff member</button></div>
  <section class="card">${d.staff.length ? `<div class="tablewrap"><table><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr>${d.staff.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.email)}</td><td>${badge('low', cap(s.role))}</td><td>${badge(s.active ? 'connected' : 'missed', s.active ? 'Active' : 'Deactivated')}</td>
    <td class="right"><button class="btn sm sec" data-edit="${s.id}">Edit</button> <button class="btn sm ${s.active ? 'ghost' : ''}" data-toggle="${s.id}:${s.active ? 0 : 1}">${s.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>`).join('')}</table></div>` : empty('No staff yet')}</section>`;
  on(root, 'click', '[data-act=add]', () => modal('Add staff member', form(), { onSubmit: async (v) => { await post('/admin/staff', v); toast('Account created', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-edit]', (el) => { const u = d.staff.find((x) => x.id === Number(el.dataset.edit)); modal('Edit staff member', form(u), { onSubmit: async (v) => { await put(`/admin/staff/${u.id}`, v); renderPage(); } }); });
  on(root, 'click', '[data-toggle]', (el) => { const [id, v] = el.dataset.toggle.split(':'); confirmBox(v === '1' ? 'Reactivate this account?' : 'Deactivate this account? They will be signed out and lose their assignments.', async () => { await post(`/admin/staff/${id}/active`, { active: v === '1' }); renderPage(); }); });
}

export async function adminpatients(root) {
  const [p, s] = await Promise.all([get('/admin/patients'), get('/admin/staff')]);
  const active = s.staff.filter((x) => x.active);
  root.innerHTML = `<div class="pagehead"><div><h1>Patients & assignments</h1><p>Patients who granted your organization access. You see only name, age and the sharing scope — never clinical records.</p></div></div>
  <section class="card">${p.patients.length ? `<div class="tablewrap"><table><tr><th>Patient</th><th>Age</th><th>Sharing</th><th>Assigned staff</th><th></th></tr>${p.patients.map((x) => `<tr><td><b>${esc(x.name)}</b><br><span class="muted small">${esc(cap(x.kind))}</span></td><td>${age(x.dob)}</td><td class="small">${esc(x.level)} · ${x.scope === 'all' ? 'all data' : esc(x.scope)}</td>
    <td>${x.assigned.map((a) => `<span class="pill">${esc(a.name)} (${esc(a.role)}) <a href="#" data-un="${a.assignment_id}" title="Remove" style="text-decoration:none">✕</a></span>`).join(' ') || '<span class="muted">Unassigned</span>'}</td>
    <td class="right"><button class="btn sm" data-as="${x.id}">+ Assign</button></td></tr>`).join('')}</table></div>` : empty('No patient has shared their record with your organization yet')}</section>`;
  on(root, 'click', '[data-as]', (el) => modal('Assign staff member', select('Staff', 'staff_user_id', active.map((x) => [x.id, `${x.name} (${x.role})`])), { submitLabel: 'Assign', onSubmit: async (v) => { await post('/admin/assignments', { profile_id: Number(el.dataset.as), staff_user_id: Number(v.staff_user_id) }); toast('Assigned', 'ok'); renderPage(); } }));
  on(root, 'click', '[data-un]', (el, ev) => { ev.preventDefault(); confirmBox('Remove this assignment?', async () => { await del(`/admin/assignments/${el.dataset.un}`); renderPage(); }, 'Remove'); });
}

export async function sms(root) {
  const d = await get('/admin/sms-log');
  root.innerHTML = `<div class="pagehead"><div><h1>SMS gateway log</h1><p>The platform uses a simulated SMS gateway: every text it would send (dose escalations, missed check-ins, SOS, abnormal activity) is recorded here.</p></div></div>
  <section class="card">${d.sms.length ? `<div class="tablewrap"><table><tr><th>When</th><th>To</th><th>Type</th><th>Message</th><th>Status</th></tr>${d.sms.map((m) => `<tr><td class="small">${fmtUtc(m.created_at)}</td><td>${esc(m.to_phone)}</td><td>${badge('low', cap(m.kind))}</td><td>${esc(m.body)}</td><td>${badge(m.status)}</td></tr>`).join('')}</table></div>` : empty('No SMS sent yet')}</section>`;
}
