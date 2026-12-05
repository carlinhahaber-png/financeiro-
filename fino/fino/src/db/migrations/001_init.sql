-- Dinheiro sempre em centavos (INTEGER) antes de cifrar. Campos *_enc guardam "v1:iv:tag:ciphertext".
-- Colunas *_key são índices cegos (HMAC) para agrupar/buscar sem expor o texto.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email_key     TEXT NOT NULL UNIQUE,
  email_enc     TEXT NOT NULL,
  name_enc      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  wrapped_dek   TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE accounts (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('checking','savings','credit_card','investment')),
  name_enc    TEXT NOT NULL,
  balance_enc TEXT NOT NULL,
  provider    TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_accounts_user ON accounts(user_id);

CREATE TABLE cards (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id  TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  brand       TEXT NOT NULL,
  last4_enc   TEXT NOT NULL,
  limit_enc   TEXT NOT NULL,
  closing_day INTEGER NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
  due_day     INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31)
) STRICT;
CREATE INDEX idx_cards_user ON cards(user_id);

CREATE TABLE categories (
  id      TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name    TEXT NOT NULL,
  color   TEXT NOT NULL DEFAULT '#3347FF',
  kind    TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income')),
  UNIQUE (user_id, name)
) STRICT;

CREATE TABLE category_rules (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  merchant_key TEXT NOT NULL,
  category_id  TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  UNIQUE (user_id, merchant_key)
) STRICT;

CREATE TABLE transactions (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id         TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  card_id            TEXT REFERENCES cards(id) ON DELETE SET NULL,
  category_id        TEXT REFERENCES categories(id) ON DELETE SET NULL,
  occurred_on        TEXT NOT NULL,
  amount_enc         TEXT NOT NULL,
  description_enc    TEXT NOT NULL,
  merchant_enc       TEXT NOT NULL,
  merchant_key       TEXT NOT NULL,
  notes_enc          TEXT,
  installment_group  TEXT,
  installment_no     INTEGER,
  installments_total INTEGER,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((installment_group IS NULL) = (installment_no IS NULL))
) STRICT;
CREATE INDEX idx_tx_user_date ON transactions(user_id, occurred_on DESC);
CREATE INDEX idx_tx_merchant  ON transactions(user_id, merchant_key);
CREATE INDEX idx_tx_group     ON transactions(installment_group);

CREATE TABLE agents (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('duplicate_charges','daily_spend','weekly_summary','monthly_summary','custom')),
  name       TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  config_enc TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_agents_user ON agents(user_id);

CREATE TABLE notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_id   TEXT REFERENCES agents(id) ON DELETE SET NULL,
  dedupe_key TEXT NOT NULL,
  title_enc  TEXT NOT NULL,
  body_enc   TEXT NOT NULL,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, dedupe_key)
) STRICT;
CREATE INDEX idx_notif_user ON notifications(user_id, created_at DESC);

CREATE TABLE chat_messages (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content_enc TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_chat_user ON chat_messages(user_id, created_at);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT,
  action     TEXT NOT NULL,
  ip         TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
