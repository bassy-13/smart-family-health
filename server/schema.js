// Database schema (SQLite dialect). Every table maps to a subsystem in the PM1 report.
import { db } from './db.js';

export const TABLES = [
  // ---- Institutional Administration / accounts (FR22) ----
  `CREATE TABLE IF NOT EXISTS organizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('patient','parent','elderly','doctor','surgeon','nurse','admin')),
    phone TEXT, org_id INTEGER REFERENCES organizations(id),
    active INTEGER NOT NULL DEFAULT 1,
    reset_token TEXT, reset_expires TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  // A "profile" is the long-term health profile (a person being cared for).
  `CREATE TABLE IF NOT EXISTS profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_user_id INTEGER REFERENCES users(id),      -- the user whose own profile this is
    guardian_user_id INTEGER REFERENCES users(id),   -- parent/guardian for child profiles
    name TEXT NOT NULL, dob TEXT, sex TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('child','adult','elderly')),
    medical_history TEXT,
    checkin_time TEXT NOT NULL DEFAULT '09:00', checkin_window_min INTEGER NOT NULL DEFAULT 120,
    min_daily_steps INTEGER NOT NULL DEFAULT 1000, max_inactive_min INTEGER NOT NULL DEFAULT 240,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Access Control & Audit (FR7, FR8) ----
  `CREATE TABLE IF NOT EXISTS access_grants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL REFERENCES profiles(id),
    grantee_user_id INTEGER REFERENCES users(id),
    grantee_org_id INTEGER REFERENCES organizations(id),
    level TEXT NOT NULL CHECK (level IN ('view','manage')),
    scope TEXT NOT NULL DEFAULT 'all',               -- 'all' or comma list of categories
    active INTEGER NOT NULL DEFAULT 1,
    granted_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')), revoked_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS staff_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL REFERENCES profiles(id),
    staff_user_id INTEGER NOT NULL REFERENCES users(id),
    assigned_by INTEGER REFERENCES users(id), active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER, user_id INTEGER, user_name TEXT, user_role TEXT,
    action TEXT NOT NULL, outcome TEXT NOT NULL DEFAULT 'allowed',
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Family Care (FR1, FR2, FR4) ----
  `CREATE TABLE IF NOT EXISTS vaccinations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    vaccine TEXT NOT NULL, dose_no INTEGER DEFAULT 1, given_on TEXT NOT NULL, notes TEXT,
    created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS medications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL, dosage TEXT NOT NULL, times TEXT NOT NULL,   -- "08:00,20:00"
    start_date TEXT NOT NULL, end_date TEXT,
    reminder_window_min INTEGER NOT NULL DEFAULT 30,
    is_analgesic INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS dose_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medication_id INTEGER NOT NULL REFERENCES medications(id), profile_id INTEGER NOT NULL,
    scheduled_at TEXT NOT NULL,                                       -- local "YYYY-MM-DD HH:MM"
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','taken','missed')),
    taken_at TEXT, taken_by INTEGER, reminder_sent INTEGER NOT NULL DEFAULT 0, escalated INTEGER NOT NULL DEFAULT 0,
    UNIQUE (medication_id, scheduled_at))`,
  `CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    doctor_user_id INTEGER REFERENCES users(id), scheduled_at TEXT NOT NULL, purpose TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled','completed')),
    attendance TEXT CHECK (attendance IN ('attended','missed')), expedited INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Elderly Monitoring (FR5, FR6) ----
  `CREATE TABLE IF NOT EXISTS checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    day TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('good','fair','poor')), notes TEXT,
    submitted_at TEXT NOT NULL DEFAULT (datetime('now')), submitted_by INTEGER,
    UNIQUE (profile_id, day))`,
  `CREATE TABLE IF NOT EXISTS checkin_misses (
    profile_id INTEGER NOT NULL, day TEXT NOT NULL, notified_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (profile_id, day))`,
  `CREATE TABLE IF NOT EXISTS activity_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    recorded_at TEXT NOT NULL, steps INTEGER NOT NULL DEFAULT 0, inactive_min INTEGER NOT NULL DEFAULT 0,
    fall_detected INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'device')`,
  `CREATE TABLE IF NOT EXISTS activity_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    activity_id INTEGER, reason TEXT NOT NULL, details TEXT,
    detected_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Wound & Injury Monitoring (FR3) ----
  `CREATE TABLE IF NOT EXISTS wounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    injury_type TEXT NOT NULL, injury_date TEXT NOT NULL, observations TEXT,
    created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS wound_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, wound_id INTEGER NOT NULL REFERENCES wounds(id),
    image_data TEXT NOT NULL, taken_on TEXT NOT NULL, note TEXT,
    uploaded_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Medical Documents (FR13) ----
  `CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    category TEXT NOT NULL CHECK (category IN ('laboratory','imaging','report')),
    title TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    content TEXT NOT NULL,                                           -- base64
    uploaded_by INTEGER, uploaded_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Symptoms & Care Plan (FR14-FR16) ----
  `CREATE TABLE IF NOT EXISTS symptoms (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    description TEXT NOT NULL, severity INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 10),
    occurred_at TEXT NOT NULL, notes TEXT, recorded_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS care_instructions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    title TEXT NOT NULL, description TEXT NOT NULL, health_condition TEXT, issued_on TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
    issued_by INTEGER, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS care_targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL CHECK (kind IN ('vital','exercise','lifestyle')),
    title TEXT NOT NULL, metric TEXT,                                -- measurement type for 'vital'
    comparator TEXT NOT NULL DEFAULT 'lte' CHECK (comparator IN ('lte','gte')),
    target_value REAL NOT NULL, unit TEXT, current_value REAL NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0, created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Telemetry Integration (FR21) ----
  `CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL, type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','disconnected','error')),
    last_sync TEXT, last_error TEXT, paired_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    device_id INTEGER REFERENCES devices(id),
    type TEXT NOT NULL CHECK (type IN ('systolic','diastolic','heart_rate','temperature','spo2','weight')),
    value REAL NOT NULL, unit TEXT, recorded_at TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual', recorded_by INTEGER)`,

  // ---- Emergency Dispatch (FR23, FR24) ----
  `CREATE TABLE IF NOT EXISTS emergency_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL, phone TEXT NOT NULL, relation TEXT, priority INTEGER NOT NULL DEFAULT 1,
    channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms','app','both')),
    location_permitted INTEGER NOT NULL DEFAULT 1, user_id INTEGER REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS sos_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    triggered_at TEXT NOT NULL DEFAULT (datetime('now')), triggered_by INTEGER,
    lat REAL, lng REAL, location_available INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','resolved')), resolved_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS sos_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sos_id INTEGER NOT NULL REFERENCES sos_events(id),
    contact_name TEXT NOT NULL, phone TEXT, channel TEXT NOT NULL, location_shared INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL, sent_at TEXT NOT NULL, delivered_at TEXT, latency_ms INTEGER)`,
  // Simulated SMS gateway: every SMS the system "sends" is recorded here.
  `CREATE TABLE IF NOT EXISTS sms_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, to_phone TEXT, body TEXT NOT NULL, kind TEXT,
    status TEXT NOT NULL DEFAULT 'delivered', created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
    profile_id INTEGER, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
    priority TEXT NOT NULL DEFAULT 'normal', is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Clinical Decision Support (FR9, FR10, FR12) ----
  `CREATE TABLE IF NOT EXISTS clinical_flags (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    rule_code TEXT NOT NULL, reason TEXT NOT NULL, criterion TEXT NOT NULL,
    priority TEXT NOT NULL CHECK (priority IN ('high','medium','low')),
    audience TEXT NOT NULL DEFAULT 'doctor' CHECK (audience IN ('doctor','surgeon')),
    details TEXT,                                                     -- JSON: measurements, symptoms, history
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewed','follow_up','no_action')),
    pending_action TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS flag_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id INTEGER NOT NULL REFERENCES clinical_flags(id),
    clinician_id INTEGER NOT NULL, clinician_name TEXT, decision TEXT NOT NULL, notes TEXT, rationale TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS followup_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, flag_id INTEGER REFERENCES clinical_flags(id),
    profile_id INTEGER NOT NULL, title TEXT NOT NULL, due_date TEXT,
    status TEXT NOT NULL DEFAULT 'open', created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  // ---- Surgical Recovery (FR17-FR20) ----
  `CREATE TABLE IF NOT EXISTS surgery_episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id),
    procedure_name TEXT NOT NULL, milestones TEXT, target_days INTEGER NOT NULL DEFAULT 30,
    pain_interval_hours INTEGER NOT NULL DEFAULT 6, vitals_frequency_hours INTEGER NOT NULL DEFAULT 12,
    pain_threshold INTEGER NOT NULL DEFAULT 7,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')),
    activated_by INTEGER, started_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT, completion_notes TEXT)`,
  `CREATE TABLE IF NOT EXISTS pain_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, episode_id INTEGER NOT NULL REFERENCES surgery_episodes(id),
    profile_id INTEGER NOT NULL, nrs INTEGER NOT NULL CHECK (nrs BETWEEN 0 AND 10),
    state TEXT NOT NULL CHECK (state IN ('rest','movement')), logged_at TEXT NOT NULL, logged_by INTEGER)`,
  `CREATE TABLE IF NOT EXISTS rehab_regimens (
    id INTEGER PRIMARY KEY AUTOINCREMENT, episode_id INTEGER NOT NULL REFERENCES surgery_episodes(id),
    profile_id INTEGER NOT NULL, exercise TEXT NOT NULL, repetitions INTEGER NOT NULL,
    times TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, configured_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS rehab_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, regimen_id INTEGER NOT NULL REFERENCES rehab_regimens(id),
    profile_id INTEGER NOT NULL, scheduled_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','partial','deferred')),
    reason TEXT, logged_at TEXT, reminder_sent INTEGER NOT NULL DEFAULT 0,
    UNIQUE (regimen_id, scheduled_at))`,
  `CREATE TABLE IF NOT EXISTS home_visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT, episode_id INTEGER NOT NULL REFERENCES surgery_episodes(id),
    profile_id INTEGER NOT NULL, nurse_id INTEGER NOT NULL, nurse_name TEXT,
    mobility TEXT NOT NULL, dressing TEXT NOT NULL,
    systolic REAL, diastolic REAL, heart_rate REAL, temperature REAL, notes TEXT,
    visited_at TEXT NOT NULL DEFAULT (datetime('now')))`,

  `CREATE INDEX IF NOT EXISTS idx_meas ON measurements(profile_id, type, recorded_at)`,
  `CREATE INDEX IF NOT EXISTS idx_doses ON dose_logs(profile_id, scheduled_at)`,
  `CREATE INDEX IF NOT EXISTS idx_audit ON audit_logs(profile_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_notif ON notifications(user_id, is_read)`,
  `CREATE INDEX IF NOT EXISTS idx_flags ON clinical_flags(profile_id, status)`,
];

export async function migrate() {
  await db.batch(TABLES.map((sql) => ({ sql })), 'write');
}
