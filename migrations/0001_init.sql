-- ZeroChat: schema completo del bot.

-- Ogni avviso firmato ricevuto da Meta (tenuto 14 giorni, utile per capire cosa arriva).
CREATE TABLE IF NOT EXISTS webhook_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at   TEXT    NOT NULL,
  signature_ok  INTEGER NOT NULL,
  has_signature INTEGER NOT NULL,
  object        TEXT,
  fields        TEXT,
  body          TEXT
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at ON webhook_events (received_at);

-- Impostazioni: started_at, mode, budget, pause, ultimo controllo...
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Regole delle parole chiave (gestite dalla dashboard).
CREATE TABLE IF NOT EXISTS rules (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT    NOT NULL,
  keywords         TEXT    NOT NULL,                 -- JSON: ["GUIDE", ...]
  match_type       TEXT    NOT NULL DEFAULT 'contains', -- 'exact' | 'contains'
  comments         INTEGER NOT NULL DEFAULT 1,
  dms              INTEGER NOT NULL DEFAULT 1,
  posts            TEXT    NOT NULL DEFAULT '[]',    -- JSON: ID dei post; vuoto = tutti
  message          TEXT    NOT NULL,
  button_title     TEXT    NOT NULL DEFAULT '',
  button_url       TEXT    NOT NULL DEFAULT '',
  follow_up        TEXT    NOT NULL DEFAULT '',
  success_replies  TEXT    NOT NULL DEFAULT '[]',
  fallback_replies TEXT    NOT NULL DEFAULT '[]',
  enabled          INTEGER NOT NULL DEFAULT 1,
  position         INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

-- Coda persistente: un lavoro per commento o messaggio. UNIQUE = mai due volte la stessa cosa.
CREATE TABLE IF NOT EXISTS jobs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  kind            TEXT    NOT NULL,              -- 'comment' | 'dm'
  source_id       TEXT    NOT NULL,              -- ID del commento o del messaggio
  rule_id         INTEGER,
  keyword         TEXT,
  user_id         TEXT    NOT NULL,
  username        TEXT,
  media_id        TEXT,
  text            TEXT,
  event_time      INTEGER NOT NULL,              -- ms
  stage           TEXT    NOT NULL DEFAULT 'new',
  status          TEXT    NOT NULL DEFAULT 'pending', -- pending|processing|done|skipped|failed
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  locked_at       INTEGER,
  sending_at      INTEGER,                       -- impostato appena prima di una chiamata di invio
  dry             INTEGER NOT NULL DEFAULT 0,
  result          TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (kind, source_id)
);
CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_jobs_user ON jobs (user_id, kind, updated_at);

-- Cooldown: stessa persona + stessa regola + stesso canale.
CREATE TABLE IF NOT EXISTS cooldowns (
  user_id TEXT    NOT NULL,
  rule_id INTEGER NOT NULL,
  channel TEXT    NOT NULL,   -- 'comment' | 'dm'
  dry     INTEGER NOT NULL,   -- 1 = registrato in modalità prova
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, rule_id, channel, dry)
);

-- Registro attività mostrato in dashboard (mai token o chiavi).
CREATE TABLE IF NOT EXISTS activity (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      INTEGER NOT NULL,
  level   TEXT    NOT NULL,   -- info | warn | error
  message TEXT    NOT NULL,
  details TEXT
);
CREATE INDEX IF NOT EXISTS idx_activity_at ON activity (at);

-- Post dell'account (per scegliere i post nelle regole e per il controllo periodico).
CREATE TABLE IF NOT EXISTS media (
  id             TEXT PRIMARY KEY,
  permalink      TEXT,
  caption        TEXT,
  thumbnail_url  TEXT,
  media_type     TEXT,
  timestamp      TEXT,
  comments_count INTEGER,
  updated_at     INTEGER NOT NULL
);

-- Tentativi di accesso sbagliati alla dashboard (per IP e totali).
CREATE TABLE IF NOT EXISTS login_attempts (
  key  TEXT PRIMARY KEY,   -- 'ip:<indirizzo>' oppure 'global'
  n    INTEGER NOT NULL,
  last INTEGER NOT NULL
);

-- Conversazioni DM già controllate dal polling.
CREATE TABLE IF NOT EXISTS conversations (
  id           TEXT PRIMARY KEY,
  updated_time TEXT NOT NULL
);
