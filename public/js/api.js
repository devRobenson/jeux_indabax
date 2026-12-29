// Helpers API + Socket.IO partages.
const Api = {
  token: () => localStorage.getItem('admin_token'),
  ptoken: () => localStorage.getItem('participant_token'),

  async req(method, url, body, authToken) {
    const headers = { 'Content-Type': 'application/json' };
    const t = authToken !== undefined ? authToken : this.token();
    if (t) headers['Authorization'] = 'Bearer ' + t;
    const res = await fetch(url, {
      method, headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.data = data;
      throw err;
    }
    return data;
  },
  get: (u) => Api.req('GET', u),
  post: (u, b) => Api.req('POST', u, b),
  put: (u, b) => Api.req('PUT', u, b),
  del: (u) => Api.req('DELETE', u),
};

function el(id) { return document.getElementById(id); }
// Convertit les \n litteraux (imports CSV) en vrais sauts de ligne.
function nl(s) { return String(s ?? '').replace(/\\n/g, '\n'); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function showAlert(id, msg, type = 'error') {
  const a = el(id); if (!a) return;
  a.textContent = msg; a.className = 'alert ' + type; a.classList.remove('hidden');
}
function hideAlert(id) { const a = el(id); if (a) a.classList.add('hidden'); }
function fmtTime(ms) { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

// Socket.IO : le script /socket.io/socket.io.js est servi par le serveur (local, pas de CDN).
function connectSocket(auth) {
  return io({ auth, transports: ['websocket', 'polling'], reconnection: true });
}
