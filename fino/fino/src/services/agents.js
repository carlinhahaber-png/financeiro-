import { z } from 'zod';
import { id, loadTx } from './store.js';
import { today, addDays, weekStart, monthStart, monthEnd, addMonths } from '../utils/dates.js';

export const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const sum = (a) => a.reduce((s, x) => s + x, 0);
const spent = (txs) => -sum(txs.filter((t) => t.amountCents < 0).map((t) => t.amountCents));

export const customConfig = z.discriminatedUnion('metric', [
  z.object({ metric: z.literal('tx_above'), valueCents: z.number().int().positive() }),
  z.object({ metric: z.literal('category_month_above'), valueCents: z.number().int().positive(), categoryId: z.string() }),
  z.object({ metric: z.literal('merchant_contains'), text: z.string().trim().min(2).max(60) }),
]);

export const BUILTINS = [
  { kind: 'duplicate_charges', name: 'Vigia de cobranças', config: {}, blurb: 'Avisa de cobranças repetidas no mesmo dia ou em dias seguidos.' },
  { kind: 'daily_spend', name: 'Alerta do dia', config: { limitCents: 10000 }, blurb: 'Avisa quando o gasto do dia passa do limite que você definiu.' },
  { kind: 'weekly_summary', name: 'Resumo da semana', config: {}, blurb: 'Um resumo curto dos seus gastos, toda semana.' },
  { kind: 'monthly_summary', name: 'Resumo do mês', config: {}, blurb: 'Compara o último mês fechado com o anterior.' },
];

export function ensureDefaultAgents(db, user) {
  const ins = db.prepare('INSERT INTO agents (id, user_id, kind, name, enabled, config_enc) VALUES (?,?,?,?,?,?)');
  for (const b of BUILTINS) {
    const aid = id();
    ins.run(aid, user.id, b.kind, b.name, 1, user.codec.enc(b.config, 'agents', 'config', aid));
  }
}

function notify(db, user, agent, dedupeKey, title, body) {
  const nid = id();
  const r = db.prepare(`INSERT OR IGNORE INTO notifications (id, user_id, agent_id, dedupe_key, title_enc, body_enc) VALUES (?,?,?,?,?,?)`)
    .run(nid, user.id, agent.id, dedupeKey, user.codec.enc(title, 'notifications', 'title', nid), user.codec.enc(body, 'notifications', 'body', nid));
  return r.changes > 0;
}

/** Executa os agentes ativos. Idempotente: a chave de deduplicação impede avisos repetidos. */
export function runAgents(db, user) {
  const now = today();
  const rows = db.prepare('SELECT * FROM agents WHERE user_id = ? AND enabled = 1').all(user.id);
  if (!rows.length) return 0;
  const recent = loadTx(db, user, { from: addMonths(now, -2), to: now }).filter((t) => !t.ownerId);
  let created = 0;
  for (const row of rows) {
    const cfg = user.codec.dec(row.config_enc, 'agents', 'config', row.id);
    const agent = { id: row.id };
    const hit = (...a) => { if (notify(db, user, agent, ...a)) created++; };

    if (row.kind === 'duplicate_charges') {
      const exp = recent.filter((t) => t.amountCents < 0 && !t.installment && t.date >= addDays(now, -30));
      for (const t of exp) {
        const twin = exp.find((o) => o.id !== t.id && o.merchantKey === t.merchantKey && o.amountCents === t.amountCents
          && Math.abs((Date.parse(o.date) - Date.parse(t.date)) / 86400000) <= 1);
        if (twin) {
          const key = `dup:${[t.id, twin.id].sort().join('+')}`;
          hit(key, 'Possível cobrança duplicada', `${t.merchant} cobrou ${brl(-t.amountCents)} duas vezes em ${twin.date === t.date ? 'um mesmo dia' : 'dias seguidos'} (${t.date}). Vale conferir com o estabelecimento.`);
        }
      }
    } else if (row.kind === 'daily_spend') {
      const day = spent(recent.filter((t) => t.date === now));
      if (day > cfg.limitCents) hit(`daily:${now}`, 'Gasto do dia acima do limite', `Hoje você já gastou ${brl(day)}. Seu limite diário é ${brl(cfg.limitCents)}.`);
    } else if (row.kind === 'weekly_summary') {
      const start = addDays(weekStart(now), -7), end = addDays(weekStart(now), -1);
      const week = recent.filter((t) => t.date >= start && t.date <= end);
      if (week.length) {
        const top = [...week.filter((t) => t.amountCents < 0)].sort((a, b) => a.amountCents - b.amountCents)[0];
        hit(`week:${start}`, 'Resumo da semana', `De ${start} a ${end} você gastou ${brl(spent(week))}.${top ? ` O maior gasto foi ${top.merchant}, ${brl(-top.amountCents)}.` : ''}`);
      }
    } else if (row.kind === 'monthly_summary') {
      const prev = addMonths(now, -1), prev2 = addMonths(now, -2);
      const a = spent(recent.filter((t) => t.date.startsWith(prev.slice(0, 7))));
      const b = spent(recent.filter((t) => t.date.startsWith(prev2.slice(0, 7))));
      if (a) {
        const diff = b ? Math.round(((a - b) / b) * 100) : null;
        hit(`month:${prev.slice(0, 7)}`, 'Resumo do mês', `Em ${prev.slice(0, 7)} você gastou ${brl(a)}${diff === null ? '' : `, ${Math.abs(diff)}% ${diff >= 0 ? 'a mais' : 'a menos'} que no mês anterior`}.`);
      }
    } else if (row.kind === 'custom') {
      const c = cfg.rule;
      const month = now.slice(0, 7);
      if (c.metric === 'tx_above') {
        for (const t of recent.filter((t) => t.amountCents < 0 && -t.amountCents >= c.valueCents && t.date >= addDays(now, -7)))
          hit(`custom:${row.id}:${t.id}`, row.name, `${t.merchant}: ${brl(-t.amountCents)} em ${t.date}, acima de ${brl(c.valueCents)}.`);
      } else if (c.metric === 'category_month_above') {
        const total = spent(recent.filter((t) => t.categoryId === c.categoryId && t.date.startsWith(month)));
        if (total >= c.valueCents) hit(`custom:${row.id}:${month}`, row.name, `Esta categoria já soma ${brl(total)} em ${month}, acima de ${brl(c.valueCents)}.`);
      } else if (c.metric === 'merchant_contains') {
        const needle = c.text.toLowerCase();
        for (const t of recent.filter((t) => t.date >= addDays(now, -7) && t.merchant.toLowerCase().includes(needle)))
          hit(`custom:${row.id}:${t.id}`, row.name, `Nova movimentação em ${t.merchant}: ${brl(Math.abs(t.amountCents))} em ${t.date}.`);
      }
    }
  }
  return created;
}
