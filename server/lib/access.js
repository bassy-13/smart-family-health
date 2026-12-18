// Access control + audit logging (FR7, FR8, FR22.4, NFR2, NFR6).
//
// Who can see / change a health profile?
//   1. The profile owner (the patient / elderly user) or the guardian (parent of a child) -> "owner"
//   2. A user the owner granted access to directly (family caregiver or a doctor)     -> grant level
//   3. Hospital staff: needs BOTH an assignment by the hospital admin AND a grant
//      given by the patient to that hospital (FR22.4)                                  -> org grant level
// Levels: view < manage.  A grant can be restricted to categories (scope).
import { all, get, run } from '../db.js';
import { STAFF_ROLES } from './auth.js';

const RANK = { view: 1, manage: 2, owner: 3 };

export async function accessFor(user, profileId) {
  const profile = await get('SELECT * FROM profiles WHERE id=?', [profileId]);
  if (!profile) return { profile: null, level: null };
  if (profile.owner_user_id === user.id || profile.guardian_user_id === user.id)
    return { profile, level: 'owner', scope: 'all' };

  const direct = await get(
    'SELECT level,scope FROM access_grants WHERE profile_id=? AND grantee_user_id=? AND active=1',
    [profileId, user.id]);
  if (direct) return { profile, level: direct.level, scope: direct.scope };

  if (STAFF_ROLES.includes(user.role) && user.org_id) {
    const assigned = await get(
      'SELECT id FROM staff_assignments WHERE profile_id=? AND staff_user_id=? AND active=1', [profileId, user.id]);
    const orgGrant = assigned && await get(
      'SELECT level,scope FROM access_grants WHERE profile_id=? AND grantee_org_id=? AND active=1', [profileId, user.org_id]);
    if (orgGrant) return { profile, level: orgGrant.level, scope: orgGrant.scope };
  }
  return { profile, level: null };
}

const scopeAllows = (scope, category) =>
  !category || !scope || scope === 'all' || scope.split(',').map((s) => s.trim()).includes(category);

export async function writeAudit(user, profileId, action, outcome = 'allowed') {
  // avoid flooding the log: skip identical event by the same user within 60 seconds
  const dup = await get(
    `SELECT id FROM audit_logs WHERE profile_id=? AND user_id=? AND action=? AND outcome=?
     AND created_at > datetime('now','-60 seconds')`, [profileId, user.id, action, outcome]);
  if (dup) return;
  await run('INSERT INTO audit_logs (profile_id,user_id,user_name,user_role,action,outcome) VALUES (?,?,?,?,?,?)',
    [profileId, user.id, user.name, user.role, action, outcome]);
}

// Route guard:  guard('view','medications')  /  guard('manage','wounds')
// Puts req.profile and req.level on the request. Logs every access (allowed or denied).
export const guard = (need = 'view', category = null, param = 'id') => async (req, res, next) => {
  try {
    const profileId = Number(req.params[param]);
    if (!Number.isInteger(profileId)) return res.status(400).json({ error: 'Invalid profile id' });
    const { profile, level, scope } = await accessFor(req.user, profileId);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    const label = `${req.method} ${category || 'profile'}`;
    if (!level || !scopeAllows(scope, category) || RANK[level] < RANK[need]) {
      await writeAudit(req.user, profileId, label, 'denied');
      return res.status(403).json({ error: 'You do not have permission to access this health record' });
    }
    if (req.method === 'GET' || need === 'manage') await writeAudit(req.user, profileId, label, 'allowed');
    req.profile = profile; req.level = level; req.scope = scope;
    next();
  } catch (e) { next(e); }
};

// Resolve a child record (e.g. a dose, wound, appointment) to its profile and re-check access.
export async function guardRecord(req, res, table, need, category) {
  const id = Number(req.params.id);
  const row = Number.isInteger(id) ? await get(`SELECT * FROM ${table} WHERE id=?`, [id]) : null;
  if (!row) { res.status(404).json({ error: 'Record not found' }); return null; }
  const profileId = row.profile_id;
  const { profile, level, scope } = await accessFor(req.user, profileId);
  if (!profile || !level || !scopeAllows(scope, category) || RANK[level] < RANK[need]) {
    await writeAudit(req.user, profileId, `${req.method} ${category}`, 'denied');
    res.status(403).json({ error: 'You do not have permission to access this health record' });
    return null;
  }
  if (req.method === 'GET' || need === 'manage') await writeAudit(req.user, profileId, `${req.method} ${category}`, 'allowed');
  req.profile = profile; req.level = level;
  return row;
}

// All profiles a user may open, with the access level.
export async function accessibleProfiles(user) {
  const rows = await all('SELECT * FROM profiles ORDER BY id');
  const out = [];
  for (const p of rows) {
    const a = await accessFor(user, p.id);
    if (a.level) out.push({ ...p, access: a.level, scope: a.scope });
  }
  return out;
}
