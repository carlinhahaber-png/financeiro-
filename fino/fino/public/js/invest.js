// Tela de Investimentos: carteira (registro manual), simulador de renda fixa e extrato, com confirmação antes de registrar.
import { api } from './api.js';
import { h, I, brl, fmtDate, ddmm, parseMoney, toast, formDialog, confirmDialog } from './ui.js';
import { spark, toast as undoToast } from './fx.js';

const KINDS = [['cdb', 'CDB'], ['lci_lca', 'LCI / LCA'], ['tesouro_selic', 'Tesouro Selic'], ['tesouro_prefixado', 'Tesouro Prefixado'], ['tesouro_ipca', 'Tesouro IPCA+'], ['poupanca', 'Poupança'], ['outro', 'Outro (sem cálculo)']];
const INDEXERS = [['cdi_pct', '% do CDI'], ['prefixed', 'Taxa prefixada (a.a.)'], ['selic', 'Selic + taxa'], ['ipca_plus', 'IPCA + taxa'], ['savings', 'Regra da poupança'], ['manual', 'Sem cálculo (valor informado)']];
const FORCED = { poupanca: 'savings', tesouro_selic: 'selic', tesouro_prefixado: 'prefixed', tesouro_ipca: 'ipca_plus', outro: 'manual' };
const RATE_LABEL = { cdi_pct: 'Quantos % do CDI (ex.: 110)', prefixed: 'Taxa ao ano, em % (ex.: 12,5)', selic: 'Taxa somada à Selic, em % a.a. (ex.: 0,1)', ipca_plus: 'Taxa somada ao IPCA, em % a.a. (ex.: 6,5)', savings: 'Não precisa de taxa', manual: 'Não precisa de taxa' };
const ui = { tab: 'carteira', filter: '' };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const num = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const pctText = (n) => `${num(n)}%`;
const bad = (field, message) => { const e = new Error(message); e.details = [{ field, message }]; throw e; };
const sel = (name, label, options, extra = {}) => ({ name, label, type: 'select', options, ...extra });
const moneyField = (name, label, extra = {}) => ({ name, label, inputmode: 'decimal', placeholder: '0,00', ...extra });
function parsePct(t) { let s = String(t ?? '').trim().replace('%', ''); if (!s) return null; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return Number.isFinite(n) ? n : null; }
function rateFrom(indexer, text) {
  const v = parsePct(text);
  if (indexer === 'cdi_pct') { if (v === null || v <= 0) bad('rate', 'Informe quantos % do CDI, como 110.'); return { pct: v }; }
  if (indexer === 'prefixed') { if (v === null) bad('rate', 'Informe a taxa anual, como 12,5.'); return { annual: v }; }
  if (indexer === 'ipca_plus') { if (v === null) bad('rate', 'Informe a taxa que soma ao IPCA, como 6,5.'); return { spread: v }; }
  if (indexer === 'selic') return { spread: v ?? 0 };
  return {};
}
const rateText = (i) => ({ cdi_pct: `${num(i.rate.pct ?? 0)}% do CDI`, prefixed: `${num(i.rate.annual ?? 0)}% a.a.`, selic: `Selic + ${num(i.rate.spread ?? 0)}% a.a.`, ipca_plus: `IPCA + ${num(i.rate.spread ?? 0)}% a.a.`, savings: 'Regra da poupança', manual: 'Sem cálculo' })[i.indexer];
const kpi = (label, cents, note) => h('div', { class: 'cd' }, h('small', {}, label), h('div', { class: 'big num' }, brl(cents)), note && h('small', {}, note));
const tbl = (heads, rows, empty) => rows.length
  ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(([t, r]) => h('th', { class: r ? 'n2' : '' }, t)))), h('tbody', {}, rows)))
  : h('div', { class: 'empty' }, h('p', { class: 'muted' }, empty));

