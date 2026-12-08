// Cálculos de renda fixa (estimativas). Funções puras, sem banco de dados.
// Convenções: valores em centavos; taxas em % a.a.; capitalização por dias corridos (1 + taxa)^(dias/365),
// que equivale à convenção de 252 dias úteis quando a taxa é anual efetiva.
const DAY = 86400000;
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

// Taxas de referência padrão (editáveis pelo usuário). Fontes: Copom 04/11/2026 (Selic), IBGE 12/11/2026 (IPCA 12 meses).
export const DEFAULT_RATES = Object.freeze({ cdi: 13.65, selic: 13.75, ipca: 4.63, updatedAt: '2026-12-08' });

export const KINDS = {
  cdb: { label: 'CDB', tax: 'regressive' }, lci_lca: { label: 'LCI/LCA', tax: 'exempt' },
  tesouro_selic: { label: 'Tesouro Selic', tax: 'regressive' }, tesouro_prefixado: { label: 'Tesouro Prefixado', tax: 'regressive' },
  tesouro_ipca: { label: 'Tesouro IPCA+', tax: 'regressive' }, poupanca: { label: 'Poupança', tax: 'exempt' }, outro: { label: 'Outro (sem cálculo)', tax: 'exempt' },
};
export const FORCED_INDEXER = { poupanca: 'savings', tesouro_selic: 'selic', tesouro_prefixado: 'prefixed', tesouro_ipca: 'ipca_plus', outro: 'manual' };
const pct = (x) => x / 100;

/** Taxa anual efetiva (decimal) do investimento. */
export function annualRate(indexer, rate, rates) {
  switch (indexer) {
    case 'cdi_pct': return pct(rates.cdi) * pct(rate.pct ?? 100);
    case 'prefixed': return pct(rate.annual ?? 0);
    case 'selic': return pct(rates.selic) + pct(rate.spread ?? 0);
    case 'ipca_plus': return (1 + pct(rates.ipca)) * (1 + pct(rate.spread ?? 0)) - 1;
    case 'savings': return rates.selic > 8.5 ? 1.005 ** 12 - 1 : pct(rates.selic) * 0.7;
    default: return 0;
  }
}
export const growth = (annual, days) => (1 + annual) ** (Math.max(0, days) / 365);

/** IR regressivo sobre o rendimento: 22,5% até 180 dias, 20% até 360, 17,5% até 720 e 15% acima. */
export function irRate(kind, days) {
  if (KINDS[kind].tax !== 'regressive') return 0;
  return days <= 180 ? 0.225 : days <= 360 ? 0.2 : days <= 720 ? 0.175 : 0.15;
}
const IOF = [96, 93, 90, 86, 83, 80, 76, 73, 70, 66, 63, 60, 56, 53, 50, 46, 43, 40, 36, 33, 30, 26, 23, 20, 16, 13, 10, 6, 3];
/** IOF regressivo: percentual do rendimento nos primeiros 29 dias. */
export function iofRate(kind, days) {
  if (KINDS[kind].tax !== 'regressive' || days >= 30) return 0;
  return IOF[Math.max(1, days) - 1] / 100;
}
export function taxOnYield(kind, yieldCents, days) {
  const y = Math.max(0, yieldCents); const iof = y * iofRate(kind, days);
  return { iof, ir: (y - iof) * irRate(kind, days) };
}

function takeFifo(lots, need, date, annual, kind) {
  const out = { taken: 0, principal: 0, yield: 0, ir: 0, iof: 0, minDays: Infinity };
  for (const l of lots) {
    if (need <= 0.5) break;
    if (l.principal <= 0) continue;
    const d = daysBetween(l.date, date); const v = l.principal * growth(annual, d);
    if (v <= 0) continue;
    const take = Math.min(v, need); const principalPart = l.principal * (take / v); const yieldPart = take - principalPart;
    const t = taxOnYield(kind, yieldPart, d);
    l.principal -= principalPart; need -= take;
    out.taken += take; out.principal += principalPart; out.yield += yieldPart; out.ir += t.ir; out.iof += t.iof; out.minDays = Math.min(out.minDays, d);
  }
  return out;
}

