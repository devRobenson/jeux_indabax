// Moteur de quiz : autorite serveur pour le chronometrage, les reponses et le score.
// Etat runtime en memoire (timers) + etat persistant dans SQLite.
const crypto = require('crypto');
const db = require('../database/db');
const env = require('../config/env');
const scoring = require('./scoring');
const qs = require('./questionService');

const PAUSE_MS = 3000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Runtime par session active : { id, code, index, total, startedAtMs, timer, pauseTimer, violated:Set, distributing }
const runtime = new Map();

function genCode() {
  for (let tries = 0; tries < 50; tries++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!db.get('SELECT id FROM sessions WHERE code = ?', code)) return code;
  }
  throw new Error('Impossible de generer un code de session unique');
}

function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Creation / selection ----------

// questionIds explicites OU tirage aleatoire parmi les questions validees.
function resolveQuestionIds({ questionIds, count, filters }) {
  if (Array.isArray(questionIds) && questionIds.length) {
    const valid = questionIds.map(Number).filter(id =>
      db.get(`SELECT id FROM questions WHERE id=? AND status='valide'`, id));
    if (valid.length !== questionIds.length) {
      throw new Error('Certaines questions sont introuvables ou non validees');
    }
    return valid;
  }
  let sql = `SELECT q.id FROM questions q JOIN categories c ON c.id=q.category_id WHERE q.status='valide'`;
  const params = [];
  if (filters?.category) { sql += ' AND c.name = ?'; params.push(filters.category); }
  if (filters?.difficulty) { sql += ' AND q.difficulty = ?'; params.push(filters.difficulty); }
  sql += ' ORDER BY RANDOM()';
  const rows = db.all(sql, ...params);
  const requested = (count === undefined || count === null || count === '') ? 10 : Number(count);
  if (!Number.isInteger(requested) || requested < 1) {
    throw new Error('Nombre de questions invalide (entier superieur ou egal a 1)');
  }
  const n = Math.min(requested, rows.length);
  if (n < 1) throw new Error('Aucune question disponible pour cette selection');
  return rows.slice(0, n).map(r => r.id);
}

// ---------- Payloads publics (JAMAIS de bonne reponse) ----------

function sessionQuestionAt(sessionId, position) {
  return db.get('SELECT * FROM session_questions WHERE session_id=? AND position=?', sessionId, position);
}

function publicQuestionPayload(sq, sessionId, rt) {
  const options = JSON.parse(sq.options_json); // [{t, c}] dans l'ordre A..F
  return {
    position: sq.position + 1,
    total: rt.total,
    question_id: sq.question_id,
    text: db.get('SELECT text FROM questions WHERE id = ?', sq.question_id).text,
    options: options.map((o, i) => ({ letter: String.fromCharCode(65 + i), text: o.t })),
    duration_s: env.QUESTION_DURATION_S,
    ends_in_ms: env.QUESTION_DURATION_S * 1000,
    server_time: Date.now(),
  };
}

function participantCount(sessionId) {
  return db.get(`SELECT COUNT(*) AS n FROM participants WHERE session_id=? AND status != 'deconnecte'`, sessionId).n;
}

// Liste des pseudos connectes — reservee au moderateur (pas de score ni de reponse).
function participantList(sessionId) {
  return db.all(
    `SELECT pseudo, status FROM participants WHERE session_id=? AND status != 'deconnecte' ORDER BY pseudo`,
    sessionId);
}

function answersReceived(sessionId) {
  return db.get('SELECT answers_received AS n FROM sessions WHERE id=?', sessionId).n;
}

function broadcastLobby(io, sessionId) {
  const s = db.get('SELECT * FROM sessions WHERE id=?', sessionId);
  const payload = {
    type: 'presence', code: s.code, title: s.title, accepting: !!s.accepting,
    status: s.status,
    participants: participantCount(sessionId),
    total_questions: sessionQuestionCount(sessionId),
  };
  io.to(`s:${sessionId}`).emit('state', payload);
  io.to(`m:${sessionId}`).emit('state', { ...payload, participants_list: participantList(sessionId) });
}