// ---------- Confirmação antes de registrar ----------
function confirmMovement(s) {
  return new Promise((resolve) => {
    const dep = s.kind === 'deposit'; let result = 'cancel';
    const rows = [['Investimento', `${s.investment} (${s.kindLabel})`], ['Data', fmtDate(s.date)], [dep ? 'Valor aplicado' : 'Valor do resgate (bruto)', brl(s.grossCents)]];
    if (!dep) rows.push(['Imposto de renda estimado', brl(s.irCents)], ['IOF estimado', brl(s.iofCents)], ['Você recebe, estimado (líquido)', brl(s.netCents)]);
    rows.push(['Saldo estimado do investimento depois', brl(s.balanceAfterCents)], ['Conta', s.account ? `${s.account.name}: ${brl(s.account.beforeCents)} → ${brl(s.account.afterCents)}` : 'Nenhuma conta será alterada']);
    const dlg = h('dialog', {}, h('div', { class: 'box' }, h('h2', { class: 'serif' }, dep ? 'Confirmar aplicação' : 'Confirmar resgate'),
      h('p', { class: 'muted' }, 'Confira antes de registrar. O Fino só anota a operação: ele não move dinheiro nem faz a aplicação por você.'),
      h('dl', { class: 'sum' }, rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', { class: 'num' }, v)])),
      ...s.warnings.map((w) => h('div', { class: 'warn', role: 'note' }, I('alert'), h('span', {}, w))),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn o', onclick: () => { result = 'back'; dlg.close(); } }, 'Voltar e editar'), h('button', { class: 'btn', onclick: () => { result = 'ok'; dlg.close(); } }, dep ? 'Confirmar aplicação' : 'Confirmar resgate'))));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); }); document.body.append(dlg); dlg.showModal();
  });
}

async function movementFlow(inv, kind, accounts, done, prefill = {}) {
  const dep = kind === 'deposit'; let v = { amount: prefill.amount ?? '', date: prefill.date ?? today(), accountId: '', note: '' }; let cents = 0;
  for (;;) {
    let preview = null;
    const ok = await formDialog({ title: dep ? `Aplicar em ${inv.name}` : `Resgatar de ${inv.name}`, submitLabel: 'Revisar', note: 'Você revisa o resumo antes de registrar. Faça a operação de verdade no seu banco ou corretora.',
      fields: [moneyField('amount', dep ? 'Valor aplicado (R$)' : 'Valor do resgate, bruto (R$)', { value: v.amount, hint: dep ? undefined : 'Valor antes do imposto, como aparece na simulação de resgate do banco.' }),
        { name: 'date', label: 'Data da operação', type: 'date', value: v.date, max: today() },
        sel('accountId', dep ? 'Saiu de qual conta?' : 'Caiu em qual conta?', [{ value: '', label: 'Não mexer em nenhuma conta' }, ...accounts.map((a) => ({ value: a.id, label: `${a.name} (${brl(a.balanceCents)})` }))], { value: v.accountId, required: false }),
        { name: 'note', label: 'Observação (opcional)', required: false, value: v.note }],
      onSubmit: async (f) => {
        v = { amount: f.amount, date: f.date, accountId: f.accountId, note: f.note }; cents = parseMoney(f.amount);
        if (!cents || cents <= 0) bad('amount', 'Informe um valor maior que zero, como 1000,00.');
        preview = await api.post(`/investments/${inv.id}/preview`, { kind, amountCents: cents, date: f.date, accountId: f.accountId || null, note: f.note || null });
      } });
    if (!ok) return;
    const choice = await confirmMovement(preview);
    if (choice === 'back') continue;
    if (choice !== 'ok') return;
    try {
      const r = await api.post(`/investments/${inv.id}/movements`, { kind, amountCents: cents, date: v.date, accountId: v.accountId || null, note: v.note || null });
      undoToast(dep ? 'Aplicação registrada.' : 'Resgate registrado.', async () => { try { await api.del(`/investments/movements/${r.id}`); await done(); } catch (e) { toast(e.message, 'error'); } });
      await done();
    } catch (e) { toast(e.message, 'error'); }
    return;
  }
}

function newInvestment(accounts, done) {
  let pending = null;
  return formDialog({ title: 'Novo investimento', fields: [
    { name: 'name', label: 'Nome', placeholder: 'Ex.: CDB Banco X 110% do CDI' }, { name: 'institution', label: 'Banco ou corretora', required: false },
    sel('kind', 'Tipo', KINDS.map(([value, label]) => ({ value, label }))),
    sel('indexer', 'Rendimento', INDEXERS.map(([value, label]) => ({ value, label })), { hint: 'Tesouro, poupança e “outro” já definem o rendimento sozinhos.' }),
    { name: 'rate', label: 'Taxa (número)', required: false, placeholder: '110 ou 12,5', hint: '% do CDI: 110. Prefixado ou IPCA+: taxa ao ano, como 12,5. Poupança: deixe em branco.' },
    { name: 'maturity', label: 'Vencimento (opcional)', type: 'date', required: false },
    moneyField('amount', 'Quanto você já aplicou (R$)', { required: false, hint: 'Opcional. Você revisa e confirma em seguida.' }),
    { name: 'date', label: 'Data da aplicação', type: 'date', value: today(), required: false, max: today() }],
  onSubmit: async (f) => {
    const indexer = FORCED[f.kind] ?? f.indexer; const rate = rateFrom(indexer, f.rate); let cents = null;
    if (f.amount.trim()) { cents = parseMoney(f.amount); if (!cents || cents <= 0) bad('amount', 'Informe um valor maior que zero, como 5000,00.'); }
    const r = await api.post('/investments', { name: f.name, institution: f.institution || null, kind: f.kind, indexer, rate, maturity: f.maturity || null });
    pending = { inv: { id: r.id, name: f.name }, cents, amount: f.amount, date: f.date || today() };
  } }).then(async (ok) => { if (!ok) return; await done(); if (pending.cents) await movementFlow(pending.inv, 'deposit', accounts, done, { amount: pending.amount, date: pending.date }); });
}

function editRates(rates, done) {
  const f = (n) => String(n).replace('.', ',');
  return formDialog({ title: 'Taxas de referência', note: 'Usadas na carteira e no simulador. Atualize quando o Copom mudar a Selic ou o IBGE divulgar o IPCA.', fields: [
    { name: 'cdi', label: 'CDI (% ao ano)', value: f(rates.cdi) }, { name: 'selic', label: 'Selic (% ao ano)', value: f(rates.selic) }, { name: 'ipca', label: 'IPCA dos últimos 12 meses (%)', value: f(rates.ipca) }],
  onSubmit: async (v) => { const p = { cdi: parsePct(v.cdi), selic: parsePct(v.selic), ipca: parsePct(v.ipca) }; for (const k of Object.keys(p)) if (p[k] === null) bad(k, 'Informe um número, como 13,75.'); await api.put('/investments/rates', p); } }).then((ok) => ok && done());
}
// ---------- Abas ----------
function carteira(data, accounts, done) {
  const { investments, rates } = data;
  const ratesLine = h('p', { class: 'sync' }, `Taxas de referência: CDI ${pctText(rates.cdi)} · Selic ${pctText(rates.selic)} · IPCA 12 meses ${pctText(rates.ipca)} · ${rates.custom ? 'definidas por você' : 'padrão de 08/12/2026'}. `,
    h('button', { class: 'btn o sm', onclick: () => editRates(rates, done) }, 'Editar taxas'));
  const rows = investments.map((i) => h('tr', {}, h('td', {}, h('b', {}, i.name), i.institution && h('small', { class: 'muted' }, ` · ${i.institution}`)), h('td', {}, `${i.kindLabel} · ${rateText(i)}`), h('td', {}, i.maturity ? fmtDate(i.maturity) : '—'),
    h('td', { class: 'n2 num' }, brl(i.position.principalCents)), h('td', { class: 'n2 num' }, brl(i.position.grossCents)), h('td', { class: 'n2 num' }, brl(i.position.netCents)),
    h('td', { class: 'n2' }, h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => movementFlow(i, 'deposit', accounts, done) }, 'Aplicar'), h('button', { class: 'btn o sm', onclick: () => movementFlow(i, 'withdraw', accounts, done) }, 'Resgatar'),
      h('button', { class: 'btn o sm', 'aria-label': `Excluir ${i.name}`, onclick: async () => { if (await confirmDialog('Excluir investimento?', `“${i.name}” e todo o extrato dele serão apagados. Se você ligou as operações a uma conta, o saldo dela volta ao que era.`, 'Excluir')) { try { await api.del(`/investments/${i.id}`); await done(); } catch (e) { toast(e.message, 'error'); } } } }, 'Excluir')))));
  return h('div', {}, ratesLine, h('div', { class: 'tools' }, h('button', { class: 'btn sm', onclick: () => newInvestment(accounts, done) }, 'Novo investimento')),
    investments.length ? tbl([['Investimento'], ['Tipo e rendimento'], ['Vencimento'], ['Aportado', 1], ['Valor bruto', 1], ['Líquido estimado', 1], ['']], rows)
      : h('div', { class: 'empty' }, h('h2', { class: 'serif' }, 'Registre o que você já tem'), h('p', { class: 'muted' }, 'Cadastre um CDB, Tesouro, LCI/LCA ou a poupança, informe quanto aplicou e o Fino estima o valor de hoje, o imposto e o líquido. Para testar uma ideia antes de aplicar, use o Simulador.')));
}