function replay(kind, annual, movements, asOf) {
  const sorted = movements.filter((m) => m.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'deposit' ? 0 : 1) - (b.kind === 'deposit' ? 0 : 1));
  const lots = []; let deposited = 0, withdrawn = 0;
  for (const m of sorted) {
    if (m.kind === 'deposit') { lots.push({ date: m.date, principal: m.amountCents }); deposited += m.amountCents; }
    else { withdrawn += m.amountCents; takeFifo(lots, m.amountCents, m.date, annual, kind); }
  }
  return { lots, deposited, withdrawn };
}

/** Posição estimada em `asOf`: valor bruto, imposto se resgatar tudo hoje e valor líquido. */
export function valuePosition(inv, movements, rates, asOf) {
  const annual = annualRate(inv.indexer, inv.rate, rates);
  const { lots, deposited, withdrawn } = replay(inv.kind, annual, movements, asOf);
  let gross = 0, tax = 0, principal = 0;
  for (const l of lots) {
    if (l.principal <= 0.5) continue;
    const d = daysBetween(l.date, asOf); const v = l.principal * growth(annual, d);
    gross += v; principal += l.principal; const t = taxOnYield(inv.kind, v - l.principal, d); tax += t.ir + t.iof;
  }
  const r = Math.round;
  return { grossCents: r(gross), taxCents: r(tax), netCents: r(gross - tax), principalCents: r(principal), yieldCents: r(gross - principal), depositedCents: deposited, withdrawnCents: withdrawn };
}

/** Quanto sobra, de imposto e de líquido, ao resgatar `amountCents` (bruto) na data informada. */
export function previewWithdraw(inv, movements, rates, date, amountCents) {
  const annual = annualRate(inv.indexer, inv.rate, rates);
  const { lots } = replay(inv.kind, annual, movements, date);
  const available = lots.reduce((s, l) => s + l.principal * growth(annual, daysBetween(l.date, date)), 0);
  const w = takeFifo(lots, amountCents, date, annual, inv.kind); const r = Math.round;
  return { availableCents: r(available), shortCents: Math.max(0, r(amountCents - w.taken)), grossCents: r(w.taken), principalCents: r(w.principal), yieldCents: r(w.yield),
    irCents: r(w.ir), iofCents: r(w.iof), taxCents: r(w.ir + w.iof), netCents: r(w.taken - w.ir - w.iof), minDays: Number.isFinite(w.minDays) ? w.minDays : 0 };
}

/** Simulação: valor inicial + um aporte por mês (do 2º mês em diante), tudo resgatado no fim do prazo. */
export function simulate({ kind, indexer, rate, initialCents, monthlyCents, months }, rates) {
  const annual = annualRate(indexer, rate, rates); const dayOf = (m) => Math.round((m * 365) / 12);
  const lots = [{ m: 0, p: initialCents }]; for (let i = 1; i < months; i++) if (monthlyCents > 0) lots.push({ m: i, p: monthlyCents });
  const at = (t) => { let gross = 0, ir = 0, iof = 0, invested = 0;
    for (const l of lots) { if (l.m > t) continue; const d = dayOf(t) - dayOf(l.m); const v = l.p * growth(annual, d); const x = taxOnYield(kind, v - l.p, d); gross += v; ir += x.ir; iof += x.iof; invested += l.p; }
    return { gross, ir, iof, invested }; };
  const series = []; for (let t = 0; t <= months; t++) { const s = at(t); series.push({ month: t, grossCents: Math.round(s.gross), netCents: Math.round(s.gross - s.ir - s.iof), investedCents: s.invested }); }
  const e = at(months); const r = Math.round; const days = dayOf(months);
  const net = e.gross - e.ir - e.iof;
  return { months, annualRatePct: annual * 100, investedCents: e.invested, grossCents: r(e.gross), irCents: r(e.ir), iofCents: r(e.iof), taxCents: r(e.ir + e.iof), netCents: r(net),
    yieldNetCents: r(net - e.invested), netAnnualPct: monthlyCents > 0 || e.invested <= 0 || days <= 0 ? null : ((net / e.invested) ** (365 / days) - 1) * 100, series };
}