function sessionQuestionCount(sessionId) {
  return db.get('SELECT COUNT(*) AS n FROM session_questions WHERE session_id=?', sessionId).n;
}

// ---------- Cycle de vie ----------

function createSession({ title, questionIds, count, filters, shuffleQuestions = true, shuffleOptions = true }) {
  const ids = resolveQuestionIds({ questionIds, count, filters });
  const ordered = shuffleQuestions ? shuffle(ids) : ids;
  return db.tx(() => {
    const code = genCode();
    const info = db.run(
      `INSERT INTO sessions (code, title, status, question_ids) VALUES (?, ?, 'lobby', ?)`,
      code, title || 'INDABAX QUIZ', JSON.stringify(ordered));
    const sessionId = Number(info.lastInsertRowid);
    const stmt = db.getDb().prepare(
      'INSERT INTO session_questions (session_id, position, question_id, options_json) VALUES (?, ?, ?, ?)');
    ordered.forEach((qid, pos) => {
      const q = qs.getQuestion(qid);
      let options = q.options.map(o => ({ t: o.text, c: o.is_correct ? 1 : 0 }));
      if (shuffleOptions) options = shuffle(options);
      //Tri stable par position d'origine pour conserver l'unicite
      stmt.run(sessionId, pos, qid, JSON.stringify(options));
    });
    return db.get('SELECT * FROM sessions WHERE id=?', sessionId);
  });
}

function listSessions() {
  return db.all(`SELECT s.*, (SELECT COUNT(*) FROM participants p WHERE p.session_id=s.id AND p.status!='deconnecte') AS participants
    FROM sessions s ORDER BY s.id DESC LIMIT 50`);
}

function getSession(id) { return db.get('SELECT * FROM sessions WHERE id=?', id); }

function getRuntime(sessionId) { return runtime.get(sessionId) || null; }

function clearTimers(rt) {
  if (rt?.timer) clearTimeout(rt.timer);
  if (rt?.pauseTimer) clearTimeout(rt.pauseTimer);
  if (rt) { rt.timer = null; rt.pauseTimer = null; }
}

function startSession(io, sessionId) {
  const s = getSession(sessionId);
  if (!s) throw new Error('Session introuvable');
  if (s.status !== 'lobby') throw new Error(`Session en etat ${s.status}`);
  db.run(`UPDATE sessions SET status='question', started_at=datetime('now'), accepting=0 WHERE id=?`, sessionId);
  const rt = {
    id: sessionId, code: s.code, index: 0,
    total: sessionQuestionCount(sessionId),
    startedAtMs: Date.now(), timer: null, pauseTimer: null,
    violated: new Set(), distributing: false,
  };
  runtime.set(sessionId, rt);
  launchQuestion(io, sessionId, rt);
  return true;
}

function launchQuestion(io, sessionId, rt) {
  const sq = sessionQuestionAt(sessionId, rt.index);
  if (!sq) { finishSession(io, sessionId); return; }
  rt.startedAtMs = Date.now();
  rt.violated = new Set();
  rt.distributing = false;
  db.run(`UPDATE sessions SET question_index=?, question_started_at=?, status='question', answers_received=0 WHERE id=?`,
    rt.index, new Date(rt.startedAtMs).toISOString(), sessionId);
  const payload = publicQuestionPayload(sq, sessionId, rt);
  io.to(`s:${sessionId}`).emit('question', payload);
  io.to(`m:${sessionId}`).emit('question', { ...payload, participants: participantCount(sessionId) });
  rt.timer = setTimeout(() => closeQuestion(io, sessionId, rt), env.QUESTION_DURATION_S * 1000);
}

