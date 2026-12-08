import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { id, loadAccounts, adjustAccountBalance } from '../services/store.js';
import { badRequest, notFound } from '../utils/errors.js';
import { today } from '../utils/dates.js';
import { brl } from '../services/agents.js';
import * as calc from '../services/invest-calc.js';

const KIND_KEYS = Object.keys(calc.KINDS);
const INDEXERS = ['cdi_pct', 'prefixed', 'selic', 'ipca_plus', 'savings', 'manual'];
const rateSchema = z.object({ pct: z.number().min(0).max(1000).optional(), annual: z.number().min(-50).max(1000).optional(), spread: z.number().min(-50).max(1000).optional() });
const productSchema = z.object({ kind: z.enum(KIND_KEYS), indexer: z.enum(INDEXERS).default('manual'), rate: rateSchema.default({}) });
const createSchema = productSchema.extend({ name: z.string().trim().min(1, 'Informe o nome.').max(80), institution: z.string().trim().max(80).nullish(), maturity: z.iso.date().nullish() });
const movementSchema = z.object({ kind: z.enum(['deposit', 'withdraw']), amountCents: z.number().int().min(1).max(1_000_000_000_000), date: z.iso.date(), accountId: z.string().nullish(), note: z.string().trim().max(200).nullish() });
const simSchema = productSchema.extend({ initialCents: z.number().int().min(0).max(1_000_000_000_000), monthlyCents: z.number().int().min(0).max(1_000_000_000_000), months: z.number().int().min(1).max(600) })
  .refine((v) => v.initialCents + v.monthlyCents > 0, { message: 'Informe o valor inicial ou o aporte mensal.', path: ['initialCents'] });
const ratesSchema = z.object({ cdi: z.number().min(0).max(100), selic: z.number().min(0).max(100), ipca: z.number().min(-10).max(100) });
const br = (iso) => iso.split('-').reverse().join('/');

/** Garante taxa coerente com o indexador (poupança e Tesouro têm indexador fixo). */
function normalize({ kind, indexer, rate }) {
  const idx = calc.FORCED_INDEXER[kind] ?? indexer;
  const need = { cdi_pct: ['pct', 'Informe a porcentagem do CDI, como 110.'], prefixed: ['annual', 'Informe a taxa anual, como 12,5.'], ipca_plus: ['spread', 'Informe a taxa que soma ao IPCA, como 6,5.'] }[idx];
  if (need && rate[need[0]] === undefined) throw badRequest(need[1], [{ field: 'rate', message: need[1] }]);
  const clean = idx === 'cdi_pct' ? { pct: rate.pct } : idx === 'prefixed' ? { annual: rate.annual } : idx === 'selic' || idx === 'ipca_plus' ? { spread: rate.spread ?? 0 } : {};
  return { kind, indexer: idx, rate: clean };
}

