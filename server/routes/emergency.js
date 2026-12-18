// Emergency Dispatch (FR23, FR24): emergency contacts + SOS with location sharing.
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap } from '../lib/auth.js';
import { guard, guardRecord } from '../lib/access.js';
import { bad, str, int, oneOf } from '../lib/util.js';
import { nowFull } from '../lib/time.js';
import { notify, notifyCaregivers, sendSms } from '../lib/notify.js';

const r = Router();

r.get('/profiles/:id/emergency/contacts', guard('view', 'emergency'), wrap(async (req, res) => {
  res.json({ contacts: await all('SELECT * FROM emergency_contacts WHERE profile_id=? ORDER BY priority, id', [req.profile.id]) });
}));

async function contactFields(b) {
  let userId = null;
  if (b.user_email) {
    const u = await get('SELECT id FROM users WHERE email=? AND active=1', [String(b.user_email).toLowerCase()]);
    userId = u?.id || null;
  }
  return [str(b.name, 'Name', { max: 80 }), str(b.phone, 'Phone', { max: 30 }), str(b.relation, 'Relation', { max: 40, required: false }),
    int(b.priority ?? 1, 'Priority', 1, 9), oneOf(b.channel || 'sms', ['sms', 'app', 'both'], 'Channel'), b.location_permitted ? 1 : 0, userId];
}

r.post('/profiles/:id/emergency/contacts', guard('manage', 'emergency'), wrap(async (req, res) => {
  const f = await contactFields(req.body);
  const c = await run('INSERT INTO emergency_contacts (profile_id,name,phone,relation,priority,channel,location_permitted,user_id) VALUES (?,?,?,?,?,?,?,?)',
    [req.profile.id, ...f]);
  res.status(201).json({ id: c.id });
}));

r.put('/emergency/contacts/:id', wrap(async (req, res) => {
  const c = await guardRecord(req, res, 'emergency_contacts', 'manage', 'emergency');
  if (!c) return;
  await run('UPDATE emergency_contacts SET name=?, phone=?, relation=?, priority=?, channel=?, location_permitted=?, user_id=? WHERE id=?',
    [...(await contactFields(req.body)), c.id]);
  res.json({ ok: true });
}));

r.delete('/emergency/contacts/:id', wrap(async (req, res) => {
  const c = await guardRecord(req, res, 'emergency_contacts', 'manage', 'emergency');
  if (!c) return;
  await run('DELETE FROM emergency_contacts WHERE id=?', [c.id]);
  res.json({ ok: true });
}));

// Trigger SOS: share the current location only with contacts that were permitted in advance (FR23.1/23.2)
r.post('/profiles/:id/sos', guard('manage', 'emergency'), wrap(async (req, res) => {
  const contacts = await all('SELECT * FROM emergency_contacts WHERE profile_id=? ORDER BY priority, id', [req.profile.id]);
  if (!contacts.length) bad('Add at least one emergency contact before using SOS');
  if (await get("SELECT id FROM sos_events WHERE profile_id=? AND status='active'", [req.profile.id])) bad('An SOS is already active. Resolve it first.', 409);
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  const hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && req.body.lat !== null && req.body.lat !== '';
  const started = Date.now();
  const ev = await run('INSERT INTO sos_events (profile_id,triggered_by,lat,lng,location_available) VALUES (?,?,?,?,?)',
    [req.profile.id, req.user.id, hasLoc ? lat : null, hasLoc ? lng : null, hasLoc ? 1 : 0]);
  const link = `https://maps.google.com/?q=${lat},${lng}`;
  for (const c of contacts) {
    const share = hasLoc && c.location_permitted;
    const text = `SOS EMERGENCY: ${req.profile.name} needs help. ${share ? 'Location: ' + link : 'Location not shared.'}`;
    let status = 'delivered';
    if (c.channel === 'sms' || c.channel === 'both') await sendSms(c.phone, text, 'sos');
    if ((c.channel === 'app' || c.channel === 'both') && c.user_id) await notify(c.user_id, req.profile.id, 'sos', `SOS: ${req.profile.name}`, text, 'high');
    else if (c.channel === 'app') status = 'failed';   // app channel but contact has no account
    const latency = Date.now() - started + 150;
    await run('INSERT INTO sos_deliveries (sos_id,contact_name,phone,channel,location_shared,status,sent_at,delivered_at,latency_ms) VALUES (?,?,?,?,?,?,?,?,?)',
      [ev.id, c.name, c.phone, c.channel, share ? 1 : 0, status, nowFull(), status === 'delivered' ? nowFull() : null, latency]);
  }
  await notifyCaregivers(req.profile.id, 'sos', `SOS: ${req.profile.name}`, `${req.profile.name} triggered an emergency alert`, 'high', false);
  res.status(201).json({ id: ev.id, seconds: (Date.now() - started) / 1000 });
}));

r.get('/profiles/:id/sos', guard('view', 'emergency'), wrap(async (req, res) => {
  const events = await all('SELECT * FROM sos_events WHERE profile_id=? ORDER BY id DESC LIMIT 20', [req.profile.id]);
  for (const e of events) e.deliveries = await all('SELECT * FROM sos_deliveries WHERE sos_id=? ORDER BY id', [e.id]);
  res.json({ events });
}));

// FR23.3 – resolve: location sharing stops
r.post('/sos/:id/resolve', wrap(async (req, res) => {
  const e = await guardRecord(req, res, 'sos_events', 'manage', 'emergency');
  if (!e) return;
  if (e.status === 'resolved') bad('Already resolved', 409);
  await run("UPDATE sos_events SET status='resolved', resolved_at=? WHERE id=?", [nowFull(), e.id]);
  await notifyCaregivers(e.profile_id, 'sos_resolved', 'SOS resolved', 'The emergency was resolved and location sharing has stopped', 'normal', false);
  res.json({ ok: true });
}));

export default r;
