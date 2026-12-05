const pad = (n) => String(n).padStart(2, '0');
export const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parse = (s) => new Date(`${s}T00:00:00Z`);
export const today = () => { const n = new Date(); return fmt(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()))); };
export const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
/** Soma meses mantendo o dia, limitado ao último dia do mês de destino (31/01 + 1 mês = 28/02). */
export const addMonths = (s, n) => {
  const d = parse(s); const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return fmt(t);
};
export const monthStart = (s) => `${s.slice(0, 7)}-01`;
export const monthEnd = (s) => { const d = parse(monthStart(s)); return fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))); };
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
export const clampDay = (ym, day) => { const last = parse(monthEnd(`${ym}-01`)).getUTCDate(); return `${ym}-${pad(Math.min(day, last))}`; };
/** Segunda-feira da semana de `s`. */
export const weekStart = (s) => { const d = parse(s); const dow = (d.getUTCDay() + 6) % 7; return addDays(s, -dow); };
