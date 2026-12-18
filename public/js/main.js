// App shell: login screens, navigation per role, router, profile selector, notification bell.
import { get, post, setToken, hasToken } from './api.js';
import { esc, $, $$, on, toast, field, select, cap } from './ui.js';

const FAMILY = ['patient', 'parent', 'elderly'];
const CLIN = ['doctor', 'surgeon'];
const ROLE_LABEL = { patient: 'Patient', parent: 'Parent / Guardian', elderly: 'Elderly user', doctor: 'Doctor', surgeon: 'Surgeon', nurse: 'Home nurse', admin: 'Hospital admin' };

// shared state read by every page
export const S = { user: null, org: null, profiles: [], pid: null, unread: 0 };
export const profile = () => S.profiles.find((p) => p.id === S.pid) || null;
export const canWrite = () => ['owner', 'manage'].includes(profile()?.access);
export const isFamily = () => FAMILY.includes(S.user.role);
export const isClin = () => CLIN.includes(S.user.role);
export async function reloadProfiles() {
  S.profiles = (await get('/profiles')).profiles;
  if (!S.profiles.find((p) => p.id === S.pid)) S.pid = S.profiles[0]?.id ?? null;
  try { S.pid ? sessionStorage.setItem('sfh_pid', S.pid) : 0; } catch { /* ignore */ }
}

// ---- pages (lazy loaded) ----
const pages = {
  dashboard: () => import('./pages/dashboard.js'),
  profile: () => import('./pages/family.js'), meds: () => import('./pages/family.js'), appts: () => import('./pages/family.js'),
  checkin: () => import('./pages/family.js'), activity: () => import('./pages/family.js'),
  symptoms: () => import('./pages/records.js'), wounds: () => import('./pages/records.js'), docs: () => import('./pages/records.js'),
  careplan: () => import('./pages/records.js'), devices: () => import('./pages/records.js'),
  sharing: () => import('./pages/safety.js'), emergency: () => import('./pages/safety.js'), notifications: () => import('./pages/safety.js'),
  patients: () => import('./pages/clinical.js'), flags: () => import('./pages/clinical.js'), flag: () => import('./pages/clinical.js'),
  trends: () => import('./pages/clinical.js'), history: () => import('./pages/clinical.js'), myappts: () => import('./pages/clinical.js'),
  recovery: () => import('./pages/surgery.js'),
  staff: () => import('./pages/admin.js'), adminpatients: () => import('./pages/admin.js'), sms: () => import('./pages/admin.js'),
};
const NEEDS_PROFILE = new Set(['profile', 'meds', 'appts', 'checkin', 'activity', 'symptoms', 'wounds', 'docs', 'careplan', 'devices', 'sharing', 'emergency', 'recovery', 'trends']);

function navFor() {
  const role = S.user.role, p = profile();
  const item = (id, label, icon) => ({ id, label, icon });
  const record = (list) => [{ group: 'Patient record' }, ...list];
  if (role === 'admin') return [item('dashboard', 'Dashboard', '▦'), item('staff', 'Staff accounts', '👥'), item('adminpatients', 'Patients & assignments', '🧾'), item('sms', 'SMS gateway log', '✉')];
  if (role === 'nurse') return [item('dashboard', 'Dashboard', '▦'), item('patients', 'My patients', '👥'), ...record([
    item('meds', 'Medications', '💊'), item('symptoms', 'Symptoms & vitals', '🩺'), item('wounds', 'Wounds', '🩹'), item('recovery', 'Recovery & visits', '🏥')]), item('notifications', 'Notifications', '🔔')];
  if (isClin()) return [item('dashboard', 'Dashboard', '▦'), item('patients', 'Patients', '👥'), item('flags', 'Clinical flags', '🚩'), item('trends', 'Trends', '📈'), item('history', 'Decision history', '🗂'), item('myappts', 'My appointments', '📅'),
    ...record([item('meds', 'Medications', '💊'), item('symptoms', 'Symptoms & vitals', '🩺'), item('wounds', 'Wounds', '🩹'), item('docs', 'Documents', '📄'), item('careplan', 'Care plan', '📋'), item('devices', 'Devices', '⌚'), item('recovery', 'Surgical recovery', '🏥')]), item('notifications', 'Notifications', '🔔')];
  return [item('dashboard', 'Dashboard', '▦'), { group: 'Care' }, item('profile', 'Profile & vaccines', '🪪'), item('meds', 'Medications', '💊'), item('appts', 'Appointments', '📅'),
    ...(p?.kind === 'elderly' ? [item('checkin', 'Daily check-in', '✅'), item('activity', 'Activity monitoring', '🚶')] : []),
    item('symptoms', 'Symptoms & vitals', '🩺'), item('wounds', 'Wounds', '🩹'), item('docs', 'Documents', '📄'), item('careplan', 'Care plan', '📋'), item('devices', 'Devices', '⌚'),
    ...(p?.active_episode_id ? [item('recovery', 'Surgical recovery', '🏥')] : []),
    { group: 'Safety' }, item('emergency', 'Emergency & SOS', '🆘'), item('sharing', 'Sharing & access', '🔐'), item('notifications', 'Notifications', '🔔')];
}

