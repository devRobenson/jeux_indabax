const db = require('../database/db');
const { QUESTION_DURATION_S } = require('../config/env');

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const DIFFICULTIES = ['facile', 'intermediaire', 'avance'];
const STATUSES = ['brouillon', 'valide', 'archive'];

function normalizeQuestion(input) {
  // Valide et normalise une question. Leve une erreur avec .errors[] si invalide.
  const errors = [];
  const q = {
    text: String(input.text || '').trim(),
    explanation: String(input.explanation || '').trim(),
    category: String(input.category || '').trim(),
    difficulty: String(input.difficulty || 'intermediaire').trim().toLowerCase(),
    duration_s: parseInt(input.duration_s ?? QUESTION_DURATION_S, 10),
    source_url: input.source_url ? String(input.source_url).trim() : null,
    status: String(input.status || 'brouillon').trim().toLowerCase(),
    options: [],
    correct: String(input.bonne_reponse || input.correct || '').trim().toUpperCase(),
  };

  if (!q.text) errors.push('Énoncé manquant');
  if (!q.category) errors.push('Catégorie manquante');
  if (!DIFFICULTIES.includes(q.difficulty)) errors.push(`Difficulté invalide : ${q.difficulty}`);
  if (q.duration_s !== QUESTION_DURATION_S) errors.push(`Durée invalide : ${q.duration_s} (10 s obligatoire)`);
  if (!STATUSES.includes(q.status)) errors.push(`Statut invalide : ${q.status}`);
  if (q.source_url && !/^https?:\/\//i.test(q.source_url)) errors.push('source_url invalide');
  if (!LETTERS.includes(q.correct)) errors.push(`Bonne réponse invalide : ${q.correct}`);

  const opts = Array.isArray(input.options) ? input.options : [];
  const seen = new Map();
  const normalized = [];
  for (let i = 0; i < 6; i++) {
    const letter = LETTERS[i];
    let raw = opts[i];
    // Le CSV envoie des chaines ; le formulaire admin envoie {letter, text}.
    if (raw && typeof raw === 'object') raw = raw.text;
    if (raw === undefined && input[`choix_${letter.toLowerCase()}`] !== undefined) {
      raw = input[`choix_${letter.toLowerCase()}`];
    }
    const text = String(raw ?? '').trim();
    if (!text) errors.push(`Proposition ${letter} manquante`);
    const key = text.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) errors.push(`Propositions ${seen.get(key)} et ${letter} identiques`);
    seen.set(key, letter);
    normalized.push({ letter, text, sort_order: i });
  }
  q.options = normalized;
  return { question: q, errors };
}

function getCategoryId(name, create = true) {
  let cat = db.get('SELECT id FROM categories WHERE name = ?', name);
  if (!cat && create) {
    db.run('INSERT INTO categories (name) VALUES (?)', name);
    cat = db.get('SELECT id FROM categories WHERE name = ?', name);
  }
  return cat ? cat.id : null;
}

