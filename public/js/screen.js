/* Ecran de projection : etat public, correction post-quiz, classement, finale animee.
   Regle : jamais de bonne reponse pendant le concours ; la correction n'arrive qu'apres la fin. */
(function () {
  const params = new URLSearchParams(location.search);
  const code = (params.get('code') || '').toUpperCase().trim();
  const views = ['viewLobby', 'viewQuestion', 'viewReveal', 'viewCorrection', 'viewResults', 'viewFinale'];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let socket = null;
  let rafId = null;
  let currentQ = null;
  let sessionCode = code;
  let corrTimer = null;
  let finaleTimer = null;
  let pendingWinner = null;

  function show(view) {
    views.forEach(v => {
      const elx = el(v);
      elx.classList.toggle('hidden', v !== view);
      if ((v === 'viewQuestion' || v === 'viewCorrection') && v === view) elx.style.display = 'flex';
      else elx.style.display = '';
    });
  }

  async function init() {
    // resoudre la session : code dans l'URL ou la plus recente
    let sid = null;
    if (code) {
      const d = await fetch('/api/session/' + encodeURIComponent(code)).then(r => r.ok ? r.json() : null).catch(() => null);
      if (d) { sid = d.session.id; sessionCode = d.session.code; paintLobby(d); }
    } else {
      const d = await fetch('/api/latest-session').then(r => r.ok ? r.json() : null).catch(() => null);
      if (d) { sid = d.session.id; sessionCode = d.session.code; }
    }
    if (!sid) {
      el('joinUrl').textContent = 'En attente d\'une session…';
      setTimeout(init, 5000);
      return;
    }
    el('qrImg').src = '/api/qr.svg?code=' + encodeURIComponent(sessionCode);
    el('joinUrl').textContent = location.origin + '/join?code=' + sessionCode;
    el('sessionCode').textContent = sessionCode;

    // Session deja terminee (ecran ouvert apres la fin) : rejouer la sequence complete.
    let sessionStatus = null;
    try {
      const st = await fetch('/api/session/' + encodeURIComponent(sessionCode)).then(r => r.ok ? r.json() : null);
      sessionStatus = st?.session?.status;
    } catch { /* ignore */ }

    socket = connectSocket({ type: 'screen', session_id: sid });
    socket.on('state', onState);
    socket.on('question', onQuestion);
    socket.on('finished', onFinished);
    socket.on('connect', async () => {
      if (sessionStatus !== 'finished') return;
      try {
        const d = await fetch('/api/results/' + encodeURIComponent(sessionCode));
        if (d.ok) startPostQuiz(await d.json());
      } catch { /* ignore */ }
    });
  }

  function paintLobby(d) {
    el('sessionCode').textContent = d.session.code;
    el('joinUrl').textContent = d.join_url || (location.origin + '/join?code=' + d.session.code);
    el('qrImg').src = '/api/qr.svg?code=' + encodeURIComponent(d.session.code);
    el('stParticipants').textContent = d.session.participants;
    show('viewLobby');
  }

  function onState(st) {
    if (!st) return;
    if (st.type === 'answers') {
      el('stAnswers').textContent = st.count;
      return;
    }
    if (st.type === 'presence') {
      el('stParticipants').textContent = st.participants;
      return;
    }
    if (st.type === 'lobby' || st.type === 'pause') {
      if (st.type === 'lobby') {
        el('sessionCode').textContent = st.code;
        el('joinUrl').textContent = location.origin + '/join?code=' + st.code;
        el('qrImg').src = '/api/qr.svg?code=' + encodeURIComponent(st.code);
      }
      el('stParticipants').textContent = st.participants ?? el('stParticipants').textContent;
      if (st.type === 'lobby') show('viewLobby');
      // 'pause' est gere par question_reveal
    } else if (st.type === 'question_reveal') {
      show('viewReveal');
      el('revealTitle').textContent = `Question ${st.position}/${st.total} terminée`;
      const total = st.distribution.reduce((a, d) => a + d.n, 0) || 1;
      const colors = ['#4f8cff', '#22d3ee', '#34d399', '#fbbf24', '#f472b6', '#a78bfa'];
      el('distBar').innerHTML = st.distribution.map((d, i) =>
        `<div style="width:${(d.n / total) * 100}%;background:${colors[i]}"></div>`).join('');
      el('distLegend').innerHTML = st.distribution.map((d, i) =>
        `<span><b style="color:${colors[i]}">${d.letter}</b> : ${d.n} (${Math.round(d.n / total * 100)} %)</span>`).join('');
      el('revealStats').textContent = `${st.correct_count} bonne(s) réponse(s) — ${st.total_participants} participants`;
    } else if (st.type === 'aborted') {
      el('viewLobby').querySelector('h2').textContent = 'Session interrompue';
      show('viewLobby');
    }
  }

  function onQuestion(q) {
    currentQ = { ends_at: Date.now() + q.ends_in_ms, duration: q.duration_s * 1000 };
    el('qCounter').textContent = `Question ${q.position}/${q.total}`;
    el('qText').style.whiteSpace = 'pre-line';
    el('qText').textContent = nl(q.text);
    el('options').innerHTML = q.options.map(o =>
      `<div class="proj-option"><span class="letter">${o.letter}</span><span>${esc(o.text)}</span></div>`).join('');
    show('viewQuestion');
    el('viewReveal').classList.add('hidden');
    tick();
  }

  function tick() {
    if (!currentQ) return;
    const remain = currentQ.ends_at - Date.now();
    el('timerNum').textContent = Math.max(0, Math.ceil(remain / 1000));
    el('timerFill').style.width = Math.max(0, (remain / currentQ.duration) * 100) + '%';
    el('timerNum').style.color = remain < 3000 ? 'var(--bad)' : 'var(--text)';
    if (remain > 0) rafId = requestAnimationFrame(tick);
  }

  // ---------- Sequence post-quiz : correction -> resultats (60 s) -> finale ----------

  function onFinished(data) {
    currentQ = null;
    if (rafId) cancelAnimationFrame(rafId);
    startPostQuiz(data);
  }

  async function startPostQuiz(data) {
    let review = null;
    try {
      const d = await fetch('/api/review/' + encodeURIComponent(sessionCode));
      if (d.ok) review = (await d.json()).review;
    } catch { /* pas de correction */ }
    if (review && review.length) {
      runCorrection(review, () => showResults(data));
    } else {
      showResults(data);
    }
  }

  function runCorrection(review, done) {
    let i = 0;
    const step = () => {
      const q = review[i];
      el('corrCounter').textContent = `${i + 1}/${review.length}`;
      el('corrText').style.whiteSpace = 'pre-line';
      el('corrText').textContent = nl(q.text);
      el('corrOptions').innerHTML = q.options.map(o =>
        `<div class="corr-option${o.correct ? ' correct' : ''}">
           <span class="letter">${o.letter}</span><span>${esc(o.text)}</span>
           ${o.correct ? '<span class="badge valide" style="margin-left:auto">BONNE REPONSE</span>' : ''}
         </div>`).join('');
      el('corrExplain').innerHTML = q.explanation
        ? `<b>Explication :</b> ${esc(nl(q.explanation))}${q.source_url ? ` — <a href="${esc(q.source_url)}" target="_blank" rel="noopener" style="color:var(--accent2)">source</a>` : ''}`
        : (q.source_url ? `<a href="${esc(q.source_url)}" target="_blank" rel="noopener" style="color:var(--accent2)">Source</a>` : '');
      show('viewCorrection');
      i++;
      if (i < review.length) corrTimer = setTimeout(step, 7000);
      else corrTimer = setTimeout(done, 7000);
    };
    step();
  }

  function showResults(data) {
    show('viewResults');
    const top3 = data.results.slice(0, 3);
    const medals = ['🥇', '🥈', '🥉'];
    el('podium').innerHTML = top3.map((r, i) => `
      <div class="card"><div class="rank">${medals[i]}</div>
      <div style="font-size:24px;font-weight:700;margin:8px 0">${esc(r.pseudo)}</div>
      <div class="score">${r.score} pts</div>
      <div class="muted small">${r.correct} bonnes réponses</div></div>`).join('');
    const top10 = data.results.slice(0, 10);
    el('resultsTable').innerHTML =
      '<tr><th>Rang</th><th>Pseudo</th><th>Score</th><th>Bonnes</th><th>Temps</th></tr>' +
      top10.map(r => `<tr><td>${r.rank}</td><td>${esc(r.pseudo)}${r.disqualified ? ' ⚠ disqualifié' : ''}</td><td><b>${r.score}</b></td><td>${r.correct}</td><td>${fmtTime(r.time_ms)}</td></tr>`).join('');
    el('stParticipants').textContent = data.results.length;
    el('stAnswers').textContent = data.results.reduce((a, r) => a + (r.answers || 0), 0);

    confettiBoom();
    announceWinner(top3[0] || data.results[0]);
    finaleTimer = setTimeout(showFinale, 60000);
  }

  function showFinale() {
    show('viewFinale');
    confettiGentle();
  }

  // ---------- Annonce vocale du gagnant ----------

  function announceWinner(w) {
    if (!w) return;
    pendingWinner = w;
    speakWinner();
    // certains navigateurs exigent un geste utilisateur avant le premier speech
    const unlock = () => { speechSynthesis?.resume?.(); speakWinner(); document.removeEventListener('pointerdown', unlock); };
    document.addEventListener('pointerdown', unlock, { once: true });
  }
  function speakWinner() {
    if (!pendingWinner || !window.speechSynthesis) return;
    try {
      const u = new SpeechSynthesisUtterance(
        `Félicitations ${pendingWinner.pseudo} ! Champion du quiz IndabaX, ` +
        `${pendingWinner.score} points.`);
      u.lang = 'fr-FR'; u.rate = 0.95;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      pendingWinner = null;
    } catch { /* audio indisponible */ }
  }

  // ---------- Confettis ----------

  const confetti = { parts: [], ctx: null, raf: null };
  function confettiInit() {
    const c = el('fxConfetti');
    confetti.ctx = c.getContext('2d');
    const rs = () => { c.width = innerWidth; c.height = innerHeight; };
    rs(); addEventListener('resize', rs);
  }
  function confettiBurst(n, power) {
    const { ctx } = confetti; if (!ctx) return;
    const colors = ['#4f8cff', '#22d3ee', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#ffffff'];
    for (let i = 0; i < n; i++) {
      confetti.parts.push({
        x: innerWidth / 2 + (Math.random() - .5) * innerWidth * .5,
        y: innerHeight * .35,
        vx: (Math.random() - .5) * power,
        vy: -Math.random() * power * 1.4 - power * .4,
        s: 6 + Math.random() * 8,
        c: colors[i % colors.length],
        rot: Math.random() * Math.PI, vr: (Math.random() - .5) * .3,
        life: 1,
      });
    }
    if (!confetti.raf) confettiLoop();
  }
  function confettiBoom() { confettiBurst(220, 16); setTimeout(() => confettiBurst(120, 10), 500); }
  function confettiGentle() { confettiBurst(80, 7); }
  function confettiLoop() {
    const { ctx } = confetti;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    confetti.parts = confetti.parts.filter(p => p.life > 0 && p.y < innerHeight + 40);
    for (const p of confetti.parts) {
      p.vy += .35; p.x += p.vx; p.y += p.vy; p.vx *= .99; p.rot += p.vr; p.life -= .006;
      ctx.save(); ctx.globalAlpha = Math.max(0, p.life);
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    confetti.raf = confetti.parts.length ? requestAnimationFrame(confettiLoop) : (confetti.raf = null, ctx.clearRect(0, 0, innerWidth, innerHeight), 0);
  }

  // ---------- Fond anime : flux de particules ----------

  function startFxBg() {
    if (reduced) return;
    const c = el('fxBg'), ctx = c.getContext('2d');
    const rs = () => { c.width = innerWidth; c.height = innerHeight; };
    rs(); addEventListener('resize', rs);
    const N = Math.min(90, Math.floor(innerWidth / 18));
    const pts = Array.from({ length: N }, () => ({
      x: Math.random() * innerWidth, y: Math.random() * innerHeight,
      vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35,
      r: 1 + Math.random() * 2,
    }));
    const cols = ['79,140,255', '34,211,238', '167,139,250'];
    (function loop() {
      ctx.clearRect(0, 0, c.width, c.height);
      for (const p of pts) {
        p.x += p.vx; p.y += p.vy;
        if (p.x < 0 || p.x > c.width) p.vx *= -1;
        if (p.y < 0 || p.y > c.height) p.vy *= -1;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7);
        ctx.fillStyle = `rgba(${cols[(Math.random() * 3) | 0]},.5)`; ctx.fill();
      }
      // liens entre particules proches
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i], b = pts[j], dx = a.x - b.x, dy = a.y - b.y, d = dx * dx + dy * dy;
        if (d < 130 * 130) {
          ctx.strokeStyle = `rgba(79,140,255,${(1 - d / (130 * 130)) * .14})`;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
      requestAnimationFrame(loop);
    })();
  }

  confettiInit();
  startFxBg();
  init();
})();
