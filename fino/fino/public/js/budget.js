// Aba "Meu mês": plano mensal único (vale para todos os meses). Não altera transações.
import { api } from './api.js';
import { h, I, brl, parseMoney, toast, formDialog, confirmDialog } from './ui.js';

const COLORS = ['#997953', '#213a56', '#2c5f9e', '#1f7a4d', '#8a5a00', '#7c8cf8', '#e86a8a', '#14b8a6'];
const bad = (field, message) => { const e = new Error(message); e.details = [{ field, message }]; throw e; };
const sel = (name, label, options, extra = {}) => ({ name, label, type: 'select', options, ...extra });
const pct = (n) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const num2 = (c) => (c / 100).toFixed(2).replace('.', ',');
function parsePct(t) { let s = String(t ?? '').trim().replace('%', ''); if (!s) return null; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return Number.isFinite(n) ? n : null; }
const listText = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`);

/** "Aluguel 900,00; Internet 100" -> [{name, amountCents}] */
function parseItems(text) {
  const out = [];
  for (const part of String(text ?? '').split(/[;\n]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.*\S)\s+(?:R\$\s*)?([\d.,]+)$/.exec(part); const cents = m ? parseMoney(m[2]) : null;
    if (!m || cents === null || cents < 0) bad('items', `Não entendi "${part}". Use o formato: nome valor; nome valor (ex.: Aluguel 900,00; Internet 100,00).`);
    out.push({ name: m[1], amountCents: cents });
  }
  return out;
}
const itemsText = (items) => items.map((i) => `${i.name} ${num2(i.amountCents)}`).join('; ');

function groupDialog(g, done) {
  const edit = !!g;
  return formDialog({ title: edit ? 'Editar categoria' : 'Nova categoria', submitLabel: 'Salvar', fields: [
    { name: 'name', label: 'Nome', value: g?.name ?? '', placeholder: 'Ex.: Gastos fixos' },
    sel('kind', 'Tipo', [{ value: 'expense', label: 'Gasto' }, { value: 'saving', label: 'Guardar (poupança, reserva, investimento)' }], { value: g?.kind ?? 'expense' }),
    sel('mode', 'Definir por', [{ value: 'amount', label: 'Valor fixo (R$)' }, { value: 'percent', label: 'Porcentagem da renda (%)' }], { value: g && !g.items.length ? g.mode : 'amount' }),
    { name: 'value', label: 'Valor (R$) ou porcentagem', required: false, placeholder: '500,00 ou 15', inputmode: 'decimal', value: g && !g.items.length ? (g.mode === 'percent' ? String(g.value).replace('.', ',') : num2(g.valueCents)) : '', hint: 'Se você preencher os itens abaixo, o valor é a soma deles.' },
    { name: 'items', label: 'Itens (opcional)', required: false, value: g ? itemsText(g.items) : '', placeholder: 'Aluguel 900,00; Notebook 150,00; Academia 99,06', hint: 'Separe com ponto e vírgula. Cada item: nome e valor.' }],
  onSubmit: async (v) => {
    const items = parseItems(v.items); let value = 0;
    if (!items.length) {
      if (v.mode === 'percent') { value = parsePct(v.value); if (value === null || value < 0 || value > 100) bad('value', 'Informe a porcentagem de 0 a 100, como 15.'); }
      else { value = parseMoney(v.value); if (value === null || value < 0) bad('value', 'Informe o valor em reais, como 500,00.'); }
    }
    const body = { name: v.name, kind: v.kind, mode: v.mode, value, items };
    if (edit) await api.put(`/budget/groups/${g.id}`, body); else await api.post('/budget/groups', body);
  } }).then((ok) => ok && done());
}
const incomeDialog = (income, done) => formDialog({ title: 'Renda mensal', note: 'Quanto você recebe por mês, já líquido. Todas as proporções são calculadas em cima desse valor.', submitLabel: 'Salvar', fields: [
  { name: 'income', label: 'Renda mensal (R$)', inputmode: 'decimal', placeholder: '0,00', value: income ? num2(income) : '' }],
onSubmit: async (v) => { const c = parseMoney(v.income); if (c === null || c < 0) bad('income', 'Informe um valor, como 2112,00.'); await api.put('/budget/income', { incomeCents: c }); } }).then((ok) => ok && done());

export async function budgetScreen({ reload }) {
  const plan = await api.get('/budget'); const { rows, totals } = plan; const income = plan.incomeCents;
  const kpi = (label, big, extra) => h('div', { class: 'cd' }, h('small', {}, label), h('div', { class: 'big num' }, big), extra);
  const chip = (cls, icon, text) => h('span', { class: `ch ${cls}` }, I(icon), text);
  if (!plan.hasPlan) {
    return h('div', { class: 'empty' }, h('h2', { class: 'serif' }, 'Monte o seu mês'), h('p', { class: 'muted' }, 'Informe a sua renda, divida em categorias (gastos fixos, alimentação, guardar...) e veja quanto cada uma pesa. O plano vale para todos os meses e não mexe nas suas transações.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => incomeDialog(0, reload) }, 'Informar minha renda'),
        h('button', { class: 'btn o', onclick: async (e) => { e.target.disabled = true; try { await api.post('/budget/example'); reload(); } catch (err) { toast(err.message, 'error'); e.target.disabled = false; } } }, 'Carregar um exemplo para editar')));
  }
  const rem = totals.remainingCents;
  const status = !income ? chip('wn', 'alert', 'Informe a renda para calcular as proporções')
    : rem > 0 ? chip('wn', 'alert', `Falta distribuir ${brl(rem)} (${pct(totals.remainingPercent)})`) : rem < 0 ? chip('bad', 'alert', `Passa da renda em ${brl(-rem)}`) : chip('ok', 'check', 'Toda a renda está distribuída');
  const move = async (g, direction) => { try { await api.post(`/budget/groups/${g.id}/move`, { direction }); reload(); } catch (e) { toast(e.message, 'error'); } };
  const tr = rows.map((g, i) => h('tr', {}, h('td', {}, h('b', {}, g.name), g.kind === 'saving' && h('span', { class: 'ch ok tag-s' }, I('check'), 'Guardar'),
      g.items.length ? h('small', {}, listText(g.items.map((x) => x.name))) : g.mode === 'percent' ? h('small', {}, `definido como ${pct(g.value)} da renda`) : null),
    h('td', { class: 'n2 num' }, brl(g.valueCents)), h('td', { class: 'n2 num' }, h('b', {}, pct(g.percentOfIncome))),
    h('td', { class: 'n2' }, h('div', { class: 'row nowrap' },
      h('button', { class: 'btn o sm mv', 'aria-label': `Subir ${g.name}`, disabled: i === 0, onclick: () => move(g, 'up') }, '↑'), h('button', { class: 'btn o sm mv', 'aria-label': `Descer ${g.name}`, disabled: i === rows.length - 1, onclick: () => move(g, 'down') }, '↓'),
      h('button', { class: 'btn o sm', onclick: () => groupDialog(g, reload) }, 'Editar'),
      h('button', { class: 'btn o sm', 'aria-label': `Excluir ${g.name}`, onclick: async () => { if (await confirmDialog('Excluir categoria?', `“${g.name}” sai do seu plano do mês. Suas transações não são afetadas.`, 'Excluir')) { try { await api.del(`/budget/groups/${g.id}`); reload(); } catch (e) { toast(e.message, 'error'); } } } }, 'Excluir')))));
  const segs = rows.filter((g) => g.valueCents > 0 && income > 0);
  const bar = h('div', { class: 'stackbar', role: 'img', 'aria-label': `Distribuição da renda: ${rows.map((g) => `${g.name} ${pct(g.percentOfIncome)}`).join(', ')}` },
    segs.map((g) => { const s = h('span'); s.style.width = `${Math.min(100, (g.valueCents / income) * 100)}%`; s.style.background = COLORS[rows.indexOf(g) % COLORS.length]; return s; }));
  const legend = h('div', { class: 'legend2' }, rows.map((g, i) => h('span', {}, (() => { const d = h('i'); d.style.background = COLORS[i % COLORS.length]; return d; })(), `${g.name} · ${pct(g.percentOfIncome)}`)));
  const exportCsv = () => {
    const q = (x) => `"${String(x).replace(/"/g, '""')}"`;
    const lines = ['Categoria;Itens;Valor;Proporção da renda', ...rows.map((g) => [q(g.name), q(g.items.map((x) => `${x.name} ${num2(x.amountCents)}`).join(' + ')), num2(g.valueCents), pct(g.percentOfIncome)].join(';')),
      `Total;;${num2(totals.plannedCents)};${pct(totals.plannedPercent)}`, `Renda mensal;;${num2(income)};`, `${rem >= 0 ? 'Sobra' : 'Falta'};;${num2(Math.abs(rem))};`];
    const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })), download: 'meu-mes.csv' }); document.body.append(a); a.click(); a.remove(); toast('Planilha exportada.');
  };
  return h('div', {},
    h('div', { class: 'ledger l4' },
      kpi('Renda mensal', brl(income), h('button', { class: 'btn o sm', onclick: () => incomeDialog(income, reload) }, 'Editar renda')),
      kpi('Total planejado', brl(totals.plannedCents), h('small', {}, `${pct(totals.plannedPercent)} da renda`)),
      kpi('Guardar', brl(totals.savingCents), h('small', {}, `${pct(totals.savingPercent)} da renda`)),
      kpi(rem >= 0 ? 'Livre para distribuir' : 'Passou da renda', brl(Math.abs(rem)), status)),
    h('p', { class: 'sync' }, 'Este plano vale para todos os meses e não altera as suas transações. Mudou a renda? Atualize acima e as porcentagens se ajustam.'),
    h('div', { class: 'tools' }, h('button', { class: 'btn sm', onclick: () => groupDialog(null, reload) }, 'Adicionar categoria'), h('button', { class: 'btn o sm', onclick: exportCsv }, 'Exportar planilha')),
    h('div', { class: 'cd' }, h('h4', {}, 'Como a renda está dividida'), bar, legend),
    h('br'), h('div', { class: 'table-wrap plan' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Categoria'), h('th', { class: 'n2' }, 'Valor'), h('th', { class: 'n2' }, 'Proporção da renda'), h('th', {}))), h('tbody', {}, tr),
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), h('td', { class: 'n2 num' }, brl(totals.plannedCents)), h('td', { class: 'n2 num' }, pct(totals.plannedPercent)), h('td', {})),
        h('tr', {}, h('td', {}, rem >= 0 ? 'Sobra' : 'Falta'), h('td', { class: 'n2 num' }, brl(Math.abs(rem))), h('td', { class: 'n2 num' }, pct(Math.abs(totals.remainingPercent))), h('td', {}))))));
}
