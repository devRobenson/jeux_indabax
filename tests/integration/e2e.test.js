// Test de bout en bout : demarrage serveur, seed, auth, session, Socket.IO, scoring.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(__dirname, '..', 'tmp', 'e2e.db');
process.env.PORT = '0';
process.env.PUBLIC_BASE_URL = 'http://localhost';
fs.mkdirSync(path.dirname(process.env.DB_PATH), { recursive: true });
for (const f of [process.env.DB_PATH, process.env.DB_PATH + '-wal', process.env.DB_PATH + '-shm']) {
  fs.rmSync(f, { force: true });
}

const { io: IOClient } = require('socket.io-client');
const { start, server } = require('../../src/server');
const db = require('../../src/database/db');

const BASE = () => `http://localhost:${server.address().port}`;

async function api(method, url, body, token) {
  const res = await fetch(BASE() + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function waitEvent(socket, event, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout ' + event)), timeoutMs);
    socket.once(event, (d) => { clearTimeout(t); resolve(d); });
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test('INDABAX QUIZ - flux complet', { timeout: 180000 }, async (t) => {
  start();
  await new Promise(r => server.listening ? r() : server.on('listening', r));

  await t.test('seed et auth admin', async () => {
    const q = await api('GET', '/api/admin/questions?limit=1', undefined, undefined);
    assert.strictEqual(q.status, 401); // non authentifie

    const login = await api('POST', '/api/admin/auth/login',
      { username: 'tech', password: 'tech-admin-change-me' });
    assert.strictEqual(login.status, 200);
    assert.ok(login.data.token);
    globalThis.__techToken = login.data.token;

    const list = await api('GET', '/api/admin/questions', undefined, globalThis.__techToken);
    assert.ok(list.data.total >= 70, `banque >= 70 (obtenu ${list.data.total})`);

    const bad = await api('POST', '/api/admin/auth/login',
      { username: 'tech', password: 'mauvais' });
    assert.strictEqual(bad.status, 401);
  });

  let sessionId, code, aliceToken, bobToken;

  await t.test('creation session officielle', async () => {
    const created = await api('POST', '/api/admin/sessions',
      { title: 'Test E2E', count: 2, shuffleQuestions: false, shuffleOptions: false },
      globalThis.__techToken);
    assert.strictEqual(created.status, 201);
    sessionId = created.data.session.id;
    code = created.data.session.code;
    assert.match(code, /^[A-Z2-9]{6}$/);

    const pub = await api('GET', `/api/session/${code}`);
    assert.strictEqual(pub.status, 200);
    assert.strictEqual(pub.data.session.status, 'lobby');

    // Inscriptions fermees tant que le moderateur n'a pas ouvert
    const early = await api('POST', '/api/join', { code, pseudo: 'Alice' });
    assert.strictEqual(early.status, 400);
    assert.ok(early.data.error.includes('inscriptions'));

    // endpoint session officielle (sans code)
    const off = await api('GET', '/api/session/official');
    assert.strictEqual(off.status, 200);
    assert.strictEqual(off.data.session.id, sessionId);
  });

  await t.test('quiz temps reel : question, reponse unique, confidentialite, results', async () => {
    // Creation du compte moderateur (setup unique) puis connexion
    await api('POST', '/api/admin/moderator-setup',
      { username: 'modo', password: 'modo-change-me' });
    const modoLogin = await api('POST', '/api/admin/auth/login',
      { username: 'modo', password: 'modo-change-me' });
    const modo = IOClient(BASE(), {
      auth: { type: 'moderator', token: modoLogin.data.token, session_id: sessionId },
      transports: ['websocket'],
    });
    // Attacher AVANT la connexion : moderator_ready est emis immediatement.
    const modoReady = waitEvent(modo, 'state');
    await new Promise(r => modo.on('connect', r));

    // Le moderateur ouvre les inscriptions, puis les participants rejoignent (sans code)
    modo.emit('open');
    await sleep(300);
    const a = await api('POST', '/api/join', { pseudo: 'Alice' });
    assert.strictEqual(a.status, 200);
    aliceToken = a.data.token;
    const b = await api('POST', '/api/join', { pseudo: 'Bob' });
    assert.strictEqual(b.status, 200);
    bobToken = b.data.token;
    const dup = await api('POST', '/api/join', { pseudo: 'Alice' });
    assert.strictEqual(dup.status, 400);
    const badPseudo = await api('POST', '/api/join', { pseudo: '!' });
    assert.strictEqual(badPseudo.status, 400);

    // connexion sockets participants
    const alice = IOClient(BASE(), { auth: { type: 'participant', token: aliceToken }, transports: ['websocket'] });
    const bob = IOClient(BASE(), { auth: { type: 'participant', token: bobToken }, transports: ['websocket'] });
    await Promise.all([
      new Promise(r => alice.on('connect', r)),
      new Promise(r => bob.on('connect', r)),
    ]);

    const aliceQ1 = waitEvent(alice, 'question', 10000);
    const bobQ1 = waitEvent(bob, 'question', 10000);

    modo.emit('start');
    await modoReady;
    const q1a = await aliceQ1;
    const q1b = await bobQ1;

    // confidentialite : aucune indication de bonne reponse dans le payload
    for (const q of [q1a, q1b]) {
      assert.strictEqual(q.correct, undefined);
      assert.strictEqual(q.is_correct, undefined);
      assert.ok(Array.isArray(q.options));
      assert.strictEqual(q.options.length, 6);
      q.options.forEach(o => {
        assert.deepStrictEqual(Object.keys(o).sort(), ['letter', 'text']);
      });
      assert.strictEqual(q.duration_s, 10);
    }

    // Alice repond ; Bob tente une double reponse et une violation de visibilite
    const aliceResP = waitEvent(alice, 'answer_result');
    alice.emit('answer', { option: 'A' });
    const aliceRes = await aliceResP;
    assert.strictEqual(aliceRes.ok, true);
    assert.ok(aliceRes.points >= 0 && aliceRes.points <= 1000);

    const aliceRes2P = waitEvent(alice, 'answer_result');
    alice.emit('answer', { option: 'B' });
    const aliceRes2 = await aliceRes2P;
    assert.strictEqual(aliceRes2.error, 'already_answered');

    // Bob : changement de visibilite pendant la question -> disqualification
    bob.emit('visibility', { visible: false });
    const bobResP = waitEvent(bob, 'answer_result');
    bob.emit('answer', { option: 'C' });
    const bobRes = await bobResP;
    assert.strictEqual(bobRes.error, 'disqualified');

    const viol = db.get(`SELECT COUNT(*) n FROM violations WHERE session_id=?`, sessionId);
    assert.strictEqual(viol.n, 1);

    // Attendre la fin des 2 questions (~26 s)
    // Participants : my_result individuel. Moderateur : finished avec le classement complet.
    const resAlice = waitEvent(alice, 'my_result', 60000);
    const resBob = waitEvent(bob, 'my_result', 60000);
    const finishedModo = waitEvent(modo, 'finished', 60000);

    const [ra, rb, fm] = await Promise.all([resAlice, resBob, finishedModo]);
    assert.ok(fm.results.length >= 2);
    const bobRow = fm.results.find(r => r.pseudo === 'Bob');
    assert.ok(bobRow.disqualified);
    assert.strictEqual(rb.disqualified, true); // Bob ne voit que SON resultat, disqualifie
    assert.ok(ra.rank >= 1 && ra.score <= 2000 && ra.total_questions >= 1); // 2 questions max

    // Persistance : results en base
    const persisted = db.get(`SELECT COUNT(*) n FROM results WHERE session_id=?`, sessionId).n;
    assert.strictEqual(persisted, fm.results.length);
    const sess = db.get(`SELECT status FROM sessions WHERE id=?`, sessionId);
    assert.strictEqual(sess.status, 'finished');

    alice.disconnect(); bob.disconnect(); modo.disconnect();
  });

  await t.test('export CSV et regles publiques', async () => {
    const exp = await fetch(`${BASE()}/api/admin/sessions/${sessionId}/export`, {
      headers: { Authorization: 'Bearer ' + globalThis.__techToken },
    });
    assert.strictEqual(exp.status, 200);
    const text = await exp.text();
    assert.ok(text.includes('rang;pseudo;score'));
    assert.ok(text.includes('Alice'));

    const rules = await api('GET', '/api/rules');
    assert.ok(rules.data.rules.length >= 3);

    // page d'accueil accessible
    const home = await fetch(BASE() + '/');
    assert.strictEqual(home.status, 200);
  });

  server.close();
  db.close();
});
