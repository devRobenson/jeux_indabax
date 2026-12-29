// API REST - espace administrateur technique.
const express = require('express');
const db = require('../database/db');
const qs = require('../services/questionService');
const csvImport = require('../services/csvImport');
const engine = require('../services/quizEngine');
const exporter = require('../services/exporter');
const auth = require('../middleware/auth');

const router = express.Router();

router.post('/auth/login', auth.login);
router.post('/auth/change-password', auth.requireAdmin, auth.changePassword);
router.get('/auth/me', auth.requireAdmin, (req, res) => res.json({ admin: req.admin }));

// Creation des comptes moderateur : 2 maximum, puis inscription fermee.
// Le moderateur s'inscrit le jour J avant d'ouvrir les inscriptions participants.
const MAX_MODERATORS = 2;

router.get('/moderator-setup', (req, res) => {
  const n = db.get(`SELECT COUNT(*) AS n FROM admins WHERE role='moderator'`).n;
  res.json({ needs_setup: n < MAX_MODERATORS, count: n, max: MAX_MODERATORS });
});

router.post('/moderator-setup', (req, res) => {
  const existing = db.get(`SELECT COUNT(*) AS n FROM admins WHERE role='moderator'`).n;
  if (existing >= MAX_MODERATORS) {
    return res.status(403).json({ error: 'Le nombre maximum de comptes moderateur est atteint' });
  }
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!/^[A-Za-z0-9_\-.]{3,30}$/.test(username)) {
    return res.status(400).json({ error: 'Identifiant invalide (3-30 caracteres : lettres, chiffres, _ - .)' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Mot de passe : 8 caracteres minimum' });
  }
  if (db.get('SELECT id FROM admins WHERE username=?', username)) {
    return res.status(409).json({ error: 'Cet identifiant est deja pris' });
  }
  const { hashPassword } = require('../security/crypto');
  const { salt, hash } = hashPassword(password);
  db.run(`INSERT INTO admins (username, password_hash, salt, role) VALUES (?, ?, ?, 'moderator')`,
    username, hash, salt);
  auth.audit(username, 'moderator_setup', {});
  res.status(201).json({ ok: true });
});

const tech = [auth.requireAdmin, auth.requireRole('technical')];

// ---------- Questions ----------
router.get('/questions', ...tech, (req, res) => {
  const { q, category, difficulty, status, limit = 200, offset = 0 } = req.query;
  res.json({
    total: qs.countQuestions({ category, difficulty, status }),
    questions: qs.listQuestions({ q, category, difficulty, status, limit: Math.min(+limit, 500), offset: +offset }),
  });
});

router.get('/questions/:id', ...tech, (req, res) => {
  const question = qs.getQuestion(+req.params.id);
  if (!question) return res.status(404).json({ error: 'Question introuvable' });
  res.json({ question });
});

router.post('/questions', ...tech, (req, res) => {
  const { question, errors } = qs.normalizeQuestion(req.body || {});
  if (errors.length) return res.status(400).json({ errors });
  const id = qs.insertQuestion(question);
  auth.audit(req.admin.username, 'question_created', { id });
  res.status(201).json({ id });
});

router.put('/questions/:id', ...tech, (req, res) => {
  const { question, errors } = qs.normalizeQuestion(req.body || {});
  if (errors.length) return res.status(400).json({ errors });
  try {
    const ok = qs.updateQuestion(+req.params.id, question);
    if (!ok) return res.status(404).json({ error: 'Question introuvable' });
  } catch (e) {
    if (e.code === 'LOCKED') return res.status(409).json({ error: e.message });
    throw e;
  }
  auth.audit(req.admin.username, 'question_updated', { id: +req.params.id });
  res.json({ ok: true });
});

router.delete('/questions/:id', ...tech, (req, res) => {
  try {
    const ok = qs.deleteQuestion(+req.params.id);
    if (!ok) return res.status(404).json({ error: 'Question introuvable' });
    auth.audit(req.admin.username, 'question_deleted', { id: +req.params.id });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'LOCKED') return res.status(409).json({ error: e.message });
    throw e;
  }
});

router.get('/categories', ...tech, (req, res) => res.json({ categories: qs.listCategories() }));
router.get('/questions-duplicates', ...tech, (req, res) => res.json({ duplicates: qs.findDuplicates() }));

