const express = require('express');
const QRCode = require('qrcode');
const db = require('../database/db');
const env = require('../config/env');
const engine = require('../services/quizEngine');
const participants = require('../services/participantService');
const { audit } = require('../middleware/auth');

const router = express.Router();

// Session officielle : la plus recente non interrompue. Aucun code exige.
// (declare AVANT /session/:code pour ne pas etre interceptee)
router.get('/session/official', (req, res) => {
  const s = db.get(
    `SELECT id, code, title, status, accepting FROM sessions
     WHERE status IN ('lobby','question','pause') ORDER BY id DESC LIMIT 1`);
  if (!s) return res.status(404).json({ error: 'Aucune session officielle' });
  res.json({
    session: {
      id: s.id, title: s.title, status: s.status, accepting: !!s.accepting,
      participants: engine.participantCount(s.id),
      total_questions: engine.sessionQuestionCount(s.id),
    },
  });
});

// Informations publiques d'une session (jamais de bonne reponse).
router.get('/session/:code', (req, res) => {
  const s = db.get('SELECT id, code, title, status, created_at, started_at, ended_at FROM sessions WHERE code=?',
    String(req.params.code || '').toUpperCase().trim());
  if (!s) return res.status(404).json({ error: 'Session introuvable' });
  res.json({
    session: {
      id: s.id, code: s.code, title: s.title, status: s.status,
      participants: engine.participantCount(s.id),
      total_questions: engine.sessionQuestionCount(s.id),
      created_at: s.created_at, started_at: s.started_at, ended_at: s.ended_at,
    },
    join_url: `${env.PUBLIC_BASE_URL}/join?code=${s.code}`,
  });
});

// Session active la plus recente (pour l'ecran de projection sans code).
router.get('/latest-session', (req, res) => {
  const s = db.get(
    `SELECT id, code, title, status FROM sessions
     WHERE status IN ('lobby','question','pause','finished') ORDER BY id DESC LIMIT 1`);
  if (!s) return res.status(404).json({ error: 'Aucune session' });
  res.json({ session: { id: s.id, code: s.code, title: s.title, status: s.status } });
});

router.post('/join', (req, res) => {
  const { code, pseudo } = req.body || {};
  let s;
  if (code) {
    s = db.get('SELECT id FROM sessions WHERE code=?', String(code).toUpperCase().trim());
  } else {
    // session officielle : la plus recente en lobby (inscriptions possibles)
    s = db.get(`SELECT id FROM sessions WHERE status='lobby' ORDER BY id DESC LIMIT 1`);
  }
  if (!s) return res.status(404).json({ error: 'Aucune session officielle pour le moment' });
  const result = participants.joinSession(s.id, pseudo);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({
    token: result.token,
    participant: { id: result.participant.id, pseudo: result.participant.pseudo, status: result.participant.status },
    session: { id: s.id, code: String(code).toUpperCase().trim() },
  });
});

// Reconnexion : le client dispose deja du jeton.
router.get('/me', (req, res) => {
  const token = req.headers['x-participant-token'];
  const p = participants.authenticate(token);
  if (!p) return res.status(401).json({ error: 'Jeton invalide' });
  const own = engine.ownResult(p.session_id ?? p.sid, p.id);
  res.json({
    participant: { id: p.id, pseudo: p.pseudo, status: p.status, score: p.score, correct_count: p.correct_count },
    session: { id: p.sid, status: p.session_status },
    result: own?.result || null,
  });
});

// Evenements participant signales hors Socket.IO (fetch keepalive, ex. fermeture d'onglet).
// 'closed' et 'second_tab' comptent des l'inscription ; 'hidden' seulement une fois le quiz lance.
router.post('/participant-event', (req, res) => {
  const token = req.headers['x-participant-token'] || req.body?.token;
  const p = participants.authenticate(token);
  if (!p) return res.status(401).json({ error: 'Jeton invalide' });
  const type = String(req.body?.type || '');
  if (!['closed', 'second_tab', 'hidden'].includes(type)) {
    return res.status(400).json({ error: 'Type inconnu' });
  }
  const s = db.get('SELECT status FROM sessions WHERE id=?', p.sid);
  const active = s && ['lobby', 'question', 'pause'].includes(s.status);
  const quizRunning = s && ['question', 'pause'].includes(s.status);
  const counts = type === 'hidden' ? quizRunning : active;
  if (counts && p.status !== 'disqualifie') {
    participants.addViolation(p.id, p.sid, type, JSON.stringify({ via: 'http' }));
    participants.disqualify(p.id, `Evenement interdit : ${type}`);
    audit('system', 'disqualification', { participant: p.id, session: p.sid, type });
    return res.json({ ok: true, disqualified: true });
  }
  res.json({ ok: true, disqualified: false });
});

// Correction post-quiz : questions + bonnes reponses. Disponible UNIQUEMENT apres la fin.
router.get('/review/:code', (req, res) => {
  const s = db.get('SELECT id, status FROM sessions WHERE code=?',
    String(req.params.code || '').toUpperCase().trim());
  if (!s) return res.status(404).json({ error: 'Session introuvable' });
  const review = engine.sessionReview(s.id);
  if (!review) return res.status(409).json({ error: 'Correction disponible apres la fin du quiz' });
  res.json({ review });
});

// Classement final public : disponible UNIQUEMENT apres la fin du quiz.
router.get('/results/:code', (req, res) => {
  const s = db.get('SELECT id, status FROM sessions WHERE code=?',
    String(req.params.code || '').toUpperCase().trim());
  if (!s) return res.status(404).json({ error: 'Session introuvable' });
  if (s.status !== 'finished') return res.status(409).json({ error: 'Resultats pas encore disponibles' });
  const results = db.all(
    `SELECT r.rank, p.pseudo, r.score, r.correct_count AS correct, r.total_time_ms AS time_ms,
       r.disqualified, p.answers_count AS answers
     FROM results r JOIN participants p ON p.id = r.participant_id
     WHERE r.session_id=? ORDER BY r.rank`, s.id);
  res.json({ results, total: engine.sessionQuestionCount(s.id) });
});

// QR code local (SVG) pour l'URL de jointure.
router.get('/qr/:code', async (req, res) => {
  const code = String(req.params.code || '').toUpperCase().trim();
  const url = `${env.PUBLIC_BASE_URL}/join?code=${encodeURIComponent(code)}`;
  try {
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 256 });
    res.type('svg').send(svg);
  } catch {
    res.status(500).json({ error: 'QR impossible' });
  }
});

// Regle anti-triche affichee avant inscription.
router.get('/rules', (req, res) => res.json({
  rules: [
    'Une seule reponse par question, envoiee depuis votre appareil.',
    'Le chronometre est gere par le serveur : 10 secondes par question.',
    'Changer d onglet, masquer la page, fermer l onglet ou ouvrir un second onglet pendant le jeu entraine une disqualification.',
    'Les appels, SMS et interruptions systeme comptent aussi : restez dans l application et concentre.',
    'Le score et le classement ne sont visibles qu a la fin du concours.',
  ],
}));

module.exports = router;
