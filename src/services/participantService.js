const db = require('../database/db');
const { generateParticipantToken, hashToken } = require('../security/crypto');
const env = require('../config/env');

const PSEUDO_RE = /^[A-Za-z0-9_\-\.]{2,20}$/;

function sessionExists(sessionId) {
  return !!db.get('SELECT id FROM sessions WHERE id = ?', sessionId);
}

function joinSession(sessionId, pseudo) {
  pseudo = String(pseudo || '').trim();
  if (!PSEUDO_RE.test(pseudo)) {
    return { error: 'Pseudo invalide (2-20 caracteres : lettres, chiffres, _ - .)' };
  }
  const session = db.get('SELECT * FROM sessions WHERE id = ?', sessionId);
  if (!session) return { error: 'Session introuvable' };
  // Inscriptions : uniquement pendant le lobby, apres ouverture par le moderateur.
  if (session.status !== 'lobby' || !session.accepting) {
    return { error: 'Les inscriptions ne sont pas ouvertes pour le moment' };
  }

  const count = db.get('SELECT COUNT(*) AS n FROM participants WHERE session_id = ? AND status != ?', sessionId, 'deconnecte').n;
  if (count >= env.MAX_PARTICIPANTS_PER_SESSION) return { error: 'Session complète' };

  const existing = db.get('SELECT * FROM participants WHERE session_id = ? AND pseudo = ?', sessionId, pseudo);
  if (existing && existing.status !== 'deconnecte') {
    return { error: 'Pseudo deja utilise dans cette session' };
  }

  if (existing) {
    // reconnexion : nouveau jeton, statut actif
    const token = generateParticipantToken();
    db.run(`UPDATE participants SET token_hash=?, status='actif', last_seen_at=datetime('now') WHERE id=?`,
      hashToken(token), existing.id);
    return { participant: { ...existing, status: 'actif' }, token };
  }

  const token = generateParticipantToken();
  const info = db.run(
    `INSERT INTO participants (session_id, pseudo, token_hash, status, last_seen_at)
     VALUES (?, ?, ?, 'actif', datetime('now'))`, sessionId, pseudo, hashToken(token));
  return { participant: db.get('SELECT * FROM participants WHERE id = ?', Number(info.lastInsertRowid)), token };
}

function authenticate(token) {
  if (!token) return null;
  return db.get(`SELECT p.*, s.status AS session_status, s.id AS sid FROM participants p
    JOIN sessions s ON s.id = p.session_id WHERE p.token_hash = ?`, hashToken(token));
}

function markSeen(participantId) {
  db.run(`UPDATE participants SET last_seen_at = datetime('now'),
    status = CASE WHEN status='deconnecte' THEN 'actif' ELSE status END WHERE id = ?`, participantId);
}

function addViolation(participantId, sessionId, type, detail) {
  db.run('INSERT INTO violations (participant_id, session_id, type, detail) VALUES (?, ?, ?, ?)',
    participantId, sessionId, type, detail || null);
}

function disqualify(participantId, reason) {
  db.run(`UPDATE participants SET status='disqualifie' WHERE id=?`, participantId);
  return reason;
}

module.exports = { joinSession, authenticate, markSeen, addViolation, disqualify, sessionExists, PSEUDO_RE };
