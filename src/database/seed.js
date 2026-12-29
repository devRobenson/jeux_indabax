// Seed : comptes admin + import de la banque initiale (samples/questions_indabax.csv).
// Idempotent : ne recree ni doublons de comptes ni doublons de questions.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const env = require('../config/env');
const { hashPassword } = require('../security/crypto');
const csvImport = require('../services/csvImport');

function ensureAdmin(username, password, role) {
  const existing = db.get('SELECT id FROM admins WHERE username = ?', username);
  if (existing) return 'existe';
  const { salt, hash } = hashPassword(password);
  db.run('INSERT INTO admins (username, password_hash, salt, role) VALUES (?, ?, ?, ?)',
    username, hash, salt, role);
  return 'cree';
}

function seedAdmins() {
  // Seul le compte technique est seme. Le compte moderateur est cree une seule fois
  // via POST /api/admin/moderator-setup (espace /moderator, premier acces).
  const r1 = ensureAdmin(env.ADMIN_TECHNICAL_USER, env.ADMIN_TECHNICAL_PASSWORD, 'technical');
  console.log(`[seed] admin technique '${env.ADMIN_TECHNICAL_USER}': ${r1}`);
}

function seedQuestions(force = false) {
  const count = db.get('SELECT COUNT(*) AS n FROM questions').n;
  const csvPath = path.join(env.DATA_DIR, 'samples', 'questions_indabax.csv');
  if (!fs.existsSync(csvPath)) { console.log('[seed] CSV initial absent, ignore'); return; }
  if (count > 0 && !force) { console.log(`[seed] ${count} questions deja presentes, ignore`); return; }
  if (force) {
    db.tx(() => {
      db.run('DELETE FROM question_options'); db.run('DELETE FROM questions');
      db.run('DELETE FROM categories');
    });
  }
  const text = fs.readFileSync(csvPath, 'utf8');
  const { rows, errors } = csvImport.previewCsv(text);
  if (errors.length) { console.error('[seed] CSV invalide:', errors); process.exitCode = 1; return; }
  const valid = rows.filter(r => r.errors.length === 0);
  const invalid = rows.filter(r => r.errors.length > 0);
  invalid.forEach(r => console.error(`[seed] ligne ${r.line} ignoree: ${r.errors.join(', ')}`));
  const result = csvImport.commitCsv(valid.map(r => ({ line: r.line, input: r.input })));
  console.log(`[seed] questions inserees: ${result.inserted}, ignorees: ${result.skipped + invalid.length}`);
}

if (require.main === module) {
  seedAdmins();
  seedQuestions(process.argv.includes('--force'));
  const total = db.get('SELECT COUNT(*) AS n FROM questions').n;
  console.log(`[seed] total questions en base: ${total}`);
  db.close();
}

module.exports = { seedAdmins, seedQuestions };
