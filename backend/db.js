'use strict';
/* Universal Creative Super Studio — Phase 4 database.
   Zero-dependency JSON document store with atomic writes (tmp + rename),
   suitable for a single-server deployment. For multi-server production,
   migrate to PostgreSQL using schema.sql (same collections/fields).
   Data file: $UCS_DATA_DIR/db.json  (default backend/data/db.json) */
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.UCS_DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const COLLECTIONS = ['users', 'sessions', 'teams', 'members', 'invites',
  'projects', 'revisions', 'assets', 'activity', 'tokens',
  'settings', 'templates', 'syncOps', 'tombstones'];

function emptyDb() {
  const db = { version: 4, migrations: [] };
  COLLECTIONS.forEach(c => { db[c] = []; });
  return db;
}
let db = null;
function load() {
  if (db) return db;
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    db = JSON.parse(raw);
    const fromVersion = db.version || 3;
    COLLECTIONS.forEach(c => { if (!Array.isArray(db[c])) db[c] = []; });
    if (!Array.isArray(db.migrations)) db.migrations = [];
    if (fromVersion < 4) { // non-destructive migration: only add collections
      db.migrations.push({ from: fromVersion, to: 4, at: Date.now(),
        note: 'added settings/templates/syncOps/tombstones collections' });
      db.version = 4;
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    db = emptyDb();
  }
  return db;
}
let lastAutoBackup = 0;
const AUTO_BACKUP_MS = +(process.env.UCS_AUTO_BACKUP_MS || 3600000);
function save() {
  // Synchronous atomic write + fsync: correctness/durability over throughput.
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp-' + process.pid;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(db)); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, DB_FILE);
  try { const dfd = fs.openSync(DATA_DIR, 'r'); fs.fsyncSync(dfd); fs.closeSync(dfd); } catch (e) {}
  maybeAutoBackup();
}
function maybeAutoBackup(force) {
  const t = Date.now();
  if (!force && t - lastAutoBackup < AUTO_BACKUP_MS) return null;
  lastAutoBackup = t;
  try {
    const file = backup();
    // rotate: keep newest 10 auto/manual backups
    const files = fs.readdirSync(DATA_DIR).filter(f => f.startsWith('backup-') && f.endsWith('.json'))
      .sort();
    while (files.length > 10) fs.unlinkSync(path.join(DATA_DIR, files.shift()));
    return file;
  } catch (e) { return null; }
}
function backup() {
  load();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const name = 'backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  const file = path.join(DATA_DIR, name);
  fs.writeFileSync(file, JSON.stringify(db, null, 2), { mode: 0o600 });
  return file;
}
function restoreFrom(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid backup shape');
  COLLECTIONS.forEach(c => { if (!Array.isArray(parsed[c])) throw new Error('Missing collection ' + c); });
  const raw = JSON.stringify(parsed);
  if (raw.includes('"__proto__"') || raw.includes('"constructor"') && raw.includes('"prototype"'))
    throw new Error('Suspicious keys in backup');
  parsed.users.forEach(u => { if (!u.id || !u.email || !u.passwordHash) throw new Error('Invalid user record'); });
  if (!Array.isArray(parsed.migrations)) parsed.migrations = [];
  parsed.version = 4;
  db = parsed;
  save();
  return db;
}
function resetForTests() { db = emptyDb(); }
module.exports = { load, save, backup, maybeAutoBackup, restoreFrom, resetForTests, DB_FILE, DATA_DIR, COLLECTIONS };
