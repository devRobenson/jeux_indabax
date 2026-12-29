// Socket.IO : trois roles - participant, moderateur, ecran de projection.
// Regle de confidentialite : le moderateur ne recoit JAMAIS les bonnes reponses,
// les scores individuels ni les reponses individuelles pendant le concours.
const db = require('../database/db');
const env = require('../config/env');
const { verifyAdminToken } = require('../security/crypto');
const participants = require('../services/participantService');
const engine = require('../services/quizEngine');
const auth = require('../middleware/auth');

function setupSockets(io) {
  io.on('connection', (socket) => {
    const { type, token, session_id, session_code } = socket.handshake.auth || {};

    if (type === 'participant') {
      const p = participants.authenticate(token);
      if (!p) return socket.disconnect(true);
      participants.markSeen(p.id);
      socket.data.participant = p;
      socket.join(`s:${p.sid}`);
      socket.join(`p:${p.id}`); // resultats individuels (my_result)
      engine.broadcastLobby(io, p.sid);
      socket.emit('state', currentPublicState(p.sid));
      socket.emit('welcome', { pseudo: p.pseudo, session_status: p.session_status });

      socket.on('answer', (payload) => {
        const fresh = db.get('SELECT * FROM participants WHERE id=?', p.id);
        if (!fresh) return;
        const result = engine.submitAnswer(p.sid, fresh, payload?.option);
        if (result.ok) {
          const n = engine.answersReceived(p.sid);
          io.to(`m:${p.sid}`).emit('moderator', { type: 'answers', count: n });
          io.to(`s:${p.sid}`).emit('state', { type: 'answers', count: n });
        }
        socket.emit('answer_result', result);
      });

      socket.on('visibility', (payload) => {
        // Premiere confirmation de masquage pendant une question en cours = disqualification.
        if (payload?.visible !== false) return;
        const rt = engine.getRuntime(p.sid);
        const s = engine.getSession(p.sid);
        if (!rt || !['question', 'pause'].includes(s.status)) return;
        if (rt.violated.has(p.id)) return;
        rt.violated.add(p.id);
        participants.addViolation(p.id, p.sid, 'visibility_hidden',
          JSON.stringify({ position: rt.index + 1 }));
        participants.disqualify(p.id, 'Changement de visibilite pendant la question');
        auth.audit('system', 'disqualification', { participant: p.id, session: p.sid });
        io.to(`m:${p.sid}`).emit('moderator', { type: 'violation', count: violationCount(p.sid) });
      });

      socket.on('disconnect', () => {
        db.run(`UPDATE participants SET status='deconnecte' WHERE id=? AND status='actif'`, p.id);
      });
      return;
    }

    if (type === 'moderator') {
      const adminId = verifyAdminToken(token, env.ADMIN_TOKEN_SECRET);
      if (!adminId) return socket.disconnect(true);
      const admin = db.get('SELECT id, username, role FROM admins WHERE id=?', adminId);
      if (!admin || !['moderator', 'technical'].includes(admin.role)) return socket.disconnect(true);
      let sid = session_id || (session_code && db.get('SELECT id FROM sessions WHERE code=?', session_code)?.id);
      if (!sid) {
        // rejoindre la session la plus recente en lobby ou en cours
        const latest = db.get(`SELECT id FROM sessions WHERE status IN ('lobby','question','pause') ORDER BY id DESC LIMIT 1`);
        sid = latest?.id;
      }
      if (!sid) { socket.emit('error', { message: 'Aucune session active' }); return; }
      socket.data.admin = admin;
      socket.data.sessionId = Number(sid);
      socket.join(`m:${sid}`);
      socket.emit('state', { type: 'moderator_ready', session_id: sid, ...currentModeratorState(sid) });

      socket.on('open', () => {
        try { engine.openRegistration(io, sid); }
        catch (e) { socket.emit('error', { message: e.message }); }
      });
      socket.on('start', () => {
        try { engine.startSession(io, sid); }
        catch (e) { socket.emit('error', { message: e.message }); }
      });
      socket.on('abort', () => engine.abortSession(io, sid));
      socket.on('ping_state', () => socket.emit('state', currentModeratorState(sid)));
      return;
    }

    if (type === 'screen') {
      const sid = session_id || (session_code && db.get('SELECT id FROM sessions WHERE code=?', session_code)?.id);
      if (!sid) return socket.disconnect(true);
      socket.join(`s:${sid}`);
      socket.join(`screen:${sid}`); // classement final public
      socket.emit('state', currentPublicState(sid));
      return;
    }

    socket.disconnect(true);
  });
}

function violationCount(sessionId) {
  return db.get(`SELECT COUNT(*) AS n FROM violations WHERE session_id=?`, sessionId).n;
}

function currentPublicState(sessionId) {
  const s = engine.getSession(sessionId);
  const rt = engine.getRuntime(sessionId);
  if (!s) return { type: 'none' };
  if (s.status === 'question' && rt) {
    const sq = engine.sessionQuestionAt(sessionId, rt.index);
    if (sq) {
      const payload = engine.publicQuestionPayload(sq, sessionId, rt);
      // si la question est deja en pause (temps ecoule), on renvoie l'etat reveal
      const elapsed = Date.now() - rt.startedAtMs;
      if (elapsed <= env.QUESTION_DURATION_S * 1000) {
        return { type: 'question', ...payload, participants: engine.participantCount(sessionId), answers: engine.answersReceived(sessionId) };
      }
    }
  }
  if (s.status === 'finished') return { type: 'finished_hint' };
  return {
    type: s.status === 'pause' ? 'pause' : s.status,
    code: s.code, title: s.title, accepting: !!s.accepting,
    participants: engine.participantCount(sessionId),
    total_questions: engine.sessionQuestionCount(sessionId),
  };
}

function currentModeratorState(sessionId) {
  const s = engine.getSession(sessionId);
  return {
    session: s ? { id: s.id, code: s.code, title: s.title, status: s.status, accepting: !!s.accepting } : null,
    participants: engine.participantCount(sessionId),
    participants_list: engine.participantList(sessionId),
    total_questions: engine.sessionQuestionCount(sessionId),
    answers_received: engine.answersReceived(sessionId),
    violations: violationCount(sessionId),
  };
}

module.exports = { setupSockets, currentPublicState, currentModeratorState };
