// Simulation de charge : N participants Socket.IO repondant a une session.
// Usage : node tests/load/simulate.js --url=http://localhost:3000 --participants=200 --questions=3
// Demande une session de test prealable (cree via l'admin ou DB_PRESEEDED=1 pour la creer).
const { io } = require('socket.io-client');

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const URL = args.url || 'http://localhost:3000';
const N = parseInt(args.participants || '50', 10);
const DELAY_MS = parseInt(args.delay || '300', 10);

async function main() {
  console.log(`[load] ${N} participants -> ${URL}`);
  const t0 = Date.now();
  const results = { connected: 0, answered: 0, errors: 0 };
  const sockets = [];

  // 1. inscription REST
  const code = args.code;
  if (!code) { console.error('Fournir --code=XXXXXX (session de test en lobby)'); process.exit(1); }

  const joins = await Promise.all(Array.from({ length: N }, (_, i) =>
    fetch(URL + '/api/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, pseudo: 'load_' + i + '_' + Date.now().toString(36) }),
    }).then(r => r.json()).catch(() => null)
  ));
  const valid = joins.filter(j => j && j.token);
  console.log(`[load] inscrits: ${valid.length}/${N} en ${Date.now() - t0} ms`);

  // 2. connexion socket + participation
  let done = false;
  const finish = { p: null };
  finish.p = new Promise(res => { finish.resolve = res; });
  let answeredCount = 0, finishedCount = 0;

  valid.forEach((j, i) => {
    const s = io(URL, { auth: { type: 'participant', token: j.token }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    s.on('connect', () => { results.connected++; });
    s.on('question', () => {
      setTimeout(() => {
        if (s.connected) {
          s.emit('answer', { option: 'ABCDEF'[Math.floor(Math.random() * 6)] });
        }
      }, Math.random() * DELAY_MS);
    });
    s.on('answer_result', (r) => { if (r && r.ok) answeredCount++; });
    s.on('my_result', () => { if (++finishedCount === valid.length) finish.resolve(); });
    s.on('connect_error', () => results.errors++);
  });

  console.log('[load] sockets ouverts, en attente de la session (lancez-la depuis /moderator)…');
  // attendre la fin du quiz (timeout 10 min)
  const timeout = setTimeout(() => { console.log('[load] timeout'); cleanup(2); }, 10 * 60 * 1000);
  await finish.p;
  clearTimeout(timeout);

  const mem = process.memoryUsage();
  console.log(`[load] RESULTATS: connectes=${results.connected} reponses_ok=${answeredCount} erreurs=${results.errors} duree=${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`[load] memoire client: RSS=${(mem.rss / 1048576).toFixed(0)} Mo`);
  cleanup(0);
}

function cleanup(code) {
  process.exit(code);
}

main().catch(e => { console.error(e); process.exit(1); });