const route = () => { const [, id = 'dashboard', param] = location.hash.split('/'); return { id, param }; };

async function renderShell() {
  const app = $('#app');
  app.innerHTML = `
  <div class="shell">
    <aside class="side" id="side"><div class="brand"><span class="logo">♥</span> Smart Family Health</div><nav class="nav" id="nav"></nav></aside>
    <div class="main">
      <header class="top">
        <button class="btn ghost sm menu-btn" id="menuBtn" aria-label="Menu">☰</button>
        <div id="profileBox"></div><span class="spacer"></span>
        <button class="bell" id="bell" title="Notifications" aria-label="Notifications">🔔<span class="dot hidden" id="dot">0</span></button>
        <div class="who"><b>${esc(S.user.name)}</b><span class="muted small">${esc(ROLE_LABEL[S.user.role])}${S.org ? ' · ' + esc(S.org.name) : ''}</span></div>
        <button class="btn sec sm" id="logout">Log out</button>
      </header>
      <main class="page" id="page"></main>
    </div>
  </div>`;
  $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
  $('#bell').onclick = () => { location.hash = '#/notifications'; };
  $('#logout').onclick = logout;
  on($('#nav'), 'click', 'a', () => $('#side').classList.remove('open'));
}

function renderNav() {
  const { id } = route();
  $('#nav').innerHTML = navFor().map((n) => n.group ? `<div class="group">${esc(n.group)}</div>`
    : `<a href="#/${n.id}" class="${n.id === id || (id === 'flag' && n.id === 'flags') ? 'active' : ''}"><span>${n.icon}</span>${esc(n.label)}</a>`).join('');
}

function renderProfileBox() {
  const box = $('#profileBox');
  if (S.user.role === 'admin' || !S.profiles.length) { box.innerHTML = S.user.role === 'admin' ? '' : '<span class="muted small">No health profile yet</span>'; return; }
  box.innerHTML = `<label class="small muted" style="margin:0;display:inline">${isFamily() ? 'Viewing' : 'Patient'}:</label>
    <select id="profileSel" style="width:auto;display:inline-block;margin-left:6px" aria-label="Select profile">${S.profiles.map((p) => `<option value="${p.id}" ${p.id === S.pid ? 'selected' : ''}>${esc(p.name)}${p.owner_user_id === S.user.id ? ' (me)' : ''}</option>`).join('')}</select>`;
  $('#profileSel').onchange = (e) => { S.pid = Number(e.target.value); try { sessionStorage.setItem('sfh_pid', S.pid); } catch { /* ignore */ } renderPage(); };
}

export async function refreshUnread() {
  try {
    const n = await get('/notifications');
    S.unread = n.unread;
    const dot = $('#dot'); if (dot) { dot.textContent = n.unread; dot.classList.toggle('hidden', !n.unread); }
  } catch { /* ignore */ }
}

export async function renderPage() {
  const { id, param } = route();
  renderProfileBox(); renderNav();
  // Use a fresh element for every render so event listeners from the previous render are dropped
  const old = $('#page'); const root = old.cloneNode(false); old.replaceWith(root);
  if (!pages[id]) { location.hash = '#/dashboard'; return; }
  if (NEEDS_PROFILE.has(id) && !profile()) {
    root.innerHTML = `<div class="card empty"><h2>${isFamily() ? 'No profile available' : 'No patient selected'}</h2><p>${isFamily() ? 'Create a profile first.' : 'Open the Patients page. You only see patients who shared their record with your hospital and were assigned to you.'}</p>${isFamily() ? '<a class="btn" href="#/profile">Go to profiles</a>' : '<a class="btn" href="#/patients">Patients</a>'}</div>`;
    return;
  }
  root.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const mod = await pages[id]();
    const fn = mod[id] || mod.default;
    root.innerHTML = '';
    await fn(root, S, param);
  } catch (e) {
    root.innerHTML = `<div class="card"><h2>Something went wrong</h2><div class="err">${esc(e.message)}</div></div>`;
  }
  refreshUnread();
}

async function boot() {
  if (!hasToken()) return authScreen();
  try {
    const me = await get('/auth/me');
    S.user = me.user; S.org = me.organization;
    try { S.pid = Number(sessionStorage.getItem('sfh_pid')) || null; } catch { /* ignore */ }
    await reloadProfiles();
    await renderShell();
    await renderPage();
    refreshUnread();
  } catch { setToken(null); authScreen(); }
}

