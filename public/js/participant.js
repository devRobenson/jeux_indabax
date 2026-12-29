/* Participant : salle d'attente + quiz. Session officielle unique, sans code. */
(function () {
  let token = localStorage.getItem('participant_token');
  let socket = null;
  let current = null;
  let answered = false;
  let rafId = null;
  let official = null;
  let sessionActive = false; // inscription confirmee : les regles anti-triche s'appliquent
  const TAB_ID = Math.random().toString(36).slice(2);

  const steps = ['stepJoin', 'stepLobby', 'stepQuiz', 'stepResult'];
  function show(step) {
    steps.forEach(s => el(s).classList.toggle('hidden', s !== step));
  }

  async function init() {
    // Session officielle
    try {
      const res = await fetch('/api/session/official');
      if (!res.ok) throw new Error('no_session');
      official = (await res.json()).session;
      el('sessionTitle').textContent = official.title || 'INDABAX QUIZ';
      el('sessionLabel').textContent = 'Session officielle';
    } catch {
      el('sessionTitle').textContent = 'Aucune session en cours';
      el('pseudo').disabled = true;
      el('pseudoForm').querySelector('button').disabled = true;
      showAlert('joinError', 'Le concours n est pas encore ouvert. Revenez plus tard.', 'info');
      return;
    }

    if (official.status === 'finished' || official.status === 'aborted') {
      show('stepResult');
      // Reconnecte : on tente de retrouver SON resultat (jamais le classement).
      if (token) {
        fetch('/api/me', { headers: { 'x-participant-token': token } })
          .then(r => r.ok ? r.json() : null)
          .then(me => { if (me?.result) renderOwnResult(me.result, me.participant, official?.total_questions); })
          .catch(() => {});
      }
      el('resultBody').insertAdjacentHTML('beforeend',
        '<p class="muted" id="resultHint">Le concours est termine. Votre score personnel est affiche ci-dessus s\'il est disponible.</p>');
      return;
    }

    const rules = await fetch('/api/rules').then(r => r.json()).catch(() => null);
    if (rules) {
      el('rulesBox').innerHTML = '<b>Regles du concours :</b><ul style="margin:8px 0 0 18px">' +
        rules.rules.map(r => `<li>${esc(r)}</li>`).join('') + '</ul>';
      el('rulesBox').classList.remove('hidden');
    }

    // Deja un jeton ? reconnexion directe.
    if (token) {
      try {
        const res = await fetch('/api/me', { headers: { 'x-participant-token': token } });
        if (res.ok) {
          const me = await res.json();
          enterLobby(me.participant.pseudo);
          connect();
          return;
        }
      } catch { /* fallback */ }
      localStorage.removeItem('participant_token');
      token = null;
    }
    el('pseudoForm').addEventListener('submit', onJoin);
    updateLobbyInfo(official);
  }

  function updateLobbyInfo(s) {
    const box = el('lobbyInfo');
    if (!box || !s) return;
    if (s.status === 'lobby') {
      box.textContent = s.accepting
        ? `Session officielle — ${s.participants} participant(s) — ${s.total_questions} questions. En attente du lancement.`
        : 'Inscriptions en cours d\'ouverture par le moderateur…';
    }
  }

  async function onJoin(e) {
    e.preventDefault();
    const pseudo = el('pseudo').value.trim();
    try {
      const res = await fetch('/api/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pseudo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur');
      token = data.token;
      localStorage.setItem('participant_token', token);
      localStorage.setItem('participant_pseudo', data.participant.pseudo);
      enterLobby(data.participant.pseudo);
      connect();
    } catch (err) {
      showAlert('joinError', err.message);
    }
  }

  function enterLobby(pseudo) {
    el('myPseudo').textContent = pseudo;
    el('myTokenHint').textContent = '••••' + (token || '').slice(-4);
    sessionActive = true;
    show('stepLobby');
  }

  // Garde anti multi-onglets : un second onglet avec la meme session est detecte.
  function tabGuard() {
    let other = null;
    try { other = JSON.parse(localStorage.getItem('indabax_tab') || 'null'); } catch { /* ignore */ }
    if (other && other.id !== TAB_ID && Date.now() - other.ts < 8000) return false;
    localStorage.setItem('indabax_tab', JSON.stringify({ id: TAB_ID, ts: Date.now() }));
    return true;
  }
  setInterval(() => {
    if (sessionActive) localStorage.setItem('indabax_tab', JSON.stringify({ id: TAB_ID, ts: Date.now() }));
  }, 2000);

  // Evenement signale au serveur hors Socket.IO (survit a la fermeture d'onglet).
  function reportEvent(type) {
    if (!token) return;
    fetch('/api/participant-event', {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json', 'x-participant-token': token },
      body: JSON.stringify({ type }),
    }).catch(() => {});
  }

  function connect() {
    if (!tabGuard()) {
      reportEvent('second_tab');
      showAlert('joinError', 'Le quiz est deja ouvert dans un autre onglet. Un seul onglet est autorise.', 'error');
      return;
    }
    if (socket) socket.disconnect();
    socket = connectSocket({ type: 'participant', token });
    socket.on('connect', () => {
      el('connBadge').textContent = 'connecte';
      el('connBadge').className = 'badge valide';
    });
    socket.on('disconnect', () => {
      el('connBadge').textContent = 'deconnecte — reconnexion…';
      el('connBadge').className = 'badge brouillon';
    });
    socket.on('state', onState);
    socket.on('question', onQuestion);
    socket.on('answer_result', onAnswerResult);
    socket.on('my_result', onMyResult);
  }

  function onState(st) {
    if (!st) return;
    if (st.type === 'question') { onQuestion(st); return; }
    if (st.type === 'lobby') {
      updateLobbyInfo(st);
      show('stepLobby');
      current = null;
    } else if (st.type === 'presence') {
      if (st.status === 'lobby') {
        el('lobbyInfo').textContent = st.accepting
          ? `Session officielle — ${st.participants} participant(s) — ${st.total_questions} questions. En attente du lancement.`
          : 'Inscriptions en cours d\'ouverture par le moderateur…';
      }
      return;
    } else if (st.type === 'pause') {
      el('lobbyInfo').textContent = 'Question terminee, preparation de la suivante…';
      show('stepLobby');
      current = null;
    } else if (st.type === 'question_reveal') {
      el('lobbyInfo').textContent = `Question ${st.position}/${st.total} terminee — ${st.correct_count} bonne(s) reponse(s).`;
      show('stepLobby');
      current = null;
    } else if (st.type === 'aborted') {
      el('lobbyInfo').textContent = 'Le concours a ete interrompu par le moderateur.';
      show('stepLobby');
    }
  }

  function onQuestion(q) {
    current = { ends_at: Date.now() + q.ends_in_ms, duration: q.duration_s * 1000 };
    answered = false;
    show('stepQuiz');
    el('qCounter').textContent = `Question ${q.position}/${q.total}`;
    el('qScore').textContent = 'Score : ' + (window.__score || 0);
    el('qText').style.whiteSpace = 'pre-line';
    el('qText').textContent = nl(q.text);
    el('qFeedback').classList.add('hidden');
    const box = el('options');
    box.innerHTML = '';
    q.options.forEach(o => {
      const b = document.createElement('button');
      b.className = 'option';
      b.innerHTML = `<span class="letter">${o.letter}</span><span>${esc(o.text)}</span>`;
      b.onclick = () => answer(o.letter, b);
      box.appendChild(b);
    });
    if (rafId) cancelAnimationFrame(rafId);
    tick();
  }

  function tick() {
    if (!current) return;
    const remain = current.ends_at - Date.now();
    const pct = Math.max(0, Math.min(100, (remain / current.duration) * 100));
    el('timerFill').style.width = pct + '%';
    el('timerNum').textContent = Math.max(0, Math.ceil(remain / 1000));
    if (remain > 0) rafId = requestAnimationFrame(tick);
    else { el('timerNum').textContent = '0'; el('timerFill').style.width = '0%'; }
  }

  function answer(letter, btn) {
    if (answered || !socket || !socket.connected) return;
    answered = true;
    document.querySelectorAll('.option').forEach(b => b.disabled = true);
    socket.emit('answer', { option: letter });
    btn.classList.add('wrong');
  }

  function onAnswerResult(r) {
    if (!r || r.error) {
      const fb = el('qFeedback');
      fb.textContent = r?.error === 'too_late' ? 'Trop tard !' :
        r?.error === 'already_answered' ? 'Reponse deja envoyee.' :
        r?.error === 'disqualified' ? 'Vous etes disqualifie(e).' : 'Erreur.';
      fb.className = 'alert error'; fb.classList.remove('hidden');
      return;
    }
    window.__score = (window.__score || 0) + (r.correct ? r.points : 0);
    el('qScore').textContent = 'Score : ' + window.__score;
    const fb = el('qFeedback');
    fb.textContent = r.correct
      ? `Bonne reponse ! +${r.points} points (${(r.elapsed_ms / 1000).toFixed(1)} s)`
      : `Mauvaise reponse — la repartition arrive dans un instant.`;
    fb.className = 'alert ' + (r.correct ? 'ok' : 'info');
    fb.classList.remove('hidden');
  }

  // Le participant ne recoit QUE son resultat : score, rang, bonnes reponses. Jamais le classement.
  function renderOwnResult(r, p, totalQuestions) {
    const disq = r.disqualified || p?.status === 'disqualifie';
    const correct = r.correct ?? r.correct_count ?? p?.correct_count ?? '—';
    const total = r.total_questions ?? totalQuestions ?? '—';
    el('resultBody').innerHTML = `
      <div class="big-count" style="font-size:56px">${r.score ?? p?.score ?? '—'} pts</div>
      <p class="muted" style="text-align:center">
        ${disq ? '<b style="color:var(--bad)">Disqualifie(e) — regles anti-triche enfreintes.</b><br>' : ''}
        ${r.rank ? `Rang ${r.rank} — ` : ''}${correct}/${total} bonnes reponses
      </p>
      <p class="muted small" style="text-align:center;margin-top:16px">Le classement complet est projete sur l'ecran de la salle.</p>`;
  }

  function onMyResult(r) {
    current = null;
    show('stepResult');
    renderOwnResult(r, null, official?.total_questions);
  }

  // Anti-triche : masquage, fermeture d'onglet, second onglet = disqualification.
  document.addEventListener('visibilitychange', () => {
    if (sessionActive && document.visibilityState === 'hidden') {
      socket?.emit('visibility', { visible: false });
      reportEvent('hidden');
    }
  });
  window.addEventListener('pagehide', () => reportEvent('closed'));
  window.addEventListener('beforeunload', () => reportEvent('closed'));

  init();
})();
