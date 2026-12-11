-- Plano do mês (modelo único, vale para todos os meses): renda e grupos de gastos com valor fixo ou % da renda.
-- Não toca nas transações: é só planejamento.
CREATE TABLE budget_plans (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  income_enc TEXT NOT NULL,                -- centavos
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE budget_groups (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','saving')),
  mode       TEXT NOT NULL DEFAULT 'amount' CHECK (mode IN ('amount','percent')),
  name_enc   TEXT NOT NULL,
  value_enc  TEXT NOT NULL,                -- centavos (mode amount) ou % da renda (mode percent)
  items_enc  TEXT,                         -- [{name, amountCents}]; se houver itens, o valor do grupo é a soma deles
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_budget_user ON budget_groups(user_id, position);
