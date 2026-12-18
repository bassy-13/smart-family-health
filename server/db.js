// Database layer.
// Uses libSQL (SQLite dialect). Locally it is a file (data/app.db);
// in production set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN to use a free hosted Turso database.
import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import 'dotenv/config';

const url = process.env.TURSO_DATABASE_URL || 'file:data/app.db';
if (url.startsWith('file:')) mkdirSync('data', { recursive: true });

export const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
export const isRemote = !url.startsWith('file:');

// all(): returns an array of plain row objects
export const all = async (sql, args = []) => (await db.execute({ sql, args })).rows.map((r) => ({ ...r }));
// get(): first row or null
export const get = async (sql, args = []) => (await all(sql, args))[0] ?? null;
// run(): INSERT/UPDATE/DELETE -> { id, changes }
export const run = async (sql, args = []) => {
  const r = await db.execute({ sql, args });
  return { id: r.lastInsertRowid != null ? Number(r.lastInsertRowid) : null, changes: r.rowsAffected };
};
// batch(): several statements in one transaction -> [[sql, args], ...]
export const batch = (stmts) => db.batch(stmts.map(([sql, args = []]) => ({ sql, args })), 'write');
