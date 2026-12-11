import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { COOKIE } from '../middleware/auth.js';
import { notFound, badRequest, conflict } from '../utils/errors.js';
import { blindIndex } from '../crypto/vault.js';
import { id, loadTx, loadCategories, loadAccounts, loadPeople, insertTransaction, adjustAccountBalance, merchantKey, categorize } from '../services/store.js';
import { overview, subscriptions, installments, cards } from '../services/insights.js';
import { runAgents, BUILTINS, customConfig } from '../services/agents.js';
import { answer } from '../services/chat.js';
import { seedDemo } from '../services/demo.js';
import { investmentRoutes } from './investments.js';
import { budgetRoutes } from './budget.js';

const date = z.iso.date();
const cents = z.number().int().min(1).max(100_000_000_000);
const txCreate = z.object({
  date, type: z.enum(['expense', 'income']), amountCents: cents,
  merchant: z.string().trim().min(1).max(120), description: z.string().trim().max(240).optional(),
  categoryId: z.string().nullish(), accountId: z.string().nullish(), cardId: z.string().nullish(), ownerId: z.string().nullish(),
  notes: z.string().max(1000).nullish(), installments: z.number().int().min(1).max(60).optional(),
});
const txQuery = z.object({
  from: date.optional(), to: date.optional(), categoryId: z.string().optional(), ownerId: z.string().optional(), cardId: z.string().optional(), q: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});
