// Configuration centrale - lit .env si present, sinon valeurs par defaut locales.
const path = require('path');
const fs = require('fs');

const envPath = path.join(__dirname, '..', '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || 'http://localhost:3000';

// Secret de signature des jetons admin : persiste entre les redemarrages
// (sinon chaque restart invalide toutes les sessions).
function loadOrCreateSecret() {
  if (process.env.ADMIN_TOKEN_SECRET) return process.env.ADMIN_TOKEN_SECRET;
  const secretPath = path.join(__dirname, '..', '..', 'database', '.admin_secret');
  try {
    if (fs.existsSync(secretPath)) return fs.readFileSync(secretPath, 'utf8').trim();
  } catch { /* regenere */ }
  const secret = require('crypto').randomBytes(32).toString('hex');
  try { fs.writeFileSync(secretPath, secret, { mode: 0o600 }); } catch { /* fallback memoire */ }
  return secret;
}
const PUBLIC_HOST = (() => {
  try { return new URL(PUBLIC_BASE_URL).hostname; } catch { return 'localhost'; }
})();

module.exports = {
  PORT: parseInt(process.env.PORT || '3000', 10),
  PUBLIC_BASE_URL,
  // hote utilise dans les QR codes (les telephones doivent joindre le serveur)
  PUBLIC_HOST,
  PUBLIC_PORT: parseInt(process.env.PUBLIC_PORT || new URL(PUBLIC_BASE_URL).port || '3000', 10),
  DB_PATH: process.env.DB_PATH || path.join(__dirname, '..', '..', 'database', 'indabax.db'),
  QUESTION_DURATION_S: 10,
  BASE_POINTS: 500,
  SPEED_BONUS: 500,
  // mots de passe initiaux des comptes admin (changés au premier demarrage si absents de la base)
  ADMIN_TECHNICAL_USER: process.env.ADMIN_TECHNICAL_USER || 'tech',
  ADMIN_TECHNICAL_PASSWORD: process.env.ADMIN_TECHNICAL_PASSWORD || 'tech-admin-change-me',
  ADMIN_MODERATOR_USER: process.env.ADMIN_MODERATOR_USER || 'modo',
  ADMIN_MODERATOR_PASSWORD: process.env.ADMIN_MODERATOR_PASSWORD || 'modo-change-me',
  // secret de signature des jetons admin (Bearer)
  ADMIN_TOKEN_SECRET: loadOrCreateSecret(),
  ADMIN_TOKEN_TTL_MS: 12 * 60 * 60 * 1000,
  // delai de grace (ms) accepte cote serveur pour compenser la latence reseau
  ANSWER_GRACE_MS: parseInt(process.env.ANSWER_GRACE_MS || '0', 10),
  MAX_PARTICIPANTS_PER_SESSION: 500,
  DATA_DIR: path.join(__dirname, '..', '..'),
};