async function extrato(accounts, done) {
  const { movements } = await api.get('/investments/movements/all'); const names = [...new Set(movements.map((m) => m.investment))];
  const list = movements.filter((m) => !ui.filter || m.investment === ui.filter);
  const exportCsv = () => { const q = (x) => `"${String(x).replace(/"/g, '""')}"`; const n = (c) => (c / 100).toFixed(2).replace('.', ',');
    const lines = ['Data;Investimento;Tipo;Valor bruto;Conta;Observação', ...list.map((m) => [fmtDate(m.date), q(m.investment), m.kind === 'deposit' ? 'Aplicação' : 'Resgate', n(m.amountCents), q(m.accountName), q(m.note)].join(';'))];
    const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })), download: `extrato-investimentos-${today()}.csv` }); document.body.append(a); a.click(); a.remove(); toast('Extrato exportado.'); };
  const rows = list.map((m) => h('tr', {}, h('td', {}, ddmm(m.date)), h('td', {}, m.investment), h('td', {}, h('span', { class: `ch ${m.kind === 'deposit' ? 'ok' : 'wn'}` }, I(m.kind === 'deposit' ? 'in' : 'out'), m.kind === 'deposit' ? 'Aplicação' : 'Resgate')),
    h('td', { class: 'n2 num' }, `${m.kind === 'deposit' ? '+' : '−'} ${brl(m.amountCents)}`), h('td', {}, m.accountName || '—'),
    h('td', { class: 'n2' }, h('button', { class: 'btn o sm', onclick: async () => { if (await confirmDialog('Desfazer este registro?', `${m.kind === 'deposit' ? 'Aplicação' : 'Resgate'} de ${brl(m.amountCents)} em ${m.investment}. Se uma conta foi usada, o saldo dela volta ao que era.`, 'Desfazer')) { try { await api.del(`/investments/movements/${m.id}`); await done(); } catch (e) { toast(e.message, 'error'); } } } }, 'Desfazer'))));
  return h('div', {}, h('div', { class: 'tools' }, h('select', { class: 'input', 'aria-label': 'Filtrar por investimento', onchange: (e) => { ui.filter = e.target.value; done(); } }, h('option', { value: '' }, 'Todos os investimentos'), names.map((n) => h('option', { value: n, selected: n === ui.filter }, n))),
    h('button', { class: 'btn o sm', onclick: exportCsv, disabled: !list.length }, 'Exportar CSV')),
    tbl([['Data'], ['Investimento'], ['Tipo'], ['Valor bruto', 1], ['Conta'], ['']], rows, 'Nenhuma aplicação ou resgate registrado ainda. Use “Aplicar” e “Resgatar” na Carteira.'));
}

