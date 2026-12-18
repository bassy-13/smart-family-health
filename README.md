# Smart Family Health Monitoring & Continuous Care Platform

CSE251 bonus implementation: a working web application for the proposal and PM1 report
(family care, elderly monitoring, emergency SOS, clinical decision support, surgical recovery, hospital administration).

**Stack:** Node.js 20+ · Express (REST API) · libSQL/SQLite database (local file, or free hosted Turso in production) · vanilla JavaScript single-page frontend (no build step) · Chart.js.

## Run locally
```bash
npm install
npm start            # http://localhost:3000   (creates data/app.db and loads demo data on first start)
npm run seed         # wipe and reload the demo data
npm test             # 109 end-to-end API checks on a throw-away database
```
Demo accounts (password for all: `Passw0rd!`):

| Role | Email | Notes |
|---|---|---|
| Patient | sara@demo.com | recovering from appendectomy (Post-Surgery Care Mode) |
| Elderly user | hassan@demo.com | hypertension, check-ins, SOS, devices |
| Parent / guardian | mona@demo.com | child profile + caregiver of Hassan |
| Doctor | dr.omar@demo.com | clinical flags, trends, care plans |
| Surgeon | dr.layla@demo.com | activates recovery mode, rehab, surgical flags |
| Home nurse | nurse.nour@demo.com | visit assessments, medications |
| Hospital admin | admin@demo.com | staff accounts, assignments, SMS log |

## Deploy (free)
See `docs/GUIDE_AR.md` (Arabic, step by step). Short version: push to GitHub -> create a free Turso database ->
create a Render web service from the repo -> set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `JWT_SECRET`.

## Project layout
```
server/
  index.js            Express app, route mounting, error handler
  db.js  schema.js    database connection + all CREATE TABLE statements
  seed.js             demo data
  lib/                auth (JWT), access (consent + audit), rules (clinical flags), scheduler (reminders), notify (+ simulated SMS)
  routes/             one file per subsystem (auth, profiles, family, records, emergency, clinical, surgery, admin, notifications)
public/               single-page frontend (index.html, css/, js/ + js/pages/)
tests/smoke.test.js   API test suite
```

## What is simulated
No external services are called: the SMS gateway (every SMS is written to the `sms_log` table and shown on the admin page),
the wearable/IoT device gateway (the "Demo" buttons on the Devices page) and e-mail (password-reset code is shown on screen).
The "AI" flags are transparent rule-based criteria (see `server/lib/rules.js`), not a trained model.
