-- Carteira de investimentos (registro manual), extrato de aplicações/resgates e taxas de referência do usuário.
CREATE TABLE investments (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('cdb','lci_lca','tesouro_selic','tesouro_prefixado','tesouro_ipca','poupanca','outro')),
  indexer        TEXT NOT NULL CHECK (indexer IN ('cdi_pct','prefixed','selic','ipca_plus','savings','manual')),
  name_enc       TEXT NOT NULL,
  institution_enc TEXT,
  rate_enc       TEXT NOT NULL,           -- {pct} | {annual} | {spread}
  maturity       TEXT,                    -- YYYY-MM-DD (opcional)
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_inv_user ON investments(user_id);

CREATE TABLE investment_movements (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  investment_id    TEXT NOT NULL REFERENCES investments(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('deposit','withdraw')),
  occurred_on      TEXT NOT NULL,
  amount_enc       TEXT NOT NULL,          -- centavos (bruto)
  note_enc         TEXT,
  account_id       TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  account_delta_enc TEXT,                  -- centavos aplicados ao saldo da conta (para desfazer)
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_invmov_user ON investment_movements(user_id, occurred_on DESC);
CREATE INDEX idx_invmov_inv ON investment_movements(investment_id);

CREATE TABLE invest_rates (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  cdi        REAL NOT NULL,
  selic      REAL NOT NULL,
  ipca       REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
