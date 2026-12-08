-- Cartão de débito (ligado a uma conta), pessoas que usam o seu cartão e saldo atualizado pelas transações.
ALTER TABLE cards ADD COLUMN kind TEXT NOT NULL DEFAULT 'credit' CHECK (kind IN ('credit','debit'));

CREATE TABLE people (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name_key   TEXT NOT NULL,
  name_enc   TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, name_key)
) STRICT;

ALTER TABLE transactions ADD COLUMN owner_id TEXT REFERENCES people(id) ON DELETE RESTRICT;
-- 1 quando esta transação já mexeu no saldo da conta (assim, ao excluir, o saldo é devolvido)
ALTER TABLE transactions ADD COLUMN balance_applied INTEGER NOT NULL DEFAULT 0 CHECK (balance_applied IN (0,1));
CREATE INDEX idx_tx_owner ON transactions(user_id, owner_id, occurred_on);
