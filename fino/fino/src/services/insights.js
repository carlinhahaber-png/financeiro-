import { loadTx, loadCategories, loadAccounts, loadCards } from './store.js';
import { today, addMonths, monthStart, monthEnd, daysBetween, addDays, clampDay } from '../utils/dates.js';

const sum = (a) => a.reduce((s, x) => s + x, 0);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function overview(db, user) {
  const now = today();
  const cats = new Map(loadCategories(db, user.id).map((c) => [c.id, c]));
  const from = monthStart(addMonths(now, -5));
  // Compras de outras pessoas no seu cartão não entram nos seus gastos (só na fatura do cartão).
  const txs = loadTx(db, user, { from, to: now }).filter((t) => !t.ownerId);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(now, i - 5).slice(0, 7));
  const series = months.map((m) => {
    const t = txs.filter((x) => x.date.startsWith(m));
    return { month: m, incomeCents: sum(t.filter((x) => x.amountCents > 0).map((x) => x.amountCents)),
      expenseCents: -sum(t.filter((x) => x.amountCents < 0).map((x) => x.amountCents)) };
  });
  const cur = txs.filter((x) => x.date.startsWith(now.slice(0, 7)) && x.amountCents < 0);
  const byCat = new Map(); const byMerchant = new Map();
  for (const t of cur) {
    byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) - t.amountCents);
    byMerchant.set(t.merchant, (byMerchant.get(t.merchant) ?? 0) - t.amountCents);
  }
  const accounts = loadAccounts(db, user);
  const balanceNow = sum(accounts.filter((a) => a.kind !== 'credit_card').map((a) => a.balanceCents));
  // Saldo ao fim de cada mês = saldo atual menos o líquido (entradas - gastos) dos meses seguintes.
  const balanceSeries = series.map((_, i) => balanceNow - sum(series.slice(i + 1).map((m) => m.incomeCents - m.expenseCents)));
  // Contexto justo: o mês corrente parcial é comparado ao mesmo trecho do mês anterior (dia 1 até hoje).
  const prevYm = addMonths(now, -1).slice(0, 7), dayN = now.slice(8, 10);
  const previousToDateCents = -sum(txs.filter((x) => x.amountCents < 0 && x.date.startsWith(prevYm) && x.date.slice(8, 10) <= dayN).map((x) => x.amountCents));
  const weekly = [0, 0, 0, 0];
  for (const t of cur) weekly[Math.min(3, Math.floor((Number(t.date.slice(8, 10)) - 1) / 7))] -= t.amountCents;
  return {
    balanceSeries, weekly, previousToDateCents,
    month: now.slice(0, 7), series,
    byCategory: [...byCat].map(([cid, cents]) => ({ categoryId: cid, name: cats.get(cid)?.name ?? 'Sem categoria',
      color: cats.get(cid)?.color ?? '#6B7280', cents })).sort((a, b) => b.cents - a.cents),
    topMerchants: [...byMerchant].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents).slice(0, 5),
    balanceCents: sum(accounts.filter((a) => a.kind !== 'credit_card').map((a) => a.balanceCents)),
    monthExpenseCents: series.at(-1).expenseCents, monthIncomeCents: series.at(-1).incomeCents,
    previousExpenseCents: series.at(-2).expenseCents,
  };
}

/** Assinatura = mesmo estabelecimento, ≥3 cobranças, ~mensais e de valor parecido. */
export function subscriptions(db, user) {
  const now = today();
  const txs = loadTx(db, user, { from: addMonths(now, -8), to: now }).filter((t) => t.amountCents < 0 && !t.installment);
  const groups = new Map();
  for (const t of txs) groups.set(t.merchantKey, [...(groups.get(t.merchantKey) ?? []), t]);
  const out = [];
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = sorted.slice(1).map((t, i) => daysBetween(sorted[i].date, t.date));
    const amounts = sorted.map((t) => -t.amountCents);
    const m = median(amounts);
    const monthly = median(gaps) >= 26 && median(gaps) <= 35 && amounts.every((a) => Math.abs(a - m) / m <= 0.2);
    if (!monthly) continue;
    const last = sorted.at(-1);
    out.push({ merchant: last.merchant, amountCents: Math.round(m), lastDate: last.date,
      nextDate: addMonths(last.date, 1), charges: sorted.length, yearlyCents: Math.round(m * 12) });
  }
  return out.sort((a, b) => b.amountCents - a.amountCents);
}

export function installments(db, user) {
  const now = today();
  const groups = new Map();
  for (const t of loadTx(db, user).filter((x) => x.installment)) {
    groups.set(t.installment.group, [...(groups.get(t.installment.group) ?? []), t]);
  }
  const out = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => a.installment.no - b.installment.no);
    const paid = sorted.filter((t) => t.date <= now);
    const open = sorted.filter((t) => t.date > now);
    out.push({ group: sorted[0].installment.group, description: sorted[0].description, merchant: sorted[0].merchant,
      total: sorted[0].installment.total, paid: paid.length, installmentCents: -sorted[1 % sorted.length].amountCents,
      totalCents: -sum(sorted.map((t) => t.amountCents)), remainingCents: -sum(open.map((t) => t.amountCents)),
      nextDate: open[0]?.date ?? null, done: open.length === 0 });
  }
  return out.sort((a, b) => Number(a.done) - Number(b.done) || (a.nextDate ?? '').localeCompare(b.nextDate ?? ''));
}

/** Fatura aberta: do dia seguinte ao último fechamento até hoje. */
function cycle(now, closingDay) {
  const ym = now.slice(0, 7);
  const closeThis = clampDay(ym, closingDay);
  const closeLast = clampDay(addMonths(`${ym}-01`, -1).slice(0, 7), closingDay);
  const closeNext = clampDay(addMonths(`${ym}-01`, 1).slice(0, 7), closingDay);
  return now > closeThis ? { start: addDays(closeThis, 1), end: closeNext } : { start: addDays(closeLast, 1), end: closeThis };
}

export function cards(db, user) {
  const now = today();
  const txs = loadTx(db, user); // uma leitura só para todos os cartões
  const total = (list) => -sum(list.map((t) => t.amountCents));
  return loadCards(db, user).map((c) => {
    if (c.kind === 'debit') return { ...c, invoiceCents: 0, ownInvoiceCents: 0, othersInvoiceCents: 0, futureCents: 0, availableCents: 0, dueDate: null };
    const { start, end } = cycle(now, c.closingDay);
    const all = txs.filter((t) => t.cardId === c.id && t.amountCents < 0);
    const open = all.filter((t) => t.date >= start && t.date <= end);
    const invoice = total(open), own = total(open.filter((t) => !t.ownerId));
    const future = total(all.filter((t) => t.date > end));
    const dueMonth = clampDay(addMonths(`${end.slice(0, 7)}-01`, c.dueDay <= c.closingDay ? 1 : 0).slice(0, 7), c.dueDay);
    // invoiceCents = o que você paga ao banco (tudo); ownInvoiceCents = só as suas compras; othersInvoiceCents = compras de outras pessoas
    return { ...c, cycleStart: start, cycleEnd: end, dueDate: dueMonth, invoiceCents: invoice, ownInvoiceCents: own, othersInvoiceCents: invoice - own, futureCents: future,
      availableCents: c.limitCents - invoice - future };
  });
}