export function investmentRoutes(db) {
  const r = Router();
  const ratesOf = (userId) => { const row = db.prepare('SELECT * FROM invest_rates WHERE user_id = ?').get(userId);
    return row ? { cdi: row.cdi, selic: row.selic, ipca: row.ipca, updatedAt: row.updated_at.slice(0, 10), custom: true } : { ...calc.DEFAULT_RATES, custom: false }; };
  const toInv = (row, c) => ({ id: row.id, kind: row.kind, indexer: row.indexer, maturity: row.maturity, name: c.dec(row.name_enc, 'investments', 'name', row.id),
    institution: c.dec(row.institution_enc, 'investments', 'institution', row.id) ?? '', rate: c.dec(row.rate_enc, 'investments', 'rate', row.id) });
  const toMov = (row, c) => ({ id: row.id, investmentId: row.investment_id, kind: row.kind, date: row.occurred_on, accountId: row.account_id,
    amountCents: c.dec(row.amount_enc, 'investment_movements', 'amount', row.id), note: c.dec(row.note_enc, 'investment_movements', 'note', row.id) ?? '',
    accountDeltaCents: c.dec(row.account_delta_enc, 'investment_movements', 'delta', row.id) ?? 0 });
  const invOf = (req, iid) => { const row = db.prepare('SELECT * FROM investments WHERE id = ? AND user_id = ?').get(iid, req.user.id); if (!row) throw notFound('Investimento não encontrado.'); return toInv(row, req.user.codec); };
  const movsOf = (req, iid) => db.prepare('SELECT * FROM investment_movements WHERE investment_id = ? AND user_id = ?').all(iid, req.user.id).map((m) => toMov(m, req.user.codec));

  r.get('/rates', (req, res) => res.json(ratesOf(req.user.id)));
  r.put('/rates', validate(ratesSchema), (req, res) => {
    const b = req.valid.body;
    db.prepare(`INSERT INTO invest_rates (user_id, cdi, selic, ipca) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET cdi = excluded.cdi, selic = excluded.selic, ipca = excluded.ipca, updated_at = datetime('now')`).run(req.user.id, b.cdi, b.selic, b.ipca);
    res.json(ratesOf(req.user.id));
  });

  r.get('/', (req, res) => {
    const rates = ratesOf(req.user.id); const t = today();
    const list = db.prepare('SELECT * FROM investments WHERE user_id = ? ORDER BY created_at').all(req.user.id).map((row) => {
      const inv = toInv(row, req.user.codec); return { ...inv, kindLabel: calc.KINDS[inv.kind].label, position: calc.valuePosition(inv, movsOf(req, inv.id), rates, t) }; });
    const sum = (k) => list.reduce((s, i) => s + i.position[k], 0);
    res.json({ rates, investments: list, totals: { grossCents: sum('grossCents'), taxCents: sum('taxCents'), netCents: sum('netCents'), principalCents: sum('principalCents'), yieldNetCents: sum('netCents') - sum('principalCents') } });
  });
  r.post('/', validate(createSchema), (req, res) => {
    const b = req.valid.body; const p = normalize(b); const iid = id(); const c = req.user.codec;
    db.prepare('INSERT INTO investments (id, user_id, kind, indexer, name_enc, institution_enc, rate_enc, maturity) VALUES (?,?,?,?,?,?,?,?)')
      .run(iid, req.user.id, p.kind, p.indexer, c.enc(b.name, 'investments', 'name', iid), c.enc(b.institution || null, 'investments', 'institution', iid), c.enc(p.rate, 'investments', 'rate', iid), b.maturity ?? null);
    res.status(201).json({ id: iid });
  });
  r.delete('/:id', (req, res) => {
    const inv = invOf(req, req.params.id);
    db.transaction(() => { for (const m of movsOf(req, inv.id)) if (m.accountId && m.accountDeltaCents) adjustAccountBalance(db, req.user, m.accountId, -m.accountDeltaCents);
      db.prepare('DELETE FROM investments WHERE id = ?').run(inv.id); })();
    res.status(204).end();
  });

  /** Calcula o efeito de uma aplicação/resgate sem gravar nada. */
  function evaluate(req, inv, b) {
    const t = today(); if (b.date > t) throw badRequest('A data não pode ser no futuro. Registre a operação quando ela acontecer.');
    const rates = ratesOf(req.user.id); const movs = movsOf(req, inv.id); const warnings = []; let accountDelta = 0; let detail;
    if (b.kind === 'deposit') {
      if (inv.maturity && inv.maturity < b.date) warnings.push(`Este investimento venceu em ${br(inv.maturity)}. Confira se a aplicação não é de outro produto.`);
      accountDelta = -b.amountCents; detail = { grossCents: b.amountCents, irCents: 0, iofCents: 0, taxCents: 0, netCents: b.amountCents };
    } else {
      const w = calc.previewWithdraw(inv, movs, rates, b.date, b.amountCents);
      if (w.shortCents > 0) throw badRequest(`O valor passa do saldo estimado do investimento nessa data (${brl(w.availableCents)}).`);
      if (w.iofCents > 0) warnings.push('Resgate com menos de 30 dias paga IOF sobre o rendimento.');
      if (inv.kind === 'lci_lca' && inv.maturity && inv.maturity > b.date) warnings.push('LCI e LCA costumam só permitir resgate no vencimento. Confira as regras do seu título.');
      if ((inv.kind === 'tesouro_prefixado' || inv.kind === 'tesouro_ipca') && inv.maturity && inv.maturity > b.date) warnings.push('No Tesouro Prefixado e no IPCA+, resgatar antes do vencimento pode render menos (ou mais) que o calculado, porque o preço varia. O Fino não calcula essa variação.');
      if (inv.kind === 'cdb' && inv.maturity && inv.maturity > b.date) warnings.push('Confira com o banco se este CDB tem liquidez antes do vencimento.');
      accountDelta = w.netCents; detail = w;
    }
    let account = null;
    if (b.accountId) {
      const a = loadAccounts(db, req.user).find((x) => x.id === b.accountId && (x.kind === 'checking' || x.kind === 'savings'));
      if (!a) throw badRequest('Escolha uma conta corrente ou poupança.'); account = { id: a.id, name: a.name, beforeCents: a.balanceCents, afterCents: a.balanceCents + accountDelta };
    } else accountDelta = 0;
    const after = calc.valuePosition(inv, [...movs, { kind: b.kind, date: b.date, amountCents: b.amountCents }], rates, t);
    return { summary: { investment: inv.name, kindLabel: calc.KINDS[inv.kind].label, kind: b.kind, date: b.date, ...detail, account, balanceAfterCents: after.grossCents, warnings }, accountDelta };
  }
  r.post('/:id/preview', validate(movementSchema), (req, res) => res.json(evaluate(req, invOf(req, req.params.id), req.valid.body).summary));
  r.post('/:id/movements', validate(movementSchema), (req, res) => {
    const inv = invOf(req, req.params.id); const b = req.valid.body; const { summary, accountDelta } = evaluate(req, inv, b); const mid = id(); const c = req.user.codec;
    db.transaction(() => {
      db.prepare('INSERT INTO investment_movements (id, user_id, investment_id, kind, occurred_on, amount_enc, note_enc, account_id, account_delta_enc) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(mid, req.user.id, inv.id, b.kind, b.date, c.enc(b.amountCents, 'investment_movements', 'amount', mid), c.enc(b.note || null, 'investment_movements', 'note', mid), b.accountId ?? null, c.enc(accountDelta || null, 'investment_movements', 'delta', mid));
      if (b.accountId && accountDelta) adjustAccountBalance(db, req.user, b.accountId, accountDelta);
    })();
    res.status(201).json({ id: mid, summary });
  });
  r.get('/movements/all', (req, res) => {
    const names = new Map(db.prepare('SELECT * FROM investments WHERE user_id = ?').all(req.user.id).map((row) => [row.id, toInv(row, req.user.codec)]));
    const accs = new Map(loadAccounts(db, req.user).map((a) => [a.id, a.name]));
    const rows = db.prepare('SELECT * FROM investment_movements WHERE user_id = ? ORDER BY occurred_on DESC, created_at DESC, rowid DESC LIMIT 500').all(req.user.id).map((m) => toMov(m, req.user.codec));
    res.json({ movements: rows.map((m) => ({ ...m, investment: names.get(m.investmentId)?.name ?? '', kindLabel: calc.KINDS[names.get(m.investmentId)?.kind]?.label ?? '', accountName: accs.get(m.accountId) ?? '' })) });
  });
  r.delete('/movements/:mid', (req, res) => {
    const row = db.prepare('SELECT * FROM investment_movements WHERE id = ? AND user_id = ?').get(req.params.mid, req.user.id); if (!row) throw notFound();
    const m = toMov(row, req.user.codec);
    db.transaction(() => { if (m.accountId && m.accountDeltaCents) adjustAccountBalance(db, req.user, m.accountId, -m.accountDeltaCents); db.prepare('DELETE FROM investment_movements WHERE id = ?').run(m.id); })();
    res.status(204).end();
  });

  r.post('/simulate', validate(simSchema), (req, res) => {
    const b = req.valid.body; const p = normalize(b); const rates = ratesOf(req.user.id);
    const input = { ...p, initialCents: b.initialCents, monthlyCents: b.monthlyCents, months: b.months };
    const bench = [{ label: 'Poupança', kind: 'poupanca', indexer: 'savings', rate: {} }, { label: 'CDB 100% do CDI', kind: 'cdb', indexer: 'cdi_pct', rate: { pct: 100 } }]
      .filter((x) => !(x.kind === p.kind && x.indexer === p.indexer && JSON.stringify(x.rate) === JSON.stringify(p.rate)))
      .map((x) => { const s = calc.simulate({ ...input, ...x }, rates); return { label: x.label, netCents: s.netCents, yieldNetCents: s.yieldNetCents, taxCents: s.taxCents }; });
    res.json({ rates, result: calc.simulate(input, rates), benchmarks: bench });
  });
  return r;
}
