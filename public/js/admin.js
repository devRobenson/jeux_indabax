/* Administration technique : banque de questions, import CSV, sessions, stats. */
(function () {
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  let editingId = null;
  let csvRows = null;

  // ---------- Auth ----------
  el('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await Api.post('/api/admin/auth/login', {
        username: el('username').value.trim(), password: el('password').value });
      localStorage.setItem('admin_token', data.token);
      localStorage.setItem('admin_user', data.admin.username);
      if (data.admin.role !== 'technical') {
        showAlert('loginError', 'Ce compte n a pas le role technique.');
        localStorage.removeItem('admin_token');
        return;
      }
      enterApp(data.admin);
    } catch (err) { showAlert('loginError', err.message); }
  });
  el('logoutBtn').onclick = () => { localStorage.removeItem('admin_token'); location.reload(); };

  // ---------- Onglets ----------
  el('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b === btn));
    ['questions', 'import', 'sessions', 'stats', 'settings'].forEach(t =>
      el('tab-' + t).classList.toggle('hidden', t !== btn.dataset.tab));
    if (btn.dataset.tab === 'sessions') loadSessions();
    if (btn.dataset.tab === 'stats') loadStats();
    if (btn.dataset.tab === 'settings') el('netInfo').textContent = location.origin;
  });

  async function enterApp(admin) {
    el('stepLogin').classList.add('hidden');
    el('stepApp').classList.remove('hidden');
    el('userLabel').textContent = admin.username;
    el('settingsUser').textContent = admin.username + ' — rôle technique';
    await loadCategories();
    loadQuestions();
  }

  // ---------- Questions ----------
  async function loadCategories() {
    const { categories } = await Api.get('/api/admin/categories');
    for (const sel of ['fCat', 'sCat']) {
      const cur = el(sel).value;
      el(sel).innerHTML = '<option value="">Toutes</option>' +
        categories.map(c => `<option ${c.name === cur ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    }
    el('catList').innerHTML = categories.map(c => `<option value="${esc(c.name)}">`).join('');
  }

  async function loadQuestions() {
    const params = new URLSearchParams();
    if (el('fQ').value) params.set('q', el('fQ').value);
    if (el('fCat').value) params.set('category', el('fCat').value);
    if (el('fDiff').value) params.set('difficulty', el('fDiff').value);
    if (el('fStatus').value) params.set('status', el('fStatus').value);
    const data = await Api.get('/api/admin/questions?' + params);
    const tb = el('qTable').querySelector('tbody');
    tb.innerHTML = data.questions.map(q => `<tr>
      <td>${q.id}</td>
      <td>${esc(q.text).slice(0, 110)}${q.text.length > 110 ? '…' : ''}</td>
      <td>${esc(q.category)}</td>
      <td><span class="badge ${q.difficulty}">${q.difficulty}</span></td>
      <td class="mono">${q.correct}</td>
      <td><span class="badge ${q.status}">${q.status}</span>${q.used_count ? ' <span class="small muted">×' + q.used_count + '</span>' : ''}</td>
      <td class="row">
        <button class="btn secondary sm" onclick="Admin.edit(${q.id})">Modifier</button>
        <button class="btn danger sm" onclick="Admin.del(${q.id})">Suppr.</button>
      </td></tr>`).join('');
    el('qCount').textContent = `${data.total} question(s)`;
  }
  ['fQ', 'fCat', 'fDiff', 'fStatus'].forEach(id =>
    el(id).addEventListener('input', () => loadQuestions().catch(() => {})));

  // ---------- Formulaire ----------
  function buildOptionInputs(values = ['', '', '', '', '', ''], correct = 'A') {
    el('qOptions').innerHTML = LETTERS.map((l, i) => `
      <div class="opt-row"><span class="letter">${l}</span>
      <input type="text" data-opt="${l}" maxlength="500" value="${esc(values[i] || '')}" placeholder="Proposition ${l}"></div>`).join('');
    el('qCorrect').value = correct;
  }

  function readForm() {
    const options = LETTERS.map(l => ({ letter: l, text: el('qOptions').querySelector(`[data-opt="${l}"]`).value.trim() }));
    return {
      text: el('qText').value.trim(),
      explanation: el('qExpl').value.trim(),
      category: el('qCat').value.trim(),
      difficulty: el('qDiff').value,
      duration_s: 10,
      source_url: el('qSource').value.trim() || null,
      status: el('qStatus').value,
      options,
      bonne_reponse: el('qCorrect').value,
    };
  }

  el('btnNew').onclick = () => {
    editingId = null;
    el('qFormTitle').textContent = 'Nouvelle question';
    el('qForm').reset();
    buildOptionInputs();
    el('qFormCard').classList.remove('hidden');
    el('qFormCard').scrollIntoView({ behavior: 'smooth' });
  };
  el('qCancel').onclick = () => el('qFormCard').classList.add('hidden');

  el('qForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = readForm();
    try {
      if (editingId) await Api.put('/api/admin/questions/' + editingId, body);
      else await Api.post('/api/admin/questions', body);
      el('qFormCard').classList.add('hidden');
      loadQuestions();
    } catch (err) {
      const errs = err.data?.errors;
      showAlert('qFormAlert', Array.isArray(errs) ? errs.join(' — ') : err.message);
    }
  });

  window.Admin = {
    async edit(id) {
      const { question } = await Api.get('/api/admin/questions/' + id);
      editingId = id;
      el('qFormTitle').textContent = 'Modifier la question #' + id + (question.locked ? ' (verrouillée : consultation seule)' : '');
      el('qText').value = question.text;
      el('qExpl').value = question.explanation;
      el('qCat').value = question.category;
      el('qDiff').value = question.difficulty;
      el('qSource').value = question.source_url || '';
      el('qStatus').value = question.status;
      buildOptionInputs(LETTERS.map(l => question.options.find(o => o.letter === l)?.text || ''), question.correct);
      el('qSave').disabled = !!question.locked;
      el('qFormCard').classList.remove('hidden');
      el('qFormCard').scrollIntoView({ behavior: 'smooth' });
    },
    async del(id) {
      if (!confirm('Supprimer la question #' + id + ' ?')) return;
      try { await Api.del('/api/admin/questions/' + id); loadQuestions(); }
      catch (err) { alert(err.message); }
    },
  };

  // ---------- Import CSV ----------
  el('csvPreview').onclick = async () => {
    const file = el('csvFile').files[0];
    if (!file) return showAlert('csvAlert', 'Choisissez un fichier CSV.');
    hideAlert('csvAlert');
    const text = await file.text();
    try {
      const res = await fetch('/api/admin/questions/import/preview', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + Api.token(), 'Content-Type': 'text/csv' },
        body: text,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur');
      if (data.errors.length) {
        showAlert('csvAlert', 'Erreurs de structure : ' + data.errors.join(' — '));
        return;
      }
      csvRows = data.rows;
      const valid = data.rows.filter(r => !r.errors.length).length;
      const invalid = data.rows.length - valid;
      el('csvSummary').textContent = `${data.rows.length} ligne(s) — ${valid} valide(s), ${invalid} en erreur`;
      el('csvTable').querySelector('thead').innerHTML =
        '<tr><th>Ligne</th><th>Énoncé</th><th>Réponse</th><th>Statut</th></tr>';
      el('csvTable').querySelector('tbody').innerHTML = data.rows.map(r => `<tr>
        <td>${r.line}</td><td>${esc((r.input?.text || '')).slice(0, 80)}</td>
        <td class="mono">${r.input?.bonne_reponse || '—'}</td>
        <td>${r.errors.length ? '<span class="badge brouillon">' + esc(r.errors.join(', ')) + '</span>' : '<span class="badge valide">OK</span>'}</td>
      </tr>`).join('');
      el('csvPreviewBox').classList.remove('hidden');
    } catch (err) { showAlert('csvAlert', err.message); }
  };

  el('csvCommit').onclick = async () => {
    if (!csvRows) return;
    const validRows = csvRows.filter(r => !r.errors.length && r.input);
    if (!validRows.length) return showAlert('csvAlert', 'Aucune ligne valide.');
    try {
      const res = await Api.post('/api/admin/questions/import/commit', { rows: validRows });
      el('csvAlert').className = 'alert ok';
      el('csvAlert').textContent = `Import terminé : ${res.inserted} insérée(s), ${res.skipped} ignorée(s).`;
      el('csvAlert').classList.remove('hidden');
      csvRows = null;
      el('csvPreviewBox').classList.add('hidden');
      loadQuestions();
    } catch (err) { showAlert('csvAlert', err.message); }
  };
  el('csvCancel').onclick = () => { csvRows = null; el('csvPreviewBox').classList.add('hidden'); };

  // ---------- Sessions ----------
  async function loadSessions() {
    const { sessions } = await Api.get('/api/admin/sessions');
    const tb = el('sTable').querySelector('tbody');
    tb.innerHTML = sessions.map(s => `<tr>
      <td class="mono"><b>${s.code}</b></td><td>${esc(s.title || '')}</td>
      <td><span class="badge">${s.status}</span></td>
      <td>${engine_qcount(s)}</td><td>${s.participants}</td><td class="small muted">${s.created_at}</td>
      <td class="row">
        <button class="btn secondary sm" onclick="Admin.sessionDetail(${s.id})">Détail</button>
        ${s.status === 'finished' ? `<a class="btn sm" href="/api/admin/sessions/${s.id}/export">Export CSV</a>` : ''}
        ${s.status !== 'question' && s.status !== 'pause' ? `<button class="btn danger sm" onclick="Admin.delSession(${s.id})">Suppr.</button>` : ''}
      </td></tr>`).join('');
  }
  // le nombre de questions n'est pas dans listSessions : on l'affiche via detail si besoin
  function engine_qcount(s) { return s.question_ids ? JSON.parse(s.question_ids).length : '—'; }

  el('sCreate').onclick = async () => {
    hideAlert('sAlert');
    const body = {
      title: el('sTitle').value.trim() || undefined,
      count: Math.max(1, Math.min(500, +el('sCount').value || 10)),
      shuffleQuestions: el('sShuffleQ').checked,
      shuffleOptions: el('sShuffleO').checked,
      filters: {},
    };
    if (el('sCat').value) body.filters.category = el('sCat').value;
    if (el('sDiff').value) body.filters.difficulty = el('sDiff').value;
    const ids = el('sIds').value.split(',').map(x => +x.trim()).filter(Boolean);
    if (ids.length) body.questionIds = ids;
    try {
      const data = await Api.post('/api/admin/sessions', body);
      showAlert('sAlert', `Session créée : code ${data.session.code}. Le modérateur peut la lancer depuis /moderator.`, 'ok');
      loadSessions();
    } catch (err) { showAlert('sAlert', err.message); }
  };

  window.Admin.delSession = async (id) => {
    if (!confirm('Supprimer la session #' + id + ' et toutes ses donnees ?')) return;
    try { await Api.del('/api/admin/sessions/' + id); loadSessions(); }
    catch (err) { alert(err.message); }
  };

  window.Admin.sessionDetail = async (id) => {
    const { session, questions } = await Api.get('/api/admin/sessions/' + id);
    alert(`Session ${session.code} — ${session.status}\n\n` +
      questions.map(q => `${q.position}. [${q.difficulty}] ${q.text.slice(0, 90)}… (réponse: ${q.correct})`).join('\n'));
  };

  // ---------- Stats ----------
  async function loadStats() {
    const s = await Api.get('/api/admin/stats');
    const items = [
      ['Questions', s.questions], ['Questions validées', s.questions_validated],
      ['Catégories', s.categories], ['Sessions', s.sessions],
      ['Participants (total)', s.participants_total], ['Réponses (total)', s.answers_total],
      ['Incidents', s.violations_total],
    ];
    el('statsGrid').innerHTML = items.map(([l, n]) =>
      `<div class="stat"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');
    el('dupBox').innerHTML = s.duplicates.length
      ? '<div class="alert error">Doublons détectés : ' + s.duplicates.map(d => `#${d.ids}`).join(', ') + '</div>'
      : '<div class="alert ok">Aucun doublon d’énoncé détecté.</div>';
  }
  el('btnBackup').onclick = async () => {
    try {
      const r = await Api.post('/api/admin/backup', {});
      showAlert('statsAlert', 'Sauvegarde créée : ' + r.path, 'ok');
    } catch (e) { showAlert('statsAlert', e.message); }
  };

  // ---------- Réglages ----------
  el('pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await Api.post('/api/admin/auth/change-password', {
        current_password: el('pwOld').value, new_password: el('pwNew').value });
      showAlert('pwAlert', 'Mot de passe modifié.', 'ok');
      el('pwForm').reset();
    } catch (err) { showAlert('pwAlert', err.message); }
  });

  // ---------- Boot ----------
  if (Api.token()) {
    Api.get('/api/admin/auth/me').then(d => { if (d.admin.role === 'technical') enterApp(d.admin); else location.reload(); })
      .catch(() => {});
  }
})();