function simulador(rates) {
  const out = h('div'); const errs = {};
  const kindSel = h('select', { class: 'input', id: 's-kind' }, KINDS.map(([v, l]) => h('option', { value: v }, l)));
  const idxSel = h('select', { class: 'input', id: 's-idx' }, INDEXERS.map(([v, l]) => h('option', { value: v }, l)));
  const rateLbl = h('label', { for: 's-rate' }, RATE_LABEL.cdi_pct); const rateIn = h('input', { class: 'input', id: 's-rate', inputmode: 'decimal', value: '110' });
  const init = h('input', { class: 'input', id: 's-init', inputmode: 'decimal', value: '10.000,00' }), monthly = h('input', { class: 'input', id: 's-month', inputmode: 'decimal', value: '0,00' }), months = h('input', { class: 'input', id: 's-months', type: 'number', min: 1, max: 600, value: 12 });
  const sync = () => { const forced = FORCED[kindSel.value]; if (forced) idxSel.value = forced; idxSel.disabled = !!forced; rateLbl.textContent = RATE_LABEL[idxSel.value]; rateIn.disabled = idxSel.value === 'savings' || idxSel.value === 'manual'; };
  kindSel.addEventListener('change', sync); idxSel.addEventListener('change', sync); sync();
  const fld = (key, label, input, hint) => { errs[key] = h('div', { class: 'err' }); return h('div', { class: 'field' }, typeof label === 'string' ? h('label', { for: input.id }, label) : label, input, hint && h('small', { class: 'muted' }, hint), errs[key]); };
  const run = h('button', { class: 'btn', type: 'submit' }, 'Simular');
  const form = h('form', { class: 'cd', novalidate: true }, h('h4', {}, 'Simule antes de aplicar'),
    h('div', { class: 'simgrid' }, fld('kind', 'Produto', kindSel), fld('indexer', 'Rendimento', idxSel), fld('rate', rateLbl, rateIn), fld('init', 'Valor inicial (R$)', init), fld('monthly', 'Aporte mensal (R$)', monthly, 'Um aporte por mês, a partir do 2º mês.'), fld('months', 'Prazo (meses)', months)),
    h('p', { class: 'sync' }, `Usa CDI ${pctText(rates.cdi)}, Selic ${pctText(rates.selic)} e IPCA ${pctText(rates.ipca)}. Mude em “Editar taxas”, na Carteira.`), run);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); Object.values(errs).forEach((x) => { x.textContent = ''; }); run.disabled = true;
    try {
      const i = parseMoney(init.value), m = parseMoney(monthly.value), n = Number(months.value);
      if (i === null || i < 0) { errs.init.textContent = 'Informe um valor, como 10000,00.'; return; } if (m === null || m < 0) { errs.monthly.textContent = 'Informe um valor, como 500,00 (ou 0).'; return; }
      if (!Number.isInteger(n) || n < 1 || n > 600) { errs.months.textContent = 'Informe de 1 a 600 meses.'; return; }
      const indexer = FORCED[kindSel.value] ?? idxSel.value; let rate; try { rate = rateFrom(indexer, rateIn.value); } catch (er) { errs.rate.textContent = er.message; return; }
      show((await api.post('/investments/simulate', { kind: kindSel.value, indexer, rate, initialCents: i, monthlyCents: m, months: n })));
    } catch (er) { const d = er.details?.[0]; if (d && errs[d.field === 'initialCents' ? 'init' : d.field]) errs[d.field === 'initialCents' ? 'init' : d.field].textContent = d.message; else toast(er.message, 'error'); } finally { run.disabled = false; }
  });
  function show({ result: r, benchmarks }) {
    const chart = h('div'); chart.innerHTML = r.series.length > 1 && r.series.some((s) => s.netCents !== r.series[0].netCents) ? spark(r.series.map((s) => s.netCents), 400, 90, 'gsim') : '';
    const rowsB = [{ label: 'Seu investimento', netCents: r.netCents, yieldNetCents: r.yieldNetCents, taxCents: r.taxCents }, ...benchmarks];
    out.replaceChildren(h('div', { class: 'ledger l4' }, kpi('Você aplica', r.investedCents), kpi('Valor bruto no fim', r.grossCents), kpi('Imposto (IR + IOF)', r.taxCents, r.taxCents ? 'Descontado só sobre o rendimento' : 'Sem imposto de renda neste produto'), kpi('Valor líquido', r.netCents, `Rendimento líquido: ${brl(r.yieldNetCents)}`)),
      h('p', { class: 'sync' }, `Taxa bruta usada: ${pctText(r.annualRatePct)} ao ano.`, r.netAnnualPct !== null ? ` Líquido de imposto, equivale a ${pctText(r.netAnnualPct)} ao ano.` : ''),
      h('div', { class: 'cd hb' }, h('small', {}, 'Evolução do valor líquido, mês a mês'), chart), h('h4', { class: 'sec-h' }, 'Comparação no mesmo prazo e valor'),
      tbl([['Opção'], ['Líquido no fim', 1], ['Rendimento líquido', 1], ['Imposto', 1]], rowsB.map((b) => h('tr', {}, h('td', {}, b.label), h('td', { class: 'n2 num' }, brl(b.netCents)), h('td', { class: 'n2 num' }, brl(b.yieldNetCents)), h('td', { class: 'n2 num' }, brl(b.taxCents))))),
      h('p', { class: 'sync' }, 'IR regressivo sobre o rendimento: 22,5% até 180 dias, 20% até 360, 17,5% até 720 e 15% acima. LCI/LCA e poupança não pagam IR. Taxas constantes durante todo o prazo, sem custos de custódia. É uma estimativa para comparar cenários, não uma recomendação de investimento.'));
  }
  return h('div', {}, form, out);
}