const txEdit = z.object({
  type: z.enum(['expense', 'income']), amountCents: cents, date, merchant: z.string().trim().min(1).max(120), description: z.string().trim().max(240).optional(),
  categoryId: z.string().nullish(), accountId: z.string().nullish(), cardId: z.string().nullish(), ownerId: z.string().nullish(), notes: z.string().max(1000).nullish(),
  scope: z.enum(['one', 'group']).default('group'), learnCategory: z.boolean().default(false),
});
const norm = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function apiRoutes(db) {
  const r = Router();
  const owned = (table, rid, userId) => {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`).get(rid, userId);
    if (!row) throw notFound();
    return row;
  };

  r.get('/me', (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: { name: req.user.codec.dec(u.name_enc, 'users', 'name', u.id), email: req.user.codec.dec(u.email_enc, 'users', 'email', u.id) } });
  });
  r.post('/logout', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.user.sessionId);
    res.clearCookie(COOKIE).status(204).end();
  });
  // LGPD: portabilidade e exclusão
  r.get('/me/export', (req, res) => {
    const u = req.user;
    res.setHeader('Content-Disposition', 'attachment; filename="meus-dados.json"');
    res.json({ exportedAt: new Date().toISOString(), accounts: loadAccounts(db, u), categories: loadCategories(db, u.id), transactions: loadTx(db, u) });
  });
  r.delete('/me', (req, res) => {
    db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id); // cascata remove todos os dados
    res.clearCookie(COOKIE).status(204).end();
  });

  r.post('/demo', (req, res) => {
    if (db.prepare('SELECT 1 FROM accounts WHERE user_id = ?').get(req.user.id)) throw badRequest('Você já tem contas cadastradas. Os dados de exemplo só entram em uma conta vazia.');
    seedDemo(db, req.user);
    runAgents(db, req.user);
    res.status(201).json({ ok: true });
  });

  // Contas e cartões
  r.get('/accounts', (req, res) => res.json({ accounts: loadAccounts(db, req.user) }));
  r.post('/accounts', validate(z.object({ name: z.string().trim().min(1).max(60), kind: z.enum(['checking', 'savings', 'credit_card', 'investment']), balanceCents: z.number().int() })), (req, res) => {
    const { name, kind, balanceCents } = req.valid.body; const aid = id(); const c = req.user.codec;
    db.prepare('INSERT INTO accounts (id, user_id, kind, name_enc, balance_enc) VALUES (?,?,?,?,?)')
      .run(aid, req.user.id, kind, c.enc(name, 'accounts', 'name', aid), c.enc(balanceCents, 'accounts', 'balance', aid));
    res.status(201).json({ id: aid });
  });
  r.patch('/accounts/:id', validate(z.object({ name: z.string().trim().min(1).max(60).optional(), balanceCents: z.number().int().optional() })), (req, res) => {
    const a = owned('accounts', req.params.id, req.user.id); const { name, balanceCents } = req.valid.body; const c = req.user.codec;
    if (name !== undefined) db.prepare('UPDATE accounts SET name_enc = ? WHERE id = ?').run(c.enc(name, 'accounts', 'name', a.id), a.id);
    if (balanceCents !== undefined) db.prepare('UPDATE accounts SET balance_enc = ? WHERE id = ?').run(c.enc(balanceCents, 'accounts', 'balance', a.id), a.id);
    res.json({ ok: true });
  });
  r.delete('/accounts/:id', (req, res) => { owned('accounts', req.params.id, req.user.id); db.prepare('DELETE FROM accounts WHERE id = ?').run(req.params.id); res.status(204).end(); });
  r.get('/cards', (req, res) => res.json({ cards: cards(db, req.user) }));
  r.post('/cards', validate(z.object({ kind: z.enum(['credit', 'debit']).default('credit'), accountId: z.string().nullish(), brand: z.string().trim().min(1).max(30), last4: z.string().regex(/^\d{4}$/, 'Use os 4 últimos dígitos.'),
    limitCents: z.number().int().min(0).default(0), closingDay: z.number().int().min(1).max(31).default(1), dueDay: z.number().int().min(1).max(31).default(1) })), (req, res) => {
    const b = req.valid.body; const cid = id(); const c = req.user.codec;
    if (b.kind === 'debit' && !b.accountId) throw badRequest('Escolha a conta do cartão de débito.');
    if (b.accountId) owned('accounts', b.accountId, req.user.id);
    db.prepare('INSERT INTO cards (id, user_id, account_id, kind, brand, last4_enc, limit_enc, closing_day, due_day) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cid, req.user.id, b.accountId ?? null, b.kind, b.brand, c.enc(b.last4, 'cards', 'last4', cid), c.enc(b.limitCents, 'cards', 'limit', cid), b.closingDay, b.dueDay);
    res.status(201).json({ id: cid });
  });

  // Pessoas que usam o seu cartão (cada uma tem a sua aba de compras)
  r.get('/people', (req, res) => res.json({ people: loadPeople(db, req.user) }));
  r.post('/people', validate(z.object({ name: z.string().trim().min(1, 'Informe o nome.').max(60) })), (req, res) => {
    const { name } = req.valid.body; const key = blindIndex(name, 'person'); const pid = id();
    if (db.prepare('SELECT 1 FROM people WHERE user_id = ? AND name_key = ?').get(req.user.id, key)) throw conflict('Essa pessoa já está cadastrada.');
    db.prepare('INSERT INTO people (id, user_id, name_key, name_enc) VALUES (?,?,?,?)').run(pid, req.user.id, key, req.user.codec.enc(name, 'people', 'name', pid));
    res.status(201).json({ id: pid });
  });
  r.delete('/people/:id', (req, res) => {
    const p = owned('people', req.params.id, req.user.id);
    const n = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner_id = ?').get(p.id).n;
    if (n) throw badRequest(`Essa pessoa tem ${n} compras registradas. Exclua as compras antes de remover a pessoa.`);
    db.prepare('DELETE FROM people WHERE id = ?').run(p.id); res.status(204).end();
  });

  // Categorias
  r.get('/categories', (req, res) => res.json({ categories: loadCategories(db, req.user.id) }));
  r.post('/categories', validate(z.object({ name: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), kind: z.enum(['expense', 'income']).default('expense') })), (req, res) => {
    const b = req.valid.body; const cid = id();
    db.prepare('INSERT INTO categories (id, user_id, name, color, kind) VALUES (?,?,?,?,?)').run(cid, req.user.id, b.name, b.color, b.kind);
    res.status(201).json({ id: cid });
  });
  r.delete('/categories/:id', (req, res) => { owned('categories', req.params.id, req.user.id); db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id); res.status(204).end(); });

  // Transações
  r.get('/transactions', validate(txQuery, 'query'), (req, res) => {
    const { from, to, categoryId, ownerId, cardId, q, limit, offset } = req.valid.query;
    let list = loadTx(db, req.user, { from, to, categoryId });
    if (ownerId) list = list.filter((t) => (ownerId === 'me' ? !t.ownerId : t.ownerId === ownerId));
    if (cardId) list = list.filter((t) => t.cardId === cardId);
    if (q) { const n = norm(q); list = list.filter((t) => norm(`${t.merchant} ${t.description}`).includes(n)); }
    res.json({ total: list.length, transactions: list.slice(offset, offset + limit).map(({ merchantKey: _k, ...t }) => t) });
  });
  r.post('/transactions', validate(txCreate), (req, res) => {
    const b = req.valid.body; let { accountId, cardId } = b;
    if (b.categoryId) owned('categories', b.categoryId, req.user.id);
    const card = cardId ? owned('cards', cardId, req.user.id) : null;
    if (card?.kind === 'debit' && card.account_id) accountId = card.account_id; // débito sai da conta do cartão
    if (accountId) owned('accounts', accountId, req.user.id);
    const credit = card?.kind === 'credit';
    if (b.ownerId) { owned('people', b.ownerId, req.user.id); if (!credit) throw badRequest('O dono da compra só vale para compras no cartão de crédito.'); }
    if ((b.installments ?? 1) > 1 && !credit) throw badRequest('Parcelamento só vale para compras no cartão de crédito.');
    const ids = insertTransaction(db, req.user, { ...b, accountId, cardId, description: b.description || b.merchant,
      amountCents: b.type === 'expense' ? -b.amountCents : b.amountCents, adjustBalance: !!accountId && !credit });
    const alerts = runAgents(db, req.user);
    res.status(201).json({ ids, newNotifications: alerts });
  });
  r.post('/transactions/import', validate(z.object({ rows: z.array(z.object({ date, description: z.string().trim().min(1).max(240), amountCents: z.number().int().refine((n) => n !== 0) })).min(1).max(500) })), (req, res) => {
    for (const row of req.valid.body.rows) insertTransaction(db, req.user, { date: row.date, merchant: row.description, description: row.description, amountCents: row.amountCents });
    res.status(201).json({ imported: req.valid.body.rows.length, newNotifications: runAgents(db, req.user) });
  });
  // Recategorizar: também ensina a regra para os próximos lançamentos do mesmo estabelecimento.
  r.patch('/transactions/:id', validate(z.object({ categoryId: z.string(), applyToSimilar: z.boolean().default(true) })), (req, res) => {
    const row = owned('transactions', req.params.id, req.user.id);
    const { categoryId, applyToSimilar } = req.valid.body;
    owned('categories', categoryId, req.user.id);
    db.transaction(() => {
      if (applyToSimilar) {
        db.prepare('INSERT INTO category_rules (id, user_id, merchant_key, category_id) VALUES (?,?,?,?) ON CONFLICT(user_id, merchant_key) DO UPDATE SET category_id = excluded.category_id')
          .run(id(), req.user.id, row.merchant_key, categoryId);
        db.prepare('UPDATE transactions SET category_id = ? WHERE user_id = ? AND merchant_key = ?').run(categoryId, req.user.id, row.merchant_key);
      } else db.prepare('UPDATE transactions SET category_id = ? WHERE id = ?').run(categoryId, row.id);
    })();
    res.json({ ok: true });
  });
  // Edição completa. Em compras parceladas, nome, categoria, dono, cartão e observação valem para todas as parcelas
  // (scope = 'group') ou só para esta (scope = 'one'); valor e data valem sempre só para esta parcela.
  r.put('/transactions/:id', validate(txEdit), (req, res) => {
    const uid = req.user.id; const c = req.user.codec; const b = req.valid.body;
    const row = owned('transactions', req.params.id, uid);
    if (b.categoryId) owned('categories', b.categoryId, uid);
    const card = b.cardId ? owned('cards', b.cardId, uid) : null;
    const credit = card?.kind === 'credit';
    let accountId = credit ? null : (b.accountId ?? null);
    if (card?.kind === 'debit' && card.account_id) accountId = card.account_id; // débito sai da conta do cartão
    if (accountId) owned('accounts', accountId, uid);
    if (b.ownerId) { owned('people', b.ownerId, uid); if (!credit) throw badRequest('O dono da compra só vale para cartão de crédito.'); }
    if (b.type === 'income' && credit) throw badRequest('Entrada não vai para cartão de crédito. Escolha uma conta.');
    if (row.installment_group && !credit) throw badRequest('Compras parceladas só podem ficar em cartão de crédito.');
    const amount = b.type === 'expense' ? -b.amountCents : b.amountCents;
    const oldAmount = c.dec(row.amount_enc, 'transactions', 'amount', row.id);
    const oldCard = row.card_id ? db.prepare('SELECT kind FROM cards WHERE id = ?').get(row.card_id) : null;
    const oldQualifies = !!row.account_id && oldCard?.kind !== 'credit';
    const description = b.description || b.merchant; const key = merchantKey(b.merchant);
    const others = row.installment_group && b.scope === 'group'
      ? db.prepare('SELECT id FROM transactions WHERE installment_group = ? AND user_id = ? AND id != ?').all(row.installment_group, uid, row.id).map((x) => x.id) : [];
    db.transaction(() => {
      // saldo: devolve o efeito antigo e aplica o novo (transações antigas que nunca mexeram no saldo continuam sem mexer)
      if (row.balance_applied && row.account_id) adjustAccountBalance(db, req.user, row.account_id, -oldAmount);
      const applied = !!accountId && !credit && (row.balance_applied === 1 || !oldQualifies) ? 1 : 0;
      if (applied) adjustAccountBalance(db, req.user, accountId, amount);
      const setShared = db.prepare('UPDATE transactions SET card_id = ?, category_id = ?, owner_id = ?, merchant_enc = ?, merchant_key = ?, description_enc = ?, notes_enc = ? WHERE id = ?');
      const shared = (tid) => setShared.run(card?.id ?? null, b.categoryId ?? null, b.ownerId ?? null, c.enc(b.merchant, 'transactions', 'merchant', tid), key,
        c.enc(description, 'transactions', 'description', tid), c.enc(b.notes || null, 'transactions', 'notes', tid), tid);
      shared(row.id); for (const tid of others) shared(tid);
      db.prepare('UPDATE transactions SET account_id = ?, occurred_on = ?, amount_enc = ?, balance_applied = ? WHERE id = ?').run(accountId, b.date, c.enc(amount, 'transactions', 'amount', row.id), applied, row.id);
      if (b.learnCategory && b.categoryId) {
        db.prepare('INSERT INTO category_rules (id, user_id, merchant_key, category_id) VALUES (?,?,?,?) ON CONFLICT(user_id, merchant_key) DO UPDATE SET category_id = excluded.category_id').run(id(), uid, key, b.categoryId);
        db.prepare('UPDATE transactions SET category_id = ? WHERE user_id = ? AND merchant_key = ?').run(b.categoryId, uid, key);
      }
    })();
    res.json({ ok: true });
  });
  r.delete('/transactions/:id', (req, res) => {
    const row = owned('transactions', req.params.id, req.user.id);
    db.transaction(() => {
      if (row.balance_applied && row.account_id) adjustAccountBalance(db, req.user, row.account_id, -req.user.codec.dec(row.amount_enc, 'transactions', 'amount', row.id));
      db.prepare('DELETE FROM transactions WHERE id = ?').run(row.id);
    })();
    res.status(204).end();
  });

  // Visão geral, parcelamentos, assinaturas
  r.get('/overview', (req, res) => res.json(overview(db, req.user)));
  r.get('/subscriptions', (req, res) => res.json({ subscriptions: subscriptions(db, req.user) }));
  r.get('/installments', (req, res) => res.json({ installments: installments(db, req.user) }));

  // Agentes e notificações
  r.get('/agents', (req, res) => {
    const rows = db.prepare('SELECT * FROM agents WHERE user_id = ? ORDER BY created_at').all(req.user.id);
    res.json({ agents: rows.map((a) => ({ id: a.id, kind: a.kind, name: a.name, enabled: !!a.enabled, config: req.user.codec.dec(a.config_enc, 'agents', 'config', a.id),
      blurb: BUILTINS.find((b) => b.kind === a.kind)?.blurb ?? null })) });
  });
  r.post('/agents', validate(z.object({ name: z.string().trim().min(1).max(60), rule: customConfig })), (req, res) => {
    const aid = id();
    if (req.valid.body.rule.metric === 'category_month_above') owned('categories', req.valid.body.rule.categoryId, req.user.id);
    db.prepare('INSERT INTO agents (id, user_id, kind, name, config_enc) VALUES (?,?,?,?,?)')
      .run(aid, req.user.id, 'custom', req.valid.body.name, req.user.codec.enc({ rule: req.valid.body.rule }, 'agents', 'config', aid));
    runAgents(db, req.user);
    res.status(201).json({ id: aid });
  });
  r.patch('/agents/:id', validate(z.object({ enabled: z.boolean().optional(), limitCents: cents.optional() })), (req, res) => {
    const a = owned('agents', req.params.id, req.user.id); const { enabled, limitCents } = req.valid.body;
    if (enabled !== undefined) db.prepare('UPDATE agents SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, a.id);
    if (limitCents !== undefined && a.kind === 'daily_spend') db.prepare('UPDATE agents SET config_enc = ? WHERE id = ?').run(req.user.codec.enc({ limitCents }, 'agents', 'config', a.id), a.id);
    res.json({ ok: true });
  });
  r.delete('/agents/:id', (req, res) => {
    const a = owned('agents', req.params.id, req.user.id);
    if (a.kind !== 'custom') throw badRequest('Agentes padrão não podem ser removidos. Você pode pausá-los.');
    db.prepare('DELETE FROM agents WHERE id = ?').run(a.id); res.status(204).end();
  });
  r.get('/notifications', (req, res) => {
    runAgents(db, req.user);
    const rows = db.prepare(`SELECT n.*, a.name AS agent_name FROM notifications n LEFT JOIN agents a ON a.id = n.agent_id
      WHERE n.user_id = ? ORDER BY n.created_at DESC, n.rowid DESC LIMIT 50`).all(req.user.id);
    res.json({ notifications: rows.map((n) => ({ id: n.id, read: !!n.read_at, createdAt: n.created_at, agentId: n.agent_id, agentName: n.agent_name,
      title: req.user.codec.dec(n.title_enc, 'notifications', 'title', n.id), body: req.user.codec.dec(n.body_enc, 'notifications', 'body', n.id) })) });
  });
  r.post('/notifications/read-all', (req, res) => { db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL").run(req.user.id); res.status(204).end(); });

  // Portão de aprovação (o Fino ainda não executa compras: registra a decisão)
  const pr = (codec) => (row) => ({ id: row.id, agent: row.agent_name, status: row.status, createdAt: row.created_at, decidedAt: row.decided_at,
    ...codec.dec(row.details_enc, 'purchase_requests', 'details', row.id) });
  r.get('/purchase-requests', (req, res) => {
    const rows = db.prepare('SELECT * FROM purchase_requests WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20').all(req.user.id);
    res.json({ requests: rows.map(pr(req.user.codec)) });
  });
  const decide = (status) => (req, res) => {
    const row = owned('purchase_requests', req.params.id, req.user.id);
    if (status !== 'pending' && row.status !== 'pending') throw badRequest('Esse pedido já foi respondido.');
    if (status === 'pending' && row.status === 'pending') throw badRequest('Esse pedido ainda está pendente.');
    db.prepare("UPDATE purchase_requests SET status = ?, decided_at = CASE WHEN ? = 'pending' THEN NULL ELSE datetime('now') END WHERE id = ?").run(status, status, row.id);
    db.prepare('INSERT INTO audit_log (user_id, action, ip) VALUES (?,?,?)').run(req.user.id, `purchase_${status}`, req.ip);
    res.json({ ok: true });
  };
  r.post('/purchase-requests/:id/approve', decide('approved'));
  r.post('/purchase-requests/:id/decline', decide('declined'));
  r.post('/purchase-requests/:id/undo', decide('pending'));

  r.use('/investments', investmentRoutes(db));
  r.use('/budget', budgetRoutes(db));

  // Chat
  r.get('/chat', (req, res) => {
    const rows = db.prepare('SELECT * FROM chat_messages WHERE user_id = ? ORDER BY created_at, rowid LIMIT 100').all(req.user.id);
    res.json({ messages: rows.map((m) => ({ id: m.id, role: m.role, content: req.user.codec.dec(m.content_enc, 'chat_messages', 'content', m.id) })) });
  });
  r.post('/chat', validate(z.object({ message: z.string().trim().min(1, 'Escreva uma pergunta.').max(500) })), async (req, res) => {
    const { message } = req.valid.body; const c = req.user.codec;
    const rows = db.prepare('SELECT role, content_enc, id FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 8').all(req.user.id).reverse();
    const history = rows.map((m) => ({ role: m.role, content: c.dec(m.content_enc, 'chat_messages', 'content', m.id) }));
    const reply = await answer(db, req.user, message, history);
    const save = db.prepare('INSERT INTO chat_messages (id, user_id, role, content_enc) VALUES (?,?,?,?)');
    for (const [role, content] of [['user', message], ['assistant', reply]]) { const mid = id(); save.run(mid, req.user.id, role, c.enc(content, 'chat_messages', 'content', mid)); }
    res.json({ reply: reply.text, source: reply.source, chart: reply.chart, by: reply.by });
  });
  r.delete('/chat', (req, res) => { db.prepare('DELETE FROM chat_messages WHERE user_id = ?').run(req.user.id); res.status(204).end(); });

  return r;
}
