import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { id } from '../services/store.js';
import { badRequest, notFound } from '../utils/errors.js';
import { computePlan } from '../services/budget.js';

const itemSchema = z.object({ name: z.string().trim().min(1, 'Dê um nome ao item.').max(60), amountCents: z.number().int().min(0).max(1_000_000_000_000) });
const groupSchema = z.object({
  name: z.string().trim().min(1, 'Informe o nome da categoria.').max(60),
  kind: z.enum(['expense', 'saving']).default('expense'), mode: z.enum(['amount', 'percent']).default('amount'),
  value: z.number().min(0).max(1_000_000_000_000).default(0), items: z.array(itemSchema).max(50).default([]),
}).refine((g) => g.items.length > 0 || g.mode === 'percent' || Number.isInteger(g.value), { message: 'Informe o valor em reais, com centavos.', path: ['value'] })
  .refine((g) => g.items.length > 0 || g.mode === 'amount' || g.value <= 100, { message: 'A porcentagem vai de 0 a 100.', path: ['value'] });

export function budgetRoutes(db) {
  const r = Router();
  const incomeOf = (req) => { const row = db.prepare('SELECT income_enc FROM budget_plans WHERE user_id = ?').get(req.user.id); return row ? req.user.codec.dec(row.income_enc, 'budget_plans', 'income', req.user.id) : 0; };
  const toGroup = (row, c) => ({ id: row.id, position: row.position, kind: row.kind, mode: row.mode, name: c.dec(row.name_enc, 'budget_groups', 'name', row.id),
    value: c.dec(row.value_enc, 'budget_groups', 'value', row.id), items: c.dec(row.items_enc, 'budget_groups', 'items', row.id) ?? [] });
  const groupsOf = (req) => db.prepare('SELECT * FROM budget_groups WHERE user_id = ? ORDER BY position, created_at').all(req.user.id).map((g) => toGroup(g, req.user.codec));
  const owned = (req, gid) => { const row = db.prepare('SELECT * FROM budget_groups WHERE id = ? AND user_id = ?').get(gid, req.user.id); if (!row) throw notFound('Categoria não encontrada.'); return row; };
  const normalized = (b) => { const hasItems = b.items.length > 0; const value = hasItems ? b.items.reduce((s, i) => s + i.amountCents, 0) : b.mode === 'percent' ? Math.round(b.value * 100) / 100 : b.value;
    return { mode: hasItems ? 'amount' : b.mode, value, items: hasItems ? b.items : null }; };
  const sendPlan = (req, res) => { const income = incomeOf(req); const groups = groupsOf(req); res.json({ incomeCents: income, hasPlan: income > 0 || groups.length > 0, ...computePlan(income, groups) }); };

  r.get('/', sendPlan);
  r.put('/income', validate(z.object({ incomeCents: z.number().int().min(0).max(1_000_000_000_000) })), (req, res) => {
    db.prepare(`INSERT INTO budget_plans (user_id, income_enc) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET income_enc = excluded.income_enc, updated_at = datetime('now')`)
      .run(req.user.id, req.user.codec.enc(req.valid.body.incomeCents, 'budget_plans', 'income', req.user.id));
    sendPlan(req, res);
  });
  r.post('/groups', validate(groupSchema), (req, res) => {
    const b = req.valid.body; const n = normalized(b); const gid = id(); const c = req.user.codec;
    const pos = (db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM budget_groups WHERE user_id = ?').get(req.user.id).p) + 1;
    db.prepare('INSERT INTO budget_groups (id, user_id, position, kind, mode, name_enc, value_enc, items_enc) VALUES (?,?,?,?,?,?,?,?)')
      .run(gid, req.user.id, pos, b.kind, n.mode, c.enc(b.name, 'budget_groups', 'name', gid), c.enc(n.value, 'budget_groups', 'value', gid), c.enc(n.items, 'budget_groups', 'items', gid));
    res.status(201); sendPlan(req, res);
  });
  r.put('/groups/:id', validate(groupSchema), (req, res) => {
    const row = owned(req, req.params.id); const b = req.valid.body; const n = normalized(b); const c = req.user.codec;
    db.prepare('UPDATE budget_groups SET kind = ?, mode = ?, name_enc = ?, value_enc = ?, items_enc = ? WHERE id = ?')
      .run(b.kind, n.mode, c.enc(b.name, 'budget_groups', 'name', row.id), c.enc(n.value, 'budget_groups', 'value', row.id), c.enc(n.items, 'budget_groups', 'items', row.id), row.id);
    sendPlan(req, res);
  });
  r.delete('/groups/:id', (req, res) => { const row = owned(req, req.params.id); db.prepare('DELETE FROM budget_groups WHERE id = ?').run(row.id); sendPlan(req, res); });
  r.post('/groups/:id/move', validate(z.object({ direction: z.enum(['up', 'down']) })), (req, res) => {
    const row = owned(req, req.params.id); const up = req.valid.body.direction === 'up';
    const other = db.prepare(`SELECT * FROM budget_groups WHERE user_id = ? AND position ${up ? '<' : '>'} ? ORDER BY position ${up ? 'DESC' : 'ASC'} LIMIT 1`).get(req.user.id, row.position);
    if (other) db.transaction(() => { db.prepare('UPDATE budget_groups SET position = ? WHERE id = ?').run(other.position, row.id); db.prepare('UPDATE budget_groups SET position = ? WHERE id = ?').run(row.position, other.id); })();
    sendPlan(req, res);
  });
  /** Modelo de exemplo para editar. Só entra em um plano vazio. */
  r.post('/example', (req, res) => {
    if (incomeOf(req) > 0 || groupsOf(req).length) throw badRequest('Você já tem um plano. Apague as categorias antes de carregar o exemplo.');
    const c = req.user.codec; const ins = db.prepare('INSERT INTO budget_groups (id, user_id, position, kind, mode, name_enc, value_enc, items_enc) VALUES (?,?,?,?,?,?,?,?)');
    const sample = [['Gastos fixos', 'expense', 'amount', 120000, [{ name: 'Aluguel', amountCents: 90000 }, { name: 'Internet', amountCents: 10000 }, { name: 'Academia', amountCents: 20000 }]],
      ['Alimentação', 'expense', 'amount', 60000, null], ['Guardar', 'saving', 'percent', 15, null], ['Lazer, transporte e outros', 'expense', 'amount', 75000, null]];
    db.transaction(() => {
      db.prepare('INSERT INTO budget_plans (user_id, income_enc) VALUES (?,?)').run(req.user.id, c.enc(300000, 'budget_plans', 'income', req.user.id));
      sample.forEach(([name, kind, mode, value, items], i) => { const gid = id(); const v = items ? items.reduce((s, x) => s + x.amountCents, 0) : value;
        ins.run(gid, req.user.id, i + 1, kind, mode, c.enc(name, 'budget_groups', 'name', gid), c.enc(v, 'budget_groups', 'value', gid), c.enc(items, 'budget_groups', 'items', gid)); });
    })();
    res.status(201); sendPlan(req, res);
  });
  return r;
}