// ---------- Import CSV ----------
router.post('/questions/import/preview', ...tech, express.text({ type: ['text/csv', 'text/plain', 'application/octet-stream'], limit: '2mb' }), (req, res) => {
  const text = typeof req.body === 'string' ? req.body : '';
  if (!text.trim()) return res.status(400).json({ error: 'CSV vide' });
  const result = csvImport.previewCsv(text);
  res.json(result);
});

router.post('/questions/import/commit', ...tech, (req, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'Aucune ligne a importer' });
  if (rows.length > 5000) return res.status(400).json({ error: 'Trop de lignes (max 5000)' });
  const result = csvImport.commitCsv(rows);
  auth.audit(req.admin.username, 'csv_import', { inserted: result.inserted, skipped: result.skipped });
  res.json(result);
});

// ---------- Sessions ----------
router.get('/sessions', auth.requireAdmin, (req, res) => res.json({ sessions: engine.listSessions() }));

// Creation de session : technical ET moderator (le moderateur prepare le quiz officiel).
const canMakeSession = [auth.requireAdmin, auth.requireRole('technical', 'moderator')];
router.post('/sessions', ...canMakeSession, (req, res) => {
  try {
    const { title, questionIds, count, filters, shuffleQuestions, shuffleOptions } = req.body || {};
    const session = engine.createSession({ title, questionIds, count, filters, shuffleQuestions, shuffleOptions });
    auth.audit(req.admin.username, 'session_created', { id: session.id, code: session.code });
    res.status(201).json({ session });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.get('/sessions/:id', ...tech, (req, res) => {
  const s = engine.getSession(+req.params.id);
  if (!s) return res.status(404).json({ error: 'Session introuvable' });
  const questions = db.all(
    `SELECT sq.position, q.id, q.text, c.name AS category, q.difficulty,
       (SELECT letter FROM question_options WHERE question_id=q.id AND is_correct=1) AS correct
     FROM session_questions sq JOIN questions q ON q.id=sq.question_id
     JOIN categories c ON c.id=q.category_id WHERE sq.session_id=? ORDER BY sq.position`, s.id);
  res.json({ session: s, questions });
});

router.delete('/sessions/:id', ...tech, (req, res) => {
  const s = engine.getSession(+req.params.id);
  if (!s) return res.status(404).json({ error: 'Session introuvable' });
  if (['question', 'pause'].includes(s.status)) {
    return res.status(409).json({ error: 'Session en cours : interrompre d\'abord' });
  }
  if (s.status === 'lobby') engine.abortSession(req.app.get('io'), s.id);
  db.run('DELETE FROM sessions WHERE id=?', s.id);
  auth.audit(req.admin.username, 'session_deleted', { id: s.id, code: s.code });
  res.json({ ok: true });
});

router.post('/sessions/:id/abort', ...tech, (req, res) => {
  engine.abortSession(req.app.get('io'), +req.params.id);
  res.json({ ok: true });
});

// ---------- Exports & sauvegarde ----------
const canExport = [auth.requireAdmin, auth.requireRole('technical', 'moderator')];
router.get('/sessions/:id/export', ...canExport, (req, res) => {
  try {
    const { filename, content } = exporter.exportSessionResults(+req.params.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  } catch (e) { res.status(404).json({ error: e.message }); }
});

router.get('/export/questions.csv', ...tech, (req, res) => {
  const { filename, content } = exporter.exportQuestionsCsv();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
});

router.post('/backup', ...tech, (req, res) => {
  const dest = exporter.backupDatabase();
  auth.audit(req.admin.username, 'backup', { dest });
  res.json({ ok: true, path: dest });
});

// ---------- Stats techniques ----------
router.get('/stats', ...tech, (req, res) => {
  res.json({
    questions: qs.countQuestions(),
    questions_validated: qs.countQuestions({ status: 'valide' }),
    categories: qs.listCategories().length,
    participants_total: db.get('SELECT COUNT(*) AS n FROM participants').n,
    answers_total: db.get('SELECT COUNT(*) AS n FROM answers').n,
    violations_total: db.get('SELECT COUNT(*) AS n FROM violations').n,
    sessions: db.get('SELECT COUNT(*) AS n FROM sessions').n,
    duplicates: qs.findDuplicates(),
  });
});

module.exports = router;
