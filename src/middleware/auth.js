const db = require('../database/db');
const env = require('../config/env');
const { verifyAdminToken, verifyPassword, hashPassword } = require('../security/crypto');

function audit(actor, action, detail) {
  db.run('INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)',
    actor, action, detail ? JSON.stringify(detail) : null);
}

function login(req, res) {
  const { username, password } = req.body || {};
  const admin = db.get('SELECT * FROM admins WHERE username = ?', String(username || ''));
  if (!admin || !verifyPassword(String(password || ''), admin.salt, admin.password_hash)) {
    audit(String(username || '?'), 'login_failed', {});
    return res.status(401).json({ error: 'Identifiants invalides' });
  }
  const token = require('../security/crypto').signAdminToken(admin.id, env.ADMIN_TOKEN_SECRET, env.ADMIN_TOKEN_TTL_MS);
  audit(admin.username, 'login', { role: admin.role });
  res.json({ token, admin: { id: admin.id, username: admin.username, role: admin.role } });
}

// Middleware : verifie le Bearer token admin.
function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const adminId = verifyAdminToken(token, env.ADMIN_TOKEN_SECRET);
  if (!adminId) return res.status(401).json({ error: 'Non authentifie' });
  const admin = db.get('SELECT id, username, role FROM admins WHERE id=?', adminId);
  if (!admin) return res.status(401).json({ error: 'Compte inconnu' });
  req.admin = admin;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.admin?.role)) return res.status(403).json({ error: 'Role insuffisant' });
    next();
  };
}

// Changement de mot de passe (technique et moderateur).
function changePassword(req, res) {
  const { current_password, new_password } = req.body || {};
  const admin = db.get('SELECT * FROM admins WHERE id=?', req.admin.id);
  if (!verifyPassword(String(current_password || ''), admin.salt, admin.password_hash)) {
    return res.status(401).json({ error: 'Mot de passe actuel incorrect' });
  }
  if (!new_password || String(new_password).length < 8) {
    return res.status(400).json({ error: 'Nouveau mot de passe : 8 caracteres minimum' });
  }
  const { salt, hash } = hashPassword(String(new_password));
  db.run('UPDATE admins SET password_hash=?, salt=? WHERE id=?', hash, salt, admin.id);
  audit(admin.username, 'password_changed', {});
  res.json({ ok: true });
}

module.exports = { login, requireAdmin, requireRole, changePassword, audit };
