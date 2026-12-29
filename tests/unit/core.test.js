const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');

// DB temporaire isolee pour les tests.
process.env.DB_PATH = path.join(__dirname, '..', 'tmp', 'unit.db');
fs.mkdirSync(path.dirname(process.env.DB_PATH), { recursive: true });
fs.rmSync(process.env.DB_PATH, { force: true });

const { computePoints, rankParticipants } = require('../../src/services/scoring');
const { normalizeQuestion } = require('../../src/services/questionService');
const csvImport = require('../../src/services/csvImport');

test('computePoints : bareme 500 + bonus rapidite', () => {
  assert.strictEqual(computePoints(0), 1000);
  assert.strictEqual(computePoints(5000), 750);
  assert.strictEqual(computePoints(10000), 500);
  assert.strictEqual(computePoints(10001), 0);
  assert.strictEqual(computePoints(1500), 925); // 500 + 500*8.5/10 = 925
});

test('rankParticipants : score, puis correctes, puis temps', () => {
  const rows = [
    { id: 1, pseudo: 'a', score: 100, correct_count: 1, total_time_ms: 5000 },
    { id: 2, pseudo: 'b', score: 200, correct_count: 2, total_time_ms: 9000 },
    { id: 3, pseudo: 'c', score: 200, correct_count: 1, total_time_ms: 1000 },
    { id: 4, pseudo: 'd', score: 200, correct_count: 2, total_time_ms: 9000 }, // ex aequo avec b
  ];
  const ranked = rankParticipants(rows);
  assert.strictEqual(ranked[0].id, 2);
  assert.strictEqual(ranked[0].rank, 1);
  assert.strictEqual(ranked[1].id, 4);
  assert.strictEqual(ranked[1].rank, 1); // meme rang (ex aequo)
  assert.strictEqual(ranked[2].id, 3);
  assert.strictEqual(ranked[2].rank, 3);
  assert.strictEqual(ranked[3].id, 1);
});

test('normalizeQuestion : exige 6 propositions et 1 bonne reponse', () => {
  const base = {
    text: 'Q?', options: ['a1','a2','a3','a4','a5','a6'],
    bonne_reponse: 'C', category: 'Test', difficulty: 'facile', duration_s: 10,
  };
  const ok = normalizeQuestion(base);
  assert.deepStrictEqual(ok.errors, []);
  assert.strictEqual(ok.question.options.length, 6);

  const missing = normalizeQuestion({ ...base, options: ['a','b','c','d','e',''] });
  assert.ok(missing.errors.some(e => e.includes('F manquante')));

  const badLetter = normalizeQuestion({ ...base, bonne_reponse: 'Z' });
  assert.ok(badLetter.errors.some(e => e.includes('Bonne réponse invalide')));

  const dup = normalizeQuestion({ ...base, options: ['x','x','c','d','e','f'] });
  assert.ok(dup.errors.some(e => e.includes('identiques')));

  const badDur = normalizeQuestion({ ...base, duration_s: 30 });
  assert.ok(badDur.errors.some(e => e.includes('Durée invalide')));
});

test('csvImport : parse + detection d\'erreurs ligne par ligne', () => {
  const header = 'question,choix_a,choix_b,choix_c,choix_d,choix_e,choix_f,bonne_reponse,explication,categorie,difficulte,source_url,duree_s';
  const good = '"Q1","a","b","c","d","e","f","A","exp","Cat","facile","",10';
  const bad = '"Q2","a","b","c","d","e","f","Z","exp","Cat","facile","",10'; // mauvaise reponse
  const short = '"Q3","a","b"'; // colonnes manquantes
  const csv = header + '\n' + good + '\n' + bad + '\n' + short + '\n';
  const { rows, errors } = csvImport.previewCsv(csv);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(rows.length, 3);
  assert.strictEqual(rows[0].errors.length, 0);
  assert.ok(rows[1].errors.length > 0);
  assert.ok(rows[2].errors.length > 0);
});
