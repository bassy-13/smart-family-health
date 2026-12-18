// Small validation helpers used by the routes.
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (msg, status = 400) => { throw new HttpError(status, msg); };

export const str = (v, name, { max = 200, required = true } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s && required) bad(`${name} is required`);
  if (s.length > max) bad(`${name} must be at most ${max} characters`);
  return s || null;
};
export const int = (v, name, min, max, { required = true } = {}) => {
  if ((v === undefined || v === null || v === '') && !required) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${name} must be a whole number between ${min} and ${max}`);
  return n;
};
export const num = (v, name, min, max) => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < min || n > max) bad(`${name} must be a number between ${min} and ${max}`);
  return n;
};
export const oneOf = (v, list, name) => {
  if (!list.includes(v)) bad(`${name} must be one of: ${list.join(', ')}`);
  return v;
};
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || '');

export const CATEGORIES = ['profile', 'medications', 'appointments', 'checkins', 'activity', 'symptoms', 'vitals',
  'wounds', 'documents', 'care', 'devices', 'surgery', 'emergency'];