function closeQuestion(io, sessionId, rt) {
  if (rt.distributing) return;
  rt.distributing = true;
  db.run(`UPDATE sessions SET status='pause' WHERE id=?`, sessionId);
  const sq = sessionQuestionAt(sessionId, rt.index);
  const dist = db.all(
    `SELECT option_letter AS letter, COUNT(*) AS n FROM answers WHERE question_id=? GROUP BY option_letter`,
    sq.question_id);
  const correctCount = db.get(
    `SELECT COUNT(*) AS n FROM answers a JOIN session_questions sq ON sq.question_id=a.question_id
     WHERE sq.session_id=? AND sq.position=? AND a.is_correct=1`, sessionId, rt.index).n;
  const total = participantCount(sessionId);
  const reveal = {
    type: 'question_reveal', position: rt.index + 1, total: rt.total,
    distribution: dist, correct_count: correctCount, total_participants: total,
  };
  io.to(`s:${sessionId}`).emit('state', reveal);
  io.to(`m:${sessionId}`).emit('state', { ...reveal, participants: total });
  rt.pauseTimer = setTimeout(() => {
    rt.index++;
    if (rt.index >= rt.total) finishSession(io, sessionId);
    else launchQuestion(io, sessionId, rt);
  }, PAUSE_MS);
}

function finishSession(io, sessionId) {
  const rt = runtime.get(sessionId);
  clearTimers(rt);
  const participants = db.all(
    `SELECT id, pseudo, score, correct_count, total_time_ms, answers_count, status
     FROM participants WHERE session_id=?`, sessionId);
  const ranked = scoring.rankParticipants(participants);
  db.tx(() => {
    db.run(`UPDATE sessions SET status='finished', ended_at=datetime('now') WHERE id=?`, sessionId);
    db.getDb().prepare('DELETE FROM results WHERE session_id=?').run(sessionId);
    const ins = db.getDb().prepare(
      'INSERT INTO results (session_id, participant_id, rank, score, correct_count, total_time_ms, disqualified) VALUES (?,?,?,?,?,?,?)');
    for (const p of ranked) {
      ins.run(sessionId, p.id, p.rank, p.score, p.correct_count, p.total_time_ms,
        p.status === 'disqualifie' ? 1 : 0);
    }
    // questions utilisees marquees
    const qsStmt = db.getDb().prepare('UPDATE questions SET used_count = used_count + 1 WHERE id=?');
    db.all('SELECT question_id FROM session_questions WHERE session_id=?', sessionId)
      .forEach(r => qsStmt.run(r.question_id));
  });
  runtime.delete(sessionId);
  const resultsPayload = ranked.map(p => ({
    rank: p.rank, pseudo: p.pseudo, score: p.score,
    correct: p.correct_count, time_ms: p.total_time_ms,
    disqualified: p.status === 'disqualifie',
    answers: p.answers_count,
  }));
  // Classement complet : moderateur + ecran de projection uniquement.
  const full = { results: resultsPayload, total: rt?.total ?? sessionQuestionCount(sessionId) };
  io.to(`m:${sessionId}`).emit('finished', full);
  io.to(`screen:${sessionId}`).emit('finished', full);
  // Chaque participant ne recoit QUE son propre resultat.
  for (const p of ranked) {
    io.to(`p:${p.id}`).emit('my_result', {
      rank: p.rank, score: p.score, correct: p.correct_count,
      total_questions: full.total, time_ms: p.total_time_ms,
      disqualified: p.status === 'disqualifie',
    });
  }
  broadcastLobby(io, sessionId);
}

// Correction post-quiz : chaque question avec ses options et la bonne reponse.
// Reservee aux ecrans apres la fin (jamais pendant le concours).
function sessionReview(sessionId) {
  const s = getSession(sessionId);
  if (!s || s.status !== 'finished') return null;
  return db.all(
    `SELECT sq.position, q.text, q.explanation, q.source_url, sq.options_json
     FROM session_questions sq JOIN questions q ON q.id = sq.question_id
     WHERE sq.session_id=? ORDER BY sq.position`, sessionId)
    .map(r => ({
      position: r.position + 1, text: r.text, explanation: r.explanation, source_url: r.source_url,
      options: JSON.parse(r.options_json).map((o, i) => ({
        letter: String.fromCharCode(65 + i), text: o.t, correct: !!o.c,
      })),
    }));
}

