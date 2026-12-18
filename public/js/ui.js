// UI helpers shared by all pages.
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Event delegation: on(root, 'click', '[data-act=save]', (el, ev) => ...)
export function on(root, type, selector, fn) {
  root.addEventListener(type, (ev) => {
    const el = ev.target.closest(selector);
    if (el && root.contains(el)) fn(el, ev);
  });
}

export function toast(msg, kind = '') {
  const t = Object.assign(document.createElement('div'), { className: `toast ${kind}`, textContent: msg });
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), 4200);
}

// Server timestamps (created_at) are UTC "YYYY-MM-DD HH:MM:SS"; schedules are local strings shown as they are.
export const fmtUtc = (s) => {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};
export const fmtLocal = (s) => (s ? String(s).slice(0, 16) : '');
export const cap = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const badge = (v, label) => `<span class="badge ${esc(v)}">${esc(label ?? cap(v))}</span>`;
export const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;
export const age = (dob) => {
  if (!dob) return '';
  const ms = Date.now() - new Date(dob).getTime();
  const y = Math.floor(ms / 31557600000);
  return y >= 2 ? `${y} y` : `${Math.max(0, Math.floor(ms / 2629800000))} mo`;
};
export const todayStr = () => new Date().toLocaleDateString('sv-SE');
export const nowInput = () => new Date().toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T');

// ---- form field builders ----
export const field = (label, name, { type = 'text', value = '', required = false, attrs = '', hint = '' } = {}) =>
  `<label for="f_${name}">${esc(label)}${required ? ' *' : ''}</label>` +
  `<input id="f_${name}" name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} ${attrs}>` +
  (hint ? `<div class="muted small">${esc(hint)}</div>` : '');
export const textarea = (label, name, { value = '', rows = 3, required = false } = {}) =>
  `<label for="f_${name}">${esc(label)}${required ? ' *' : ''}</label><textarea id="f_${name}" name="${name}" rows="${rows}" ${required ? 'required' : ''}>${esc(value)}</textarea>`;
export const select = (label, name, options, selected = '') =>
  `<label for="f_${name}">${esc(label)}</label><select id="f_${name}" name="${name}">` +
  options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, cap(o)]; return `<option value="${esc(v)}" ${String(v) === String(selected) ? 'selected' : ''}>${esc(l)}</option>`; }).join('') + '</select>';
export const checkbox = (label, name, checked = false) =>
  `<label class="check"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}> ${esc(label)}</label>`;

export function formValues(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') { if (el.dataset.multi) { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); } else out[el.name] = el.checked; }
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.type === 'file') out[el.name] = el.files[0] || null;
    else out[el.name] = el.value;
  }
  return out;
}

// Modal form. onSubmit(values) may throw -> message shown inside the modal, modal stays open.
export function modal(title, bodyHtml, { submitLabel = 'Save', onSubmit, wide = false, noSubmit = false } = {}) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<form class="modal ${wide ? 'wide' : ''}" novalidate><h2>${esc(title)}</h2>${bodyHtml}<div class="err hidden" role="alert"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>${noSubmit ? 'Close' : 'Cancel'}</button>${noSubmit ? '' : `<button class="btn" type="submit">${esc(submitLabel)}</button>`}</div></form>`;
  document.body.append(ov);
  const form = $('form', ov);
  const close = () => ov.remove();
  $('[data-close]', ov).onclick = close;
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('.err', form); errBox.classList.add('hidden');
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const btn = $('button[type=submit]', form); if (btn) btn.disabled = true;
    try { await onSubmit?.(formValues(form), form); close(); }
    catch (err) { errBox.textContent = err.message || 'Something went wrong'; errBox.classList.remove('hidden'); if (btn) btn.disabled = false; }
  });
  setTimeout(() => $('input,select,textarea', form)?.focus(), 30);
  return { close, form };
}

export function confirmBox(message, onYes, label = 'Confirm') {
  modal('Please confirm', `<p>${esc(message)}</p>`, { submitLabel: label, onSubmit: onYes });
}

// Read a File as base64 (without the data: prefix)
export const fileToBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = () => reject(new Error('Could not read the file'));
  r.readAsDataURL(file);
});

// Shrink a photo in the browser before upload (keeps requests small)
export const resizeImage = (file, max = 900) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    resolve(c.toDataURL('image/jpeg', 0.8));
  };
  img.onerror = () => reject(new Error('That file is not a valid image'));
  img.src = URL.createObjectURL(file);
});

// Chart.js helper (library loaded from CDN in index.html). Destroys the previous chart on a canvas.
const charts = new WeakMap();
export function drawChart(canvas, config) {
  charts.get(canvas)?.destroy();
  if (!window.Chart) { canvas.replaceWith(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Chart library failed to load (offline?)' })); return; }
  charts.set(canvas, new window.Chart(canvas, config));
}
export const ts = (s) => Date.parse(String(s).replace(' ', 'T'));
export const shortDate = (v) => new Date(v).toLocaleDateString([], { month: 'short', day: 'numeric' });
export const COLORS = ['#0f766e', '#c62828', '#2563a8', '#b26a00', '#7b3fa0', '#555'];
