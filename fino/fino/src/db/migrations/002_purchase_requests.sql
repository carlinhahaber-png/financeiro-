-- Portão de aprovação: pedidos de compra de um agente ficam pendentes até a pessoa aprovar ou recusar.
-- O Fino ainda não executa compras; a tabela registra a decisão e o histórico (rastreabilidade).
CREATE TABLE purchase_requests (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_name  TEXT NOT NULL,
  details_enc TEXT NOT NULL,           -- item, valor, destino, pagamento, limites
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at  TEXT
) STRICT;
CREATE INDEX idx_purchase_user ON purchase_requests(user_id, created_at DESC);
