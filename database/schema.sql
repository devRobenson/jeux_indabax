-- INDABAX QUIZ - Schema SQLite
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('technical', 'moderator')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admin_tokens (
  token_hash TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,
  title        TEXT,
  status       TEXT NOT NULL DEFAULT 'lobby'
               CHECK (status IN ('lobby','question','pause','finished','aborted')),
  question_ids TEXT,               -- JSON array, fige a l'ouverture
  question_index INTEGER NOT NULL DEFAULT 0,
  accepting     INTEGER NOT NULL DEFAULT 0,  -- 1 = inscriptions ouvertes par le moderateur
  question_started_at TEXT,        -- ISO, horloge serveur
  answers_received INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  started_at   TEXT,
  ended_at     TEXT
);

CREATE TABLE IF NOT EXISTS questions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  text         TEXT NOT NULL,
  explanation  TEXT NOT NULL DEFAULT '',
  category_id  INTEGER NOT NULL REFERENCES categories(id),
  difficulty   TEXT NOT NULL CHECK (difficulty IN ('facile','intermediaire','avance')),
  duration_s   INTEGER NOT NULL DEFAULT 10 CHECK (duration_s = 10),
  source_url   TEXT,
  status       TEXT NOT NULL DEFAULT 'brouillon'
               CHECK (status IN ('brouillon','valide','archive')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  used_count   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS question_options (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  letter      TEXT NOT NULL CHECK (letter IN ('A','B','C','D','E','F')),
  text        TEXT NOT NULL,
  is_correct  INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0,1)),
  sort_order  INTEGER NOT NULL,
  UNIQUE (question_id, letter),
  UNIQUE (question_id, sort_order)
);
CREATE INDEX IF NOT EXISTS idx_options_question ON question_options(question_id);
CREATE INDEX IF NOT EXISTS idx_questions_status ON questions(status, category_id);

-- Plan fige d'une session : ordre des questions et ordre mele des options.
-- options_json : [{t: texte, c: 0|1}] dans l'ordre d'affichage A..F (lettre = index).
CREATE TABLE IF NOT EXISTS session_questions (
  session_id   INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  question_id  INTEGER NOT NULL REFERENCES questions(id),
  options_json TEXT NOT NULL,
  PRIMARY KEY (session_id, position)
);

CREATE TABLE IF NOT EXISTS participants (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  pseudo         TEXT NOT NULL,
  token_hash     TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'actif'
                 CHECK (status IN ('actif','deconnecte','disqualifie')),
  score          INTEGER NOT NULL DEFAULT 0,
  correct_count  INTEGER NOT NULL DEFAULT 0,
  total_time_ms  INTEGER NOT NULL DEFAULT 0,  -- temps cumule sur reponses correctes
  answers_count  INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at   TEXT,
  UNIQUE (session_id, pseudo),
  UNIQUE (session_id, token_hash)
);
CREATE INDEX IF NOT EXISTS idx_participants_session ON participants(session_id);

CREATE TABLE IF NOT EXISTS answers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  question_id   INTEGER NOT NULL REFERENCES questions(id),
  option_letter TEXT NOT NULL,
  is_correct    INTEGER NOT NULL,
  points        INTEGER NOT NULL DEFAULT 0,
  elapsed_ms    INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (participant_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_answers_question ON answers(question_id);

CREATE TABLE IF NOT EXISTS violations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  session_id    INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,
  detail        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_violations_session ON violations(session_id);

CREATE TABLE IF NOT EXISTS results (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  rank           INTEGER,
  score          INTEGER NOT NULL,
  correct_count  INTEGER NOT NULL,
  total_time_ms  INTEGER NOT NULL,
  disqualified   INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (session_id, participant_id)
);
CREATE INDEX IF NOT EXISTS idx_results_session ON results(session_id, rank);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