function logout() { setToken(null); try { sessionStorage.removeItem('sfh_pid'); } catch { /* ignore */ } S.user = null; location.hash = ''; authScreen(); }
window.addEventListener('sfh:logout', () => { if (S.user) { toast('Your session expired. Please sign in again.', 'err'); logout(); } });
window.addEventListener('hashchange', () => { if (S.user) renderPage(); });
setInterval(() => { if (S.user) refreshUnread(); }, 30000);

/* ---------------- authentication screens ---------------- */
const DEMO = [
  ['Patient', 'sara@demo.com', 'Sara – recovering from surgery'], ['Elderly user', 'hassan@demo.com', 'Hassan – hypertension'], ['Parent', 'mona@demo.com', 'Mona – child + caregiver'],
  ['Doctor', 'dr.omar@demo.com', 'Dr. Omar'], ['Surgeon', 'dr.layla@demo.com', 'Dr. Layla'], ['Home nurse', 'nurse.nour@demo.com', 'Nour'], ['Hospital admin', 'admin@demo.com', 'Hala'],
];

function authScreen(mode = 'login') {
  S.user = null;
  const app = $('#app');
  app.innerHTML = `
  <div class="authwrap">
    <section class="authpane">
      <div class="brand" style="color:var(--brand)"><span class="logo" style="color:#fff">♥</span> Smart Family Health</div>
      <h1>${mode === 'login' ? 'Welcome back' : mode === 'register' ? 'Create your account' : 'Reset your password'}</h1>
      <p class="muted">Continuous care for your whole family — medications, monitoring, emergencies and clinical follow-up in one place.</p>
      <form id="authForm" novalidate>${authFields(mode)}<div class="err hidden" id="authErr" role="alert"></div>
        <button class="btn" style="margin-top:16px;width:100%;justify-content:center" type="submit">${mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Continue'}</button></form>
      <p class="small" style="margin-top:14px">${mode === 'login'
        ? `New here? <a href="#" data-m="register">Create an account</a> · <a href="#" data-m="forgot">Forgot password?</a>`
        : `<a href="#" data-m="login">← Back to sign in</a>`}</p>
    </section>
    <section class="authside">
      <h2>Try every user type</h2>
      <p>Demo accounts are pre-loaded with data. Click one to fill the form (password for all: <b>Passw0rd!</b>).</p>
      <div class="demo">${DEMO.map(([r, e, d]) => `<button type="button" data-email="${e}"><b>${r}</b><small>${d}</small></button>`).join('')}</div>
    </section>
  </div>`;
  on(app, 'click', '[data-m]', (el, ev) => { ev.preventDefault(); authScreen(el.dataset.m); });
  on(app, 'click', '[data-email]', (el) => {
    if (mode !== 'login') return authScreen('login');
    $('#f_email').value = el.dataset.email; $('#f_password').value = 'Passw0rd!';
  });
  $('#authForm').addEventListener('submit', (e) => { e.preventDefault(); submitAuth(mode); });
}

function authFields(mode) {
  if (mode === 'login') return field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="username"' }) + field('Password', 'password', { type: 'password', required: true, attrs: 'autocomplete="current-password"' });
  if (mode === 'register') return field('Full name', 'name', { required: true }) + field('Email', 'email', { type: 'email', required: true }) + field('Phone (for SMS alerts)', 'phone', { type: 'tel' })
    + field('Password (min 8 characters)', 'password', { type: 'password', required: true, attrs: 'minlength="8"' })
    + select('I am a…', 'role', [['patient', 'Patient (managing my own health)'], ['parent', 'Parent / guardian (children & family)'], ['elderly', 'Elderly user (daily check-ins, SOS)']]);
  return `<div id="forgotStep1">${field('Account email', 'email', { type: 'email', required: true })}</div>`;
}

async function submitAuth(mode) {
  const f = $('#authForm'), err = $('#authErr'); err.classList.add('hidden');
  const v = Object.fromEntries(new FormData(f));
  try {
    if (!f.checkValidity()) { f.reportValidity(); return; }
    if (mode === 'forgot') {
      if (v.token) { await post('/auth/reset', { token: v.token, password: v.password }); toast('Password changed. You can sign in now.', 'ok'); return authScreen('login'); }
      const r = await post('/auth/forgot', { email: v.email });
      $('#forgotStep1').innerHTML = `<div class="hint">${esc(r.message)}${r.demo_reset_token ? ` <br><b>Demo mode:</b> no e-mail server is connected, so the reset code is shown here.` : ''}</div>`
        + field('Reset code', 'token', { value: r.demo_reset_token || '', required: true }) + field('New password (min 8 characters)', 'password', { type: 'password', required: true, attrs: 'minlength="8"' });
      return;
    }
    const r = await post(mode === 'login' ? '/auth/login' : '/auth/register', v);
    setToken(r.token); location.hash = '#/dashboard'; await boot();
  } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); }
}

boot();
