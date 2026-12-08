// Camada de acesso a dados: tudo que é sensível é cifrado/decifrado aqui, amarrado a tabela.coluna:id.
import { randomUUID } from 'node:crypto';
import { encryptField, decryptField, blindIndex } from '../crypto/vault.js';
import { addMonths } from '../utils/dates.js';

const ctx = (t, c, id) => `${t}.${c}:${id}`;
export const makeCodec = (dek) => ({
  enc: (v, t, c, id) => encryptField(dek, v, ctx(t, c, id)),
  dec: (p, t, c, id) => decryptField(dek, p, ctx(t, c, id)),
});
export const merchantKey = (merchant) => blindIndex(merchant, 'merchant');
export const id = () => randomUUID();

export const DEFAULT_CATEGORIES = [
  ['Mercado', '#0FA37F', 'expense'], ['Alimentação', '#FF7A59', 'expense'], ['Transporte', '#2AA9E0', 'expense'],
  ['Moradia', '#8B5CF6', 'expense'], ['Assinaturas', '#E63B6A', 'expense'], ['Saúde', '#14B8A6', 'expense'],
  ['Lazer', '#E0A100', 'expense'], ['Educação', '#3347FF', 'expense'], ['Compras', '#A16207', 'expense'],
  ['Outros', '#6B7280', 'expense'], ['Renda', '#138A5B', 'income'],
];

const KEYWORDS = {
  Mercado: ['mercado', 'supermercado', 'carrefour', 'atacadao', 'assai', 'pao de acucar', 'hortifruti'],
  'Alimentação': ['ifood', 'restaurante', 'lanchonete', 'padaria', 'pizza', 'burger', 'mcdonald', 'cafe'],
  Transporte: ['uber', '99', 'posto', 'shell', 'ipiranga', 'estacionamento', 'combustivel', 'onibus'],
  Moradia: ['aluguel', 'condominio', 'energia', 'cemig', 'copasa', 'agua', 'internet', 'vivo', 'claro'],
  Assinaturas: ['netflix', 'spotify', 'disney', 'prime video', 'youtube', 'hbo', 'globoplay', 'icloud', 'academia'],
  'Saúde': ['farmacia', 'drogaria', 'droga', 'unimed', 'consulta', 'laboratorio', 'dentista'],
  Lazer: ['cinema', 'ingresso', 'steam', 'playstation', 'show', 'teatro'],
  'Educação': ['curso', 'faculdade', 'udemy', 'livraria', 'mensalidade'],
  Compras: ['amazon', 'mercado livre', 'shopee', 'magalu', 'americanas', 'notebook'],
  Renda: ['salario', 'pagamento recebido', 'pix recebido', 'rendimento'],
};
const norm = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function seedCategories(db, userId) {
  const ins = db.prepare('INSERT OR IGNORE INTO categories (id, user_id, name, color, kind) VALUES (?,?,?,?,?)');
  for (const [name, color, kind] of DEFAULT_CATEGORIES) ins.run(id(), userId, name, color, kind);
}

/** Categoria automática: primeiro o que o usuário já ensinou, depois palavras-chave. */
export function categorize(db, userId, merchant, description = '') {
  const rule = db.prepare('SELECT category_id FROM category_rules WHERE user_id = ? AND merchant_key = ?')
    .get(userId, merchantKey(merchant));
  if (rule) return rule.category_id;
  const text = norm(`${merchant} ${description}`);
  const byName = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ?');
  for (const [cat, words] of Object.entries(KEYWORDS)) {
    if (words.some((w) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(text))) {
      return byName.get(userId, cat)?.id ?? null;
    }
  }
  return byName.get(userId, 'Outros')?.id ?? null;
}

export function txFromRow(r, codec) {
  return {
    id: r.id, accountId: r.account_id, cardId: r.card_id, categoryId: r.category_id, ownerId: r.owner_id, date: r.occurred_on,
    amountCents: codec.dec(r.amount_enc, 'transactions', 'amount', r.id),
    description: codec.dec(r.description_enc, 'transactions', 'description', r.id),
    merchant: codec.dec(r.merchant_enc, 'transactions', 'merchant', r.id),
    merchantKey: r.merchant_key,
    notes: codec.dec(r.notes_enc, 'transactions', 'notes', r.id),
    installment: r.installment_group
      ? { group: r.installment_group, no: r.installment_no, total: r.installments_total } : null,
  };
}