function insertQuestion(q) {
  return db.tx(() => {
    const catId = getCategoryId(q.category);
    const info = db.run(
      `INSERT INTO questions (text, explanation, category_id, difficulty, duration_s, source_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      q.text, q.explanation, catId, q.difficulty, q.duration_s, q.source_url, q.status
    );
    const qid = Number(info.lastInsertRowid);
    const stmt = db.getDb().prepare(
      'INSERT INTO question_options (question_id, letter, text, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    for (const o of q.options) {
      stmt.run(qid, o.letter, o.text, o.letter === q.correct ? 1 : 0, o.sort_order);
    }
    return qid;
  });
}

function updateQuestion(id, q) {
  return db.tx(() => {
    const existing = getQuestion(id);
    if (!existing) return false;
    if (existing.locked) {
      const e = new Error('Question verrouillée (utilisée dans une session)');
      e.code = 'LOCKED';
      throw e;
    }
    const catId = getCategoryId(q.category);
    db.run(
      `UPDATE questions SET text=?, explanation=?, category_id=?, difficulty=?, duration_s=?, source_url=?, status=?, updated_at=datetime('now')
       WHERE id=?`,
      q.text, q.explanation, catId, q.difficulty, q.duration_s, q.source_url, q.status, id
    );
    db.getDb().prepare('DELETE FROM question_options WHERE question_id = ?').run(id);
    const stmt = db.getDb().prepare(
      'INSERT INTO question_options (question_id, letter, text, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    for (const o of q.options) stmt.run(id, o.letter, o.text, o.letter === q.correct ? 1 : 0, o.sort_order);
    return true;
  });
}

function deleteQuestion(id) {
  const existing = getQuestion(id);
  if (!existing) return false;
  if (existing.locked) {
    const e = new Error('Question verrouillée (utilisée dans une session)');
    e.code = 'LOCKED';
    throw e;
  }
  db.run('DELETE FROM questions WHERE id = ?', id);
  return true;
}

// Une question est "verrouillée" si elle a deja ete utilisee dans une session passee.
function getQuestion(id) {
  const q = db.get(
    `SELECT q.*, c.name AS category FROM questions q JOIN categories c ON c.id = q.category_id WHERE q.id = ?`, id);
  if (!q) return null;
  q.options = db.all('SELECT letter, text, is_correct, sort_order FROM question_options WHERE question_id = ? ORDER BY sort_order', id);
  q.correct = q.options.find(o => o.is_correct)?.letter || null;
  q.locked = (q.used_count || 0) > 0;
  return q;
}

function listQuestions(filters = {}) {
  const where = [];
  const params = [];
  if (filters.q) { where.push('(q.text LIKE ? OR EXISTS (SELECT 1 FROM question_options o WHERE o.question_id=q.id AND o.text LIKE ?))'); params.push(`%${filters.q}%`, `%${filters.q}%`); }
  if (filters.category) { where.push('c.name = ?'); params.push(filters.category); }
  if (filters.difficulty) { where.push('q.difficulty = ?'); params.push(filters.difficulty); }
  if (filters.status) { where.push('q.status = ?'); params.push(filters.status); }
  const sql = `SELECT q.id, q.text, q.explanation, c.name AS category, q.difficulty, q.duration_s, q.source_url,
      q.status, q.created_at, q.used_count,
      (SELECT letter FROM question_options WHERE question_id=q.id AND is_correct=1) AS correct
    FROM questions q JOIN categories c ON c.id=q.category_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY q.id DESC LIMIT ? OFFSET ?`;
  params.push(filters.limit || 200, filters.offset || 0);
  return db.all(sql, ...params);
}

function listCategories() { return db.all('SELECT id, name FROM categories ORDER BY name'); }

function countQuestions(filters = {}) {
  const where = [];
  const params = [];
  if (filters.category) { where.push('c.name = ?'); params.push(filters.category); }
  if (filters.difficulty) { where.push('q.difficulty = ?'); params.push(filters.difficulty); }
  if (filters.status) { where.push('q.status = ?'); params.push(filters.status); }
  const sql = `SELECT COUNT(*) AS n FROM questions q JOIN categories c ON c.id=q.category_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
  return db.get(sql, ...params).n;
}

// Detecte les doublons potentiels (meme enonce normalise)
function findDuplicates() {
  return db.all(`SELECT lower(trim(text)) AS key, COUNT(*) AS n, GROUP_CONCAT(id) AS ids
    FROM questions GROUP BY key HAVING n > 1`);
}

// Questions utilisables pour une session : statut 'valide', non archivees.
function selectableQuestions() {
  return db.all(`SELECT q.id FROM questions q WHERE q.status = 'valide' ORDER BY q.id`);
}

module.exports = {
  LETTERS, DIFFICULTIES, STATUSES, QUESTION_DURATION_S,
  normalizeQuestion, insertQuestion, updateQuestion, deleteQuestion,
  getQuestion, listQuestions, listCategories, countQuestions,
  findDuplicates, selectableQuestions, getCategoryId,
};