// Le moderateur ouvre les inscriptions : les participants peuvent alors rejoindre.
function openRegistration(io, sessionId) {
  const s = getSession(sessionId);
  if (!s) throw new Error('Session introuvable');
  if (s.status !== 'lobby') throw new Error(`Inscriptions impossibles : session ${s.status}`);
  db.run(`UPDATE sessions SET accepting=1 WHERE id=?`, sessionId);
  broadcastLobby(io, sessionId);
  return true;
}

function closeRegistration(sessionId) {
  db.run(`UPDATE sessions SET accepting=0 WHERE id=?`, sessionId);
}

function abortSession(io, sessionId) {
  const rt = runtime.get(sessionId);
  clearTimers(rt);
  runtime.delete(sessionId);
  db.run(`UPDATE sessions SET status='aborted', ended_at=datetime('now') WHERE id=?`, sessionId);
  io.to(`s:${sessionId}`).emit('state', { type: 'aborted' });
  io.to(`m:${sessionId}`).emit('state', { type: 'aborted' });
}

// Apres redemarrage : les sessions interrompues en cours sont cloturees.
function recoverOnBoot() {
  db.run(`UPDATE sessions SET status='aborted', ended_at=datetime('now') WHERE status IN ('question','pause')`);
}

// ---------- Reponses ----------

function submitAnswer(sessionId, participant, optionLetter) {
  const rt = runtime.get(sessionId);
  const s = getSession(sessionId);
  if (!s || s.status !== 'question' || !rt) return { error: 'no_active_question' };
  if (participant.status === 'disqualifie') return { error: 'disqualified' };
  const letter = String(optionLetter || '').toUpperCase();
  if (!/^[A-F]$/.test(letter)) return { error: 'invalid_option' };

  const sq = sessionQuestionAt(sessionId, rt.index);
  const elapsedMs = Date.now() - rt.startedAtMs;
  if (elapsedMs > env.QUESTION_DURATION_S * 1000) return { error: 'too_late' };

  const options = JSON.parse(sq.options_json);
  const idx = letter.charCodeAt(0) - 65;
  if (idx >= options.length) return { error: 'invalid_option' };
  const opt = options[idx];
  const isCorrect = !!opt.c;
  const points = isCorrect ? scoring.computePoints(elapsedMs) : 0;

  try {
    db.run(
      `INSERT INTO answers (participant_id, question_id, option_letter, is_correct, points, elapsed_ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
      participant.id, sq.question_id, letter, isCorrect ? 1 : 0, points, elapsedMs);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return { error: 'already_answered' };
    throw e;
  }

  db.run(
    `UPDATE participants SET score = score + ?, correct_count = correct_count + ?,
       total_time_ms = total_time_ms + ?, answers_count = answers_count + 1
     WHERE id = ?`,
    points, isCorrect ? 1 : 0, isCorrect ? elapsedMs : 0, participant.id);
  db.run(`UPDATE sessions SET answers_received = answers_received + 1 WHERE id=?`, sessionId);

  return { ok: true, correct: isCorrect, points, elapsed_ms: elapsedMs, position: rt.index + 1 };
}

// Retour propre a un participant : son score courant (apres fin) ou sa progression.
function ownResult(sessionId, participantId) {
  const p = db.get('SELECT * FROM participants WHERE id=?', participantId);
  if (!p) return null;
  const r = db.get('SELECT * FROM results WHERE session_id=? AND participant_id=?', sessionId, participantId);
  return { participant: p, result: r || null };
}

module.exports = {
  runtime, genCode, shuffle, createSession, listSessions, getSession, getRuntime,
  sessionQuestionCount, participantCount, participantList, answersReceived, broadcastLobby,
  startSession, launchQuestion, closeQuestion, finishSession, abortSession,
  recoverOnBoot, submitAnswer, ownResult, publicQuestionPayload, sessionQuestionAt,
  openRegistration, closeRegistration, sessionReview,
};
