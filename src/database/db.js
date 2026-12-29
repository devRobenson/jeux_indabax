// Acces SQLite via node:sqlite (aucune dependance native).
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const env = require('../config/env');

let db = null;

function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(env.DB_PATH), { recursive: true });
  db = new DatabaseSync(env.DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  const schema = fs.readFileSync(path.join(env.DATA_DIR, 'database', 'schema.sql'), 'utf8');
  db.exec(schema);
  // Migrations legères pour les bases existantes.
  const cols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
  if (!cols.includes('accepting')) {
    db.exec('ALTER TABLE sessions ADD COLUMN accepting INTEGER NOT NULL DEFAULT 0');
  }
  return db;
}

// Petit helper pour les requetes parametrees.
function all(sql, ...params) { return getDb().prepare(sql).all(...params); }
function get(sql, ...params) { return getDb().prepare(sql).get(...params); }
function run(sql, ...params) { return getDb().prepare(sql).run(...params); }
// Transactions avec imbrication via SAVEPOINT.
let txDepth = 0;
function tx(fn) {
  const d = getDb();
  if (txDepth === 0) d.exec('BEGIN IMMEDIATE');
  else d.exec(`SAVEPOINT sp_${txDepth}`);
  txDepth++;
  try {
    const result = fn();
    txDepth--;
    if (txDepth === 0) d.exec('COMMIT');
    else d.exec(`RELEASE SAVEPOINT sp_${txDepth}`);
    return result;
  } catch (err) {
    txDepth--;
    if (txDepth === 0) d.exec('ROLLBACK');
    else {
      d.exec(`ROLLBACK TO SAVEPOINT sp_${txDepth}`);
      d.exec(`RELEASE SAVEPOINT sp_${txDepth}`);
    }
    throw err;
  }
}

function close() { if (db) { db.close(); db = null; } }

module.exports = { getDb, all, get, run, tx, close };
