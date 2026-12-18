// In-app notifications (the bell icon).
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { wrap } from '../lib/auth.js';

const r = Router();

r.get('/notifications', wrap(async (req, res) => {
  const items = await all(
    `SELECT n.*, p.name AS profile_name FROM notifications n LEFT JOIN profiles p ON p.id=n.profile_id
     WHERE n.user_id=? ORDER BY n.id DESC LIMIT 100`, [req.user.id]);
  const unread = (await get('SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0', [req.user.id])).c;
  res.json({ notifications: items, unread });
}));

r.post('/notifications/read-all', wrap(async (req, res) => {
  await run('UPDATE notifications SET is_read=1 WHERE user_id=?', [req.user.id]);
  res.json({ ok: true });
}));

r.post('/notifications/:id/read', wrap(async (req, res) => {
  await run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', [Number(req.params.id), req.user.id]);
  res.json({ ok: true });
}));

export default r;
