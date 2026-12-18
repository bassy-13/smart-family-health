// Entry point: Express app = REST API (/api/*) + static frontend (public/).
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from './schema.js';
import { get } from './db.js';
import { authenticate, requireRole, wrap } from './lib/auth.js';
import { HttpError } from './lib/util.js';
import { startScheduler, tick } from './lib/scheduler.js';
import { seed } from './seed.js';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profiles.js';
import familyRoutes from './routes/family.js';
import recordRoutes from './routes/records.js';
import emergencyRoutes from './routes/emergency.js';
import clinicalRoutes from './routes/clinical.js';
import surgeryRoutes from './routes/surgery.js';
import adminRoutes from './routes/admin.js';
import notificationRoutes from './routes/notifications.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));
app.use((req, res, next) => {            // basic security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.get('/api/health', wrap(async (req, res) => {
  await get('SELECT 1');
  res.json({ ok: true });
}));

app.use('/api/auth', authRoutes);
// everything below requires a valid login
app.use('/api', authenticate);
app.use('/api', profileRoutes, notificationRoutes, familyRoutes, recordRoutes, emergencyRoutes, clinicalRoutes, surgeryRoutes, adminRoutes);

// Demo helper: run the reminder scheduler right now instead of waiting up to 30 s
app.post('/api/demo/tick', wrap(async (req, res) => res.json(await tick())));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
// Chart.js is served from our own server (no dependency on a CDN)
app.use('/vendor/chart.js', express.static(path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist', 'chart.umd.js')));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// central error handler
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Upload is too large' });
  if (err instanceof SyntaxError) return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

const port = process.env.PORT || 3000;
await migrate();
if (!(await get('SELECT id FROM users LIMIT 1'))) { console.log('Empty database -> loading demo data'); await seed(); }
app.listen(port, () => console.log(`Smart Family Health running on http://localhost:${port}`));
startScheduler();