export async function investScreen({ reload, refs }) {
  const [data, accs] = await Promise.all([api.get('/investments'), api.get('/accounts')]);
  const accounts = accs.accounts.filter((a) => a.kind === 'checking' || a.kind === 'savings'); const t = data.totals;
  const done = async () => { await refs?.(); reload(); };
  const panel = ui.tab === 'simulador' ? simulador(data.rates) : ui.tab === 'extrato' ? await extrato(accounts, done) : carteira(data, accounts, done);
  return h('div', {}, h('div', { class: 'ledger l4' }, kpi('Valor bruto estimado', t.grossCents), kpi('Líquido se resgatar hoje', t.netCents, 'Já descontado o imposto estimado'), kpi('Rendimento líquido estimado', t.yieldNetCents), kpi('Aportado em carteira', t.principalCents)),
    h('p', { class: 'sync' }, 'Valores estimados com as taxas de referência. O extrato do seu banco ou corretora é a fonte oficial. O Fino só registra: não aplica nem resgata por você, e não recomenda investimentos.'),
    h('div', { class: 'tabs tabs-w', role: 'tablist' }, [['carteira', 'Carteira'], ['simulador', 'Simulador'], ['extrato', 'Extrato']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(ui.tab === k), onclick: () => { ui.tab = k; reload(); } }, l))), h('br'), panel);
}
