/* Moderateur : login admin puis console Socket.IO.
   REGLE : aucune bonne reponse, score individuel ou repartition nominative n'est affichee. */
(function () {
  let socket = null;
  let currentQ = null;
  let rafId = null;
  let sessionId = null;
  let lastResults = null;

  el('showLogin').onclick = (e) => {
    e.preventDefault();
    el('stepSetup').classList.add('hidden');
    el('stepLogin').classList.remove('hidden');
  };

  // Creation du compte moderateur (premier acces uniquement).
  el('setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert('setupError'); hideAlert('setupOk');
    try {
      await Api.post('/api/admin/moderator-setup', {
        username: el('setupUsername').value.trim(),
        password: el('setupPassword').value,
      });
      el('setupOk').textContent = 'Compte cree ! Connectez-vous maintenant.';
      el('setupOk').className = 'alert ok'; el('setupOk').classList.remove('hidden');
      el('stepSetup').classList.add('hidden');
      el('stepLogin').classList.remove('hidden');
    } catch (err) { showAlert('setupError', err.message); }
  });

  el('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await Api.post('/api/admin/auth/login', {
        username: el('username').value.trim(),
        password: el('password').value,
      });
      localStorage.setItem('admin_token', data.token);
      localStorage.setItem('admin_user', data.admin.username);
      enterConsole(data.admin);
    } catch (err) { showAlert('loginError', err.message); }
  });

  el('logoutBtn').onclick = () => {
    localStorage.removeItem('admin_token');
    location.reload();
  };
  el('openBtn').onclick = () => socket?.emit('open');
  el('startBtn').onclick = () => socket?.emit('start');
  el('prepBtn').onclick = async () => {
    try {
      const data = await Api.post('/api/admin/sessions', {
        title: 'Quiz officiel IndabaX',
        count: Math.max(1, Math.min(500, +el('prepCount').value || 20)),
        shuffleQuestions: true, shuffleOptions: true,
      });
      showAlert('prepAlert', `Quiz officiel créé (${data.session.code}) — reconnexion…`, 'ok');
      setTimeout(() => location.reload(), 1200);
    } catch (err) { showAlert('prepAlert', err.message); }
  };
  el('abortBtn').onclick = () => {
    if (confirm('Interrompre definitivement cette session ?')) socket?.emit('abort');
  };
  el('announceBtn').onclick = announceWinner;
  el('exportBtn').onclick = exportCsv;

  async function enterConsole(admin) {
    el('stepLogin').classList.add('hidden');
    el('stepSetup').classList.add('hidden');
    el('stepConsole').classList.remove('hidden');
    el('userLabel').textContent = admin.username + ' (' + admin.role + ')';

    // choix de la session : la plus recente active, ou code saisi
    let sid = null;
    const sessions = await Api.get('/api/admin/sessions').catch(() => ({ sessions: [] }));
    const active = sessions.sessions.find(s => ['lobby', 'question', 'pause'].includes(s.status));
    if (!active) {
      showAlert('consoleAlert', 'Aucune session en cours. Creez-en une dans l administration technique.', 'info');
      return;
    }
    sid = active.id;

    socket = connectSocket({ type: 'moderator', token: Api.token(), session_id: sid });
    socket.on('connect', () => {});
    socket.on('state', onState);
    socket.on('question', onQuestion);
    socket.on('moderator', onModeratorEvent);
    socket.on('finished', onFinished);
    socket.on('error', (e) => showAlert('consoleAlert', e.message || 'Erreur'));
  }

  // Top 10 style tableau PMU + actions post-quiz.
  function onFinished(data) {
    lastResults = data.results || [];
    el('statusBadge').textContent = 'terminee';
    el('resultCard').classList.remove('hidden');
    const top10 = lastResults.slice(0, 10);
    el('finalTable').innerHTML =
      '<tr><th>Rang</th><th>Pseudo</th><th>Score</th><th>Bonnes</th><th>Temps</th></tr>' +
      top10.map(r => `<tr><td>${r.rank}</td><td>${esc(r.pseudo)}${r.disqualified ? ' ⚠' : ''}</td><td><b>${r.score}</b></td><td>${r.correct}</td><td>${fmtTime(r.time_ms)}</td></tr>`).join('');
    el('resultCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function announceWinner() {
    const w = lastResults?.[0];
    if (!w) return showAlert('resultAlert', 'Aucun resultat disponible.');
    try {
      const u = new SpeechSynthesisUtterance(
        `Félicitations ${w.pseudo} ! Champion du quiz IndabaX, ${w.score} points. ` +
        `Fait bien l'école et l'école te fera du bien. Knowledge is power.`);
      u.lang = 'fr-FR'; u.rate = 0.95;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch { showAlert('resultAlert', 'Synthese vocale indisponible sur cet appareil.'); }
  }

  async function exportCsv() {
    if (!sessionId) return showAlert('resultAlert', 'Session inconnue.');
    try {
      const res = await fetch(`/api/admin/sessions/${sessionId}/export`, {
        headers: { Authorization: 'Bearer ' + Api.token() },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Export impossible');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `indabax_quiz_session_${sessionId}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      showAlert('resultAlert', 'Export CSV telecharge.', 'ok');
    } catch (e) { showAlert('resultAlert', e.message); }
  }

  function renderRoster(st) {
    const list = st.participants_list || [];
    el('rosterCount').textContent = list.length ? `(${list.length})` : '';
    el('roster').innerHTML = list.length
      ? list.map(p => `<span class="chip">${esc(p.pseudo)}${p.status === 'disqualifie' ? ' <em>— exclu</em>' : ''}</span>`).join(' ')
      : 'En attente de connexions…';
  }

  function onState(st) {
    if (!st) return;
    if (st.type === 'moderator_ready') {
      sessionId = st.session?.id || st.session_id || sessionId;
      el('sessionBadge').textContent = 'Session ' + (st.session?.code || '—');
      el('statusBadge').textContent = (st.session?.status || '—') + (st.session?.accepting ? ' — inscriptions ouvertes' : '');
      el('stParticipants').textContent = st.participants;
      el('stAnswers').textContent = st.answers_received;
      el('stViolations').textContent = st.violations;
      renderRoster(st);
    } else if (st.type === 'question_reveal') {
      el('qInfo').innerHTML = `<b>Question ${st.position}/${st.total}</b> terminee — ${st.correct_count} bonne(s) reponse(s) — ${st.total_participants} participant(s)`;
      currentQ = null;
      stopTimer();
      el('timerFill').style.width = '0%';
      el('stAnswers').textContent = st.participants; // approx
    } else if (st.type === 'presence') {
      el('stParticipants').textContent = st.participants;
      renderRoster(st);
      if (st.status) {
        el('statusBadge').textContent = st.status + (st.accepting ? ' — inscriptions ouvertes' : '');
      }
    } else if (st.type === 'lobby') {
      el('statusBadge').textContent = 'lobby';
      el('stParticipants').textContent = st.participants;
      renderRoster(st);
      el('qInfo').textContent = `En attente — ${st.total_questions} questions pretes.`;
      el('startBtn').disabled = false;
    } else if (st.type === 'aborted') {
      el('statusBadge').textContent = 'interrompue';
      showAlert('consoleAlert', 'Session interrompue.', 'info');
    }
  }

  function onQuestion(q) {
    currentQ = { ends_at: Date.now() + q.ends_in_ms, duration: q.duration_s * 1000 };
    el('statusBadge').textContent = 'en cours';
    el('stAnswers').textContent = '0';
    el('qInfo').innerHTML = `<b>Question ${q.position}/${q.total}</b><br>${esc(nl(q.text)).replace(/\n/g, '<br>')}`;
    el('startBtn').disabled = true;
    tick();
  }

  function tick() {
    if (!currentQ) return;
    const remain = currentQ.ends_at - Date.now();
    el('timerFill').style.width = Math.max(0, (remain / currentQ.duration) * 100) + '%';
    el('stTime').textContent = Math.max(0, Math.ceil(remain / 1000)) + ' s';
    if (remain > 0) rafId = requestAnimationFrame(tick);
  }
  function stopTimer() { if (rafId) cancelAnimationFrame(rafId); currentQ = null; el('stTime').textContent = '—'; }

  function onModeratorEvent(ev) {
    if (ev?.type === 'violation') el('stViolations').textContent = ev.count;
    if (ev?.type === 'answers') el('stAnswers').textContent = ev.count;
  }

  // Premier acces : proposer la creation d'un compte moderateur s'il reste un emplacement.
  function checkSetup() {
    Api.get('/api/admin/moderator-setup')
      .then(st => {
        if (st.needs_setup) {
          el('stepLogin').classList.add('hidden');
          el('stepSetup').classList.remove('hidden');
        }
      })
      .catch(() => { /* on reste sur le login */ });
  }

  // Session deja ouverte ? (jeton verifie : un moderateur connecte va a la console,
  // meme s'il reste un emplacement de creation libre)
  if (Api.token()) {
    Api.get('/api/admin/auth/me')
      .then(me => enterConsole(me.admin))
      .catch(() => {
        localStorage.removeItem('admin_token');
        localStorage.removeItem('admin_user');
        checkSetup();
      });
  } else {
    checkSetup();
  }
})();
