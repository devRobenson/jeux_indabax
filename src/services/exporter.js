// Exports CSV des resultats et sauvegarde de la base.
const fs = require('fs');
const path = require('path');
const db = require('../database/db');
const env = require('../config/env');

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Export des resultats d'une session.
function exportSessionResults(sessionId) {
  const session = db.get('SELECT * FROM sessions WHERE id=?', sessionId);
  if (!session) throw new Error('Session introuvable');
  const rows = db.all(
    `SELECT r.rank, p.pseudo, r.score, r.correct_count, r.total_time_ms, r.disqualified
     FROM results r JOIN participants p ON p.id = r.participant_id
     WHERE r.session_id = ? ORDER BY r.rank`, sessionId);
  const header = 'rang;pseudo;score;reponses_correctes;temps_ms;disqualifie';
  const lines = rows.map(r =>
    [r.rank ?? '', r.pseudo, r.score, r.correct_count, r.total_time_ms, r.disqualified].map(csvEscape).join(';'));
  return { filename: `resultats_session_${session.code}.csv`, content: '﻿' + [header, ...lines].join('\n') };
}

// Export de la banque de questions (format compatible re-import).
function exportQuestionsCsv() {
  const qs = db.all(`SELECT q.*, c.name AS category,
      (SELECT letter FROM question_options WHERE question_id=q.id AND is_correct=1) AS correct
    FROM questions q JOIN categories c ON c.id=q.category_id ORDER BY q.id`);
  const header = 'question,choix_a,choix_b,choix_c,choix_d,choix_e,choix_f,bonne_reponse,explication,categorie,difficulte,source_url,duree_s';
  const letters = ['A','B','C','D','E','F'];
  const lines = qs.map(q => {
    const opts = db.all('SELECT letter, text FROM question_options WHERE question_id=? ORDER BY sort_order', q.id);
    const byLetter = {};
    opts.forEach(o => byLetter[o.letter] = o.text);
    return [
      q.text, ...letters.map(l => byLetter[l] || ''), q.correct || '',
      q.explanation, q.category, q.difficulty, q.source_url || '', q.duration_s
    ].map(csvEscape).join(',');
  });
  return { filename: 'banque_questions.csv', content: '﻿' + [header, ...lines].join('\n') };
}

// Sauvegarde : copie a chaud du fichier SQLite (WAL checkpoint d'abord).
function backupDatabase() {
  const dir = path.join(env.DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  db.getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `indabax_${stamp}.db`);
  fs.copyFileSync(env.DB_PATH, dest);
  return dest;
}

module.exports = { exportSessionResults, exportQuestionsCsv, backupDatabase };

// CLI : node src/services/exporter.js --session=ID | --questions | --backup
if (require.main === module) {
  const arg = process.argv.find(a => a.startsWith('--'));
  try {
    let out;
    if (arg === '--questions') out = exportQuestionsCsv();
    else if (arg === '--backup') { console.log(backupDatabase()); process.exit(0); }
    else {
      const id = parseInt((arg || '').split('=')[1], 10);
      if (!id) throw new Error('Usage: --session=ID | --questions | --backup');
      out = exportSessionResults(id);
    }
    const dest = path.join(env.DATA_DIR, 'exports');
    fs.mkdirSync(dest, { recursive: true });
    const file = path.join(dest, out.filename);
    fs.writeFileSync(file, out.content);
    console.log('Export ecrit : ' + file);
  } catch (e) { console.error(e.message); process.exit(1); }
  process.exit(0);
}
