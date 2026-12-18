// Time helpers. Schedules (medication times, appointments...) are stored as local wall-clock
// strings "YYYY-MM-DD HH:MM" in the app time zone (APP_TZ, default Africa/Cairo).
const TZ = process.env.APP_TZ || 'Africa/Cairo';

const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

export const nowFull = (d = new Date()) => fmt.format(d);           // "2026-12-17 12:56:00"
export const nowLocal = () => nowFull().slice(0, 16);               // "2026-12-17 12:56"
export const today = () => nowFull().slice(0, 10);                  // "2026-12-17"

const toDate = (s) => new Date(`${s.slice(0, 10)}T${(s.slice(11, 16) || '00:00')}:00Z`);
const toStr = (d) => d.toISOString().slice(0, 16).replace('T', ' ');

export const addMinutes = (local, m) => toStr(new Date(toDate(local).getTime() + m * 60000));
export const addDays = (day, n) => addMinutes(`${day} 00:00`, n * 1440).slice(0, 10);
export const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' '); // UTC, same as datetime('now')
export const hoursAgoSql = (h) => new Date(Date.now() - h * 3600000).toISOString().slice(0, 19).replace('T', ' ');
export const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const isLocalDateTime = (s) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(s || '');
export const normLocal = (s) => s.replace('T', ' ').slice(0, 16);