export function loadTx(db, user, { from, to, categoryId } = {}) {
  const where = ['user_id = ?']; const args = [user.id];
  if (from) { where.push('occurred_on >= ?'); args.push(from); }
  if (to) { where.push('occurred_on <= ?'); args.push(to); }
  if (categoryId) { where.push('category_id = ?'); args.push(categoryId); }
  const rows = db.prepare(`SELECT * FROM transactions WHERE ${where.join(' AND ')} ORDER BY occurred_on DESC, created_at DESC`).all(...args);
  return rows.map((r) => txFromRow(r, user.codec));
}

/** Cria uma transação ou, se parcelada, todas as parcelas (uma por mês). Valores em centavos, com sinal. */
export function insertTransaction(db, user, input) {
  const { codec } = user;
  const categoryId = input.categoryId ?? categorize(db, user.id, input.merchant, input.description);
  const n = input.installments && input.installments > 1 ? input.installments : 1;
  const group = n > 1 ? id() : null;
  const applyBalance = !!(input.adjustBalance && input.accountId && n === 1); // débito/conta mexem no saldo
  const total = input.amountCents;
  const base = Math.trunc(total / n);
  const remainder = total - base * n; // sobra de centavos vai para a primeira parcela
  const ins = db.prepare(`INSERT INTO transactions (id, user_id, account_id, card_id, category_id, occurred_on, amount_enc,
    description_enc, merchant_enc, merchant_key, notes_enc, installment_group, installment_no, installments_total, owner_id, balance_applied)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const ids = [];
  db.transaction(() => {
    for (let i = 0; i < n; i++) {
      const tid = id();
      ids.push(tid);
      ins.run(tid, user.id, input.accountId ?? null, input.cardId ?? null, categoryId, addMonths(input.date, i),
        codec.enc(base + (i === 0 ? remainder : 0), 'transactions', 'amount', tid),
        codec.enc(input.description, 'transactions', 'description', tid),
        codec.enc(input.merchant, 'transactions', 'merchant', tid), merchantKey(input.merchant),
        codec.enc(input.notes ?? null, 'transactions', 'notes', tid),
        group, group ? i + 1 : null, group ? n : null, input.ownerId ?? null, applyBalance ? 1 : 0);
    }
    if (applyBalance) adjustAccountBalance(db, user, input.accountId, total);
  })();
  return ids;
}

/** Soma (ou subtrai) centavos do saldo da conta, mantendo o saldo cifrado. */
export function adjustAccountBalance(db, user, accountId, deltaCents) {
  const row = db.prepare('SELECT balance_enc FROM accounts WHERE id = ? AND user_id = ?').get(accountId, user.id);
  if (!row) return;
  const current = user.codec.dec(row.balance_enc, 'accounts', 'balance', accountId);
  db.prepare('UPDATE accounts SET balance_enc = ? WHERE id = ?').run(user.codec.enc(current + deltaCents, 'accounts', 'balance', accountId), accountId);
}

export function loadPeople(db, user) {
  return db.prepare('SELECT * FROM people WHERE user_id = ? ORDER BY created_at').all(user.id)
    .map((r) => ({ id: r.id, name: user.codec.dec(r.name_enc, 'people', 'name', r.id) }));
}

export function loadCategories(db, userId) {
  return db.prepare('SELECT id, name, color, kind FROM categories WHERE user_id = ? ORDER BY kind DESC, name').all(userId);
}

export function loadAccounts(db, user) {
  return db.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at').all(user.id).map((r) => ({
    id: r.id, kind: r.kind, provider: r.provider,
    name: user.codec.dec(r.name_enc, 'accounts', 'name', r.id),
    balanceCents: user.codec.dec(r.balance_enc, 'accounts', 'balance', r.id),
  }));
}

export function loadCards(db, user) {
  return db.prepare('SELECT * FROM cards WHERE user_id = ?').all(user.id).map((r) => ({
    id: r.id, kind: r.kind, brand: r.brand, closingDay: r.closing_day, dueDay: r.due_day, accountId: r.account_id,
    last4: user.codec.dec(r.last4_enc, 'cards', 'last4', r.id),
    limitCents: user.codec.dec(r.limit_enc, 'cards', 'limit', r.id),
  }));
}
