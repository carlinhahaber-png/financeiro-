// Cálculos do plano do mês. Funções puras: valor em centavos, proporção em % da renda (2 casas).
const sum = (a) => a.reduce((s, x) => s + x, 0);
const pct2 = (n) => Math.round(n * 100) / 100;

export function computePlan(incomeCents, groups) {
  const rows = groups.map((g) => {
    const items = g.items ?? [];
    const hasItems = items.length > 0;
    const valueCents = hasItems ? sum(items.map((i) => i.amountCents)) : g.mode === 'percent' ? Math.round((incomeCents * g.value) / 100) : Math.round(g.value);
    return { ...g, items, mode: hasItems ? 'amount' : g.mode, valueCents, percentOfIncome: incomeCents > 0 ? pct2((valueCents / incomeCents) * 100) : 0 };
  });
  const planned = sum(rows.map((r) => r.valueCents)); const saving = sum(rows.filter((r) => r.kind === 'saving').map((r) => r.valueCents));
  const of = (c) => (incomeCents > 0 ? pct2((c / incomeCents) * 100) : 0);
  return { rows, totals: { plannedCents: planned, plannedPercent: of(planned), savingCents: saving, savingPercent: of(saving), remainingCents: incomeCents - planned, remainingPercent: of(incomeCents - planned) } };
}
