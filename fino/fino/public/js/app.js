import { api } from './api.js';
import { h, I, brl, fmtDate, ddmm, parseMoney, toast, formDialog, confirmDialog, infoDialog, errorPanel } from './ui.js';
import { reduced, spark, initHover, toggleTheme, toast as undoToast } from './fx.js';
import { investScreen } from './invest.js';
import { budgetScreen } from './budget.js';

const $ = (s) => document.querySelector(s);
const state = { categories: [], accounts: [], cards: [], people: [], user: { name: '', email: '' }, q: '', cardSel: null, cardView: { period: 'open', owner: '' } };
const NAV = [['overview', 'home', 'Início'], ['chat', 'chat', 'Chat'], ['transactions', 'list', 'Transações'], ['recurring', 'repeat', 'Parcelas e assinaturas'], ['categories', 'tag', 'Categorias'], ['budget', 'layers', 'Meu mês'],
  ['agents', 'bolt', 'Agentes'], ['tasks', 'task', 'Tarefas', true], ['cards', 'card', 'Cartões'], ['people', 'user', 'Pessoas no cartão'], ['invest', 'trend', 'Investimentos'], ['connections', 'link', 'Conexões'], null, ['account', 'user', 'Conta'], ['help', 'help', 'Ajuda']];
const TITLES = Object.fromEntries(NAV.filter(Boolean).map(([k, , l]) => [k, l]));
const CAT_ICON = { Mercado: 'cart', 'Alimentação': 'food', Transporte: 'car', Moradia: 'house', Assinaturas: 'repeat', 'Saúde': 'heart', Lazer: 'game', 'Educação': 'book', Compras: 'bag', Outros: 'tag', Renda: 'in' };
const catOf = (id) => state.categories.find((c) => c.id === id);
const catIcon = (id) => CAT_ICON[catOf(id)?.name] ?? 'tag';
const signed = (c) => `${c < 0 ? '−' : '+'} ${brl(Math.abs(c))}`;
const chip = (cls, icon, text) => h('span', { class: `ch ${cls}` }, icon && I(icon), text);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const hhmm = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const pctChip = (now, before, upIsBad, label) => {
  if (!before) return null; const d = Math.round(((now - before) / before) * 100); const bad = upIsBad ? d > 0 : d < 0;
  return chip(bad ? 'bad' : 'ok', d >= 0 ? 'out' : 'down', `${d >= 0 ? '+' : '−'}${Math.abs(d)}% ${label}`);
};

async function refs() {
  const [c, a, k, p] = await Promise.all([api.get('/categories'), api.get('/accounts'), api.get('/cards'), api.get('/people')]);
  Object.assign(state, { categories: c.categories, accounts: a.accounts, cards: k.cards, people: p.people });
}
const table = (heads, rows, empty) => rows.length
  ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(([t, r]) => h('th', { class: r ? 'n2' : '' }, t)))), h('tbody', {}, rows)))
  : h('div', { class: 'empty' }, h('p', { class: 'muted' }, empty));
const soon = (title, text, icon) => h('div', { class: 'cd' }, h('div', { class: 'empty' }, h('span', { class: 'ico' }, I(icon)), h('h2', { class: 'serif' }, title), chip('wn', 'clock', 'Em breve'), h('p', { class: 'muted' }, text)));
function animateIn(root) {
  const g = window.gsap; if (!g || reduced) { root.querySelectorAll('[data-w]').forEach((b) => { b.style.width = b.dataset.w; }); return; }
  root.querySelectorAll('[data-w]').forEach((b) => g.fromTo(b, { width: 0 }, { width: b.dataset.w, duration: 0.8, ease: 'power3.out' }));
  g.from(root.querySelectorAll('.bar'), { scaleY: 0, transformOrigin: 'bottom', stagger: 0.08, duration: 0.9, ease: 'power3.out', delay: 0.2 });
  g.from(root.querySelectorAll('.cd'), { y: 24, opacity: 0, stagger: 0.05, duration: 0.6, ease: 'power3.out', clearProps: 'all' });
  root.querySelectorAll('[data-count]').forEach((el) => { const end = +el.dataset.count, o = { v: 0 }; g.to(o, { v: end, duration: 1.2, ease: 'power2.out', onUpdate: () => { el.textContent = brl(Math.round(o.v)); }, onComplete: () => { el.textContent = brl(end); } }); });
}

// ---------- Formulários ----------
function moneyField(name, label, extra = {}) { return { name, label, inputmode: 'decimal', placeholder: '0,00', ...extra }; }
function bad(field, message) { const e = new Error(message); e.details = [{ field, message }]; throw e; }
const sel = (name, label, options, extra = {}) => ({ name, label, type: 'select', options, ...extra });

function sourceOptions() {
  const accs = state.accounts.filter((a) => a.kind === 'checking' || a.kind === 'savings');
  return [{ value: '', label: 'Sem conta (só registrar)' },
    ...accs.map((a) => ({ value: `a:${a.id}`, label: `Conta: ${a.name} (${brl(a.balanceCents)})` })),
    ...state.cards.map((c) => ({ value: `c:${c.id}`, label: `${c.kind === 'debit' ? 'Débito' : 'Crédito'} •••• ${c.last4} (${c.brand})` }))];
}
function addTransaction(opts = {}) {
  const sources = sourceOptions();
  return formDialog({ title: 'Nova transação', submitLabel: 'Adicionar', fields: [
    sel('type', 'Tipo', [{ value: 'expense', label: 'Gasto' }, { value: 'income', label: 'Entrada' }]),
    { name: 'merchant', label: 'Estabelecimento ou origem', placeholder: 'Ex.: Padaria Estrela' }, moneyField('amount', 'Valor (R$)'),
    { name: 'date', label: 'Data', type: 'date', value: today() },
    sel('source', 'Conta ou cartão', sources, { value: opts.source ?? sources[1]?.value ?? '', required: false, hint: 'Conta e cartão de débito mexem no saldo da conta. Crédito entra na fatura.' }),
    sel('ownerId', 'Dono da compra (só crédito)', [{ value: '', label: 'Eu' }, ...state.people.map((p) => ({ value: p.id, label: p.name }))], { required: false, hint: 'Se outra pessoa usou o seu cartão, escolha quem. A compra vai para a aba dela.' }),
    sel('categoryId', 'Categoria', [{ value: '', label: 'Automática' }, ...state.categories.map((c) => ({ value: c.id, label: c.name }))], { required: false }),
    { name: 'installments', label: 'Parcelas', type: 'number', min: 1, max: 60, value: 1, required: false, hint: 'Só no cartão de crédito. O valor total é dividido entre os meses.' },
  ], onSubmit: async (v) => {
    const cents = parseMoney(v.amount); if (!cents || cents <= 0) bad('amount', 'Informe um valor maior que zero, como 25,90.');
    const [kind, ref] = v.source ? v.source.split(':') : [];
    const credit = kind === 'c' && state.cards.find((c) => c.id === ref)?.kind === 'credit';
    if (v.ownerId && !credit) bad('ownerId', 'O dono da compra só vale para cartão de crédito. Escolha um cartão de crédito em "Conta ou cartão".');
    if ((Number(v.installments) || 1) > 1 && !credit) bad('installments', 'Parcelar só é possível no cartão de crédito.');
    if (v.type === 'income' && credit) bad('source', 'Entrada não vai para cartão de crédito. Escolha uma conta.');
    const r = await api.post('/transactions', { type: v.type, merchant: v.merchant, amountCents: cents, date: v.date, categoryId: v.categoryId || null,
      accountId: kind === 'a' ? ref : null, cardId: kind === 'c' ? ref : null, ownerId: v.ownerId || null, installments: Number(v.installments) || 1 });
    await refs();
    toast(r.newNotifications ? 'Transação adicionada. Há um aviso novo.' : 'Transação adicionada.'); loadBell();
  } });
}
/** Edita todos os campos de uma transação. Em compra parcelada, pergunta se a mudança vale para todas as parcelas. */
function editTransaction(t) {
  const parcel = !!t.installment;
  return formDialog({ title: 'Editar transação', submitLabel: 'Salvar alterações', note: parcel ? `Parcela ${t.installment.no} de ${t.installment.total}. Valor e data mudam só esta parcela.` : undefined, fields: [
    sel('type', 'Tipo', [{ value: 'expense', label: 'Gasto' }, { value: 'income', label: 'Entrada' }], { value: t.amountCents < 0 ? 'expense' : 'income' }),
    { name: 'merchant', label: 'Estabelecimento ou origem', value: t.merchant },
    { name: 'description', label: 'Descrição (opcional)', required: false, value: t.description !== t.merchant ? t.description : '' },
    moneyField('amount', 'Valor (R$)', { value: (Math.abs(t.amountCents) / 100).toFixed(2).replace('.', ',') }),
    { name: 'date', label: 'Data', type: 'date', value: t.date },
    sel('source', 'Conta ou cartão', sourceOptions(), { value: t.cardId ? `c:${t.cardId}` : t.accountId ? `a:${t.accountId}` : '', required: false }),
    sel('ownerId', 'Dono da compra (só crédito)', [{ value: '', label: 'Eu' }, ...state.people.map((p) => ({ value: p.id, label: p.name }))], { value: t.ownerId ?? '', required: false }),
    sel('categoryId', 'Categoria', [{ value: '', label: 'Sem categoria' }, ...state.categories.map((c) => ({ value: c.id, label: c.name }))], { value: t.categoryId ?? '', required: false }),
    sel('learn', 'Lembrar a categoria para esse estabelecimento?', [{ value: 'no', label: 'Não, só nesta transação' }, { value: 'yes', label: 'Sim, nas próximas também' }], { required: false }),
    { name: 'notes', label: 'Observação (opcional)', required: false, value: t.notes ?? '' },
    ...(parcel ? [sel('scope', 'Nome, categoria, dono, cartão e observação valem para', [{ value: 'group', label: 'Todas as parcelas' }, { value: 'one', label: 'Só esta parcela' }], { required: false })] : [])],
  onSubmit: async (v) => {
    const cents = parseMoney(v.amount); if (!cents || cents <= 0) bad('amount', 'Informe um valor maior que zero, como 25,90.');
    const [kind, ref] = v.source ? v.source.split(':') : []; const credit = kind === 'c' && state.cards.find((c) => c.id === ref)?.kind === 'credit';
    if (v.ownerId && !credit) bad('ownerId', 'O dono da compra só vale para cartão de crédito. Escolha um cartão de crédito em "Conta ou cartão".');
    if (v.type === 'income' && credit) bad('source', 'Entrada não vai para cartão de crédito. Escolha uma conta.');
    if (parcel && !credit) bad('source', 'Compra parcelada só pode ficar em cartão de crédito.');
    await api.put(`/transactions/${t.id}`, { type: v.type, merchant: v.merchant, description: v.description || undefined, amountCents: cents, date: v.date, categoryId: v.categoryId || null,
      accountId: kind === 'a' ? ref : null, cardId: kind === 'c' ? ref : null, ownerId: v.ownerId || null, notes: v.notes || null, scope: v.scope ?? 'group', learnCategory: v.learn === 'yes' });
    await refs(); toast('Transação atualizada.'); loadBell();
  } });
}
const txActions = (t, onChange) => h('div', { class: 'row' },
  h('button', { class: 'btn o sm', 'aria-label': `Editar ${t.merchant}`, onclick: () => editTransaction(t).then((ok) => ok && onChange()) }, 'Editar'),
  h('button', { class: 'btn o sm', 'aria-label': `Excluir ${t.merchant}`, onclick: async () => { if (await confirmDialog('Excluir transação?', `${t.merchant}, ${brl(Math.abs(t.amountCents))}. Essa ação não pode ser desfeita.`, 'Excluir')) { try { await api.del(`/transactions/${t.id}`); await refs(); onChange(); } catch (err) { toast(err.message, 'error'); } } } }, 'Excluir'));

/** Painel com as transações do cartão escolhido (todas editáveis). */
async function cardDetail(c) {
  if (!c) return null;
  const v = state.cardView; const credit = c.kind === 'credit'; const rerender = () => go('cards', false, true);
  const addDay = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const [from, to] = credit ? ({ open: [c.cycleStart, c.cycleEnd], future: [addDay(c.cycleEnd, 1), ''], past: ['', addDay(c.cycleStart, -1)], all: ['', ''] })[v.period] ?? ['', ''] : ['', ''];
  const p = new URLSearchParams({ cardId: c.id, limit: 200 }); if (from) p.set('from', from); if (to) p.set('to', to); if (v.owner) p.set('ownerId', v.owner);
  const list = []; for (let off = 0; ; off += 200) { p.set('offset', off); const r = await api.get(`/transactions?${p}`); list.push(...r.transactions); if (off + 200 >= r.total) break; }
  list.sort((a, b) => a.date.localeCompare(b.date));
  const body = h('tbody'); const foot = h('p', { class: 'sync' }); let q = '';
  const draw = () => {
    const shown = list.filter((t) => !q || `${t.merchant} ${t.description}`.toLowerCase().includes(q));
    body.replaceChildren(...shown.map((t) => h('tr', {}, h('td', {}, ddmm(t.date)),
      h('td', {}, h('div', { class: 'catcell' }, h('span', { class: 'ic' }, I(catIcon(t.categoryId))), h('span', {}, t.merchant, t.installment && h('small', { class: 'muted' }, ` ${t.installment.no}/${t.installment.total}`), t.ownerId && h('small', { class: 'muted' }, ` · ${state.people.find((x) => x.id === t.ownerId)?.name ?? ''}`)))),
      h('td', {}, catOf(t.categoryId)?.name ?? 'Sem categoria'), h('td', { class: `n2 num ${t.amountCents < 0 ? 'neg' : 'pos'}` }, signed(t.amountCents)), h('td', { class: 'n2' }, txActions(t, rerender)))));
    const total = shown.reduce((s, t) => s - t.amountCents, 0);
    foot.textContent = shown.length ? `${shown.length} ${shown.length === 1 ? 'transação' : 'transações'} · total ${brl(total)}` : 'Nenhuma transação neste filtro.';
  };
  draw();
  const opt = (k, l, cur) => h('option', { value: k, selected: cur === k }, l);
  const periodSel = credit && h('select', { class: 'input', 'aria-label': 'Período', onchange: (e) => { v.period = e.target.value; rerender(); } }, opt('open', `Fatura aberta (${ddmm(c.cycleStart)} a ${ddmm(c.cycleEnd)})`, v.period), opt('future', 'Próximas faturas (parcelas futuras)', v.period), opt('past', 'Faturas anteriores', v.period), opt('all', 'Tudo', v.period));
  const ownerSel = credit && h('select', { class: 'input', 'aria-label': 'Filtrar por dono', onchange: (e) => { v.owner = e.target.value; rerender(); } }, opt('', 'De todas as pessoas', v.owner), opt('me', 'Só as minhas', v.owner), ...state.people.map((x) => opt(x.id, x.name, v.owner)));
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Buscar nesta lista', 'aria-label': 'Buscar nesta lista', oninput: (e) => { q = e.target.value.trim().toLowerCase(); draw(); } });
  const kp = (label, cents) => h('div', { class: 'cd' }, h('small', {}, label), h('div', { class: 'big num' }, brl(cents)));
  return h('div', { class: 'cd detail' }, h('div', { class: 'ah' }, h('h4', {}, `Transações do cartão ${c.brand} •••• ${c.last4}${credit ? '' : ` (débito, conta ${state.accounts.find((a) => a.id === c.accountId)?.name ?? '—'})`}`),
    h('button', { class: 'btn sm', onclick: () => addTransaction({ source: `c:${c.id}` }).then((ok) => ok && rerender()) }, 'Nova transação')),
    credit && h('div', { class: 'ledger' }, kp('Fatura aberta, total', c.invoiceCents), kp('Só as suas compras', c.ownInvoiceCents), kp('De outras pessoas', c.othersInvoiceCents)),
    h('div', { class: 'tools' }, periodSel, ownerSel, search),
    h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Data'), h('th', {}, 'Descrição'), h('th', {}, 'Categoria'), h('th', { class: 'n2' }, 'Valor'), h('th', {}))), body)), foot);
}

function importCsv() {
  const input = h('input', { type: 'file', accept: '.csv,text/csv' });
  input.addEventListener('change', async () => {
    const file = input.files[0]; if (!file) return;
    try {
      const rows = (await file.text()).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/[;,](?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '').trim()));
      const parsed = [], skipped = [];
      rows.forEach((c, i) => { const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(c[0]); const date = d ? `${d[3]}-${d[2]}-${d[1]}` : c[0]; const amountCents = parseMoney(c[2]);
        if (/^\d{4}-\d{2}-\d{2}$/.test(date) && c[1] && amountCents) parsed.push({ date, description: c[1], amountCents }); else if (i > 0) skipped.push(i + 1); });
      if (!parsed.length) throw new Error('Nenhuma linha válida. Use o formato: data;descrição;valor (gastos com sinal negativo). Exemplo: 03/12/2026;Padaria;-18,50');
      const r = await api.post('/transactions/import', { rows: parsed.slice(0, 500) });
      toast(`${r.imported} linhas importadas${skipped.length ? `; ${skipped.length} ignoradas (linhas ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? '…' : ''})` : ''}.`); loadBell(); go('transactions');
    } catch (err) { toast(err.message, 'error'); }
  });
  input.click();
}
function connectBank() {
  infoDialog('Conectar um banco', [
    h('p', { class: 'muted' }, 'A conexão direta pelo Open Finance ainda não está disponível no Fino. Quando chegar, funcionará assim:'),
    h('ul', { class: 'hist' }, ['Você escolhe a instituição.', 'O Fino mostra o que será lido: saldos, extratos, faturas e investimentos.', 'Você autoriza no ambiente do próprio banco, sem passar a senha.', 'Você revoga o acesso quando quiser. O Fino só lê: não faz Pix, pagamento nem transferência.'].map((t, i) => h('li', {}, h('b', {}, `${i + 1}.`), t))),
    h('p', { class: 'muted' }, 'Por enquanto, cadastre contas manualmente ou importe o extrato em CSV, em Transações.'),
  ]);
}
const newAgent = () => formDialog({ title: 'Novo agente', note: 'Descreva o que acompanhar. O aviso chega no sino e no histórico.', fields: [{ name: 'name', label: 'Nome do agente', placeholder: 'Ex.: Gasto grande' },
  sel('metric', 'Condição', [{ value: 'tx_above', label: 'Um gasto passar de um valor' }, { value: 'category_month_above', label: 'Uma categoria passar de um valor no mês' }, { value: 'merchant_contains', label: 'Aparecer um estabelecimento' }]),
  { name: 'value', label: 'Valor (R$) ou nome do estabelecimento', placeholder: '500,00 ou Uber' }, sel('categoryId', 'Categoria (se aplicável)', [{ value: '', label: '—' }, ...state.categories.map((c) => ({ value: c.id, label: c.name }))], { required: false })],
onSubmit: async (v) => {
  let rule;
  if (v.metric === 'merchant_contains') rule = { metric: v.metric, text: v.value };
  else { const cents = parseMoney(v.value); if (!cents || cents <= 0) bad('value', 'Informe um valor maior que zero, como 500,00.'); rule = { metric: v.metric, valueCents: cents };
    if (v.metric === 'category_month_above') { if (!v.categoryId) bad('categoryId', 'Escolha a categoria.'); rule.categoryId = v.categoryId; } }
  await api.post('/agents', { name: v.name, rule });
} }).then((ok) => { if (ok) { loadBell(); go('agents', false); } });

// ---------- Componentes ----------
const VISUAL = { duplicate_charges: ['shield', 'c-gold'], daily_spend: ['bolt', 'c-ind'], weekly_summary: ['doc', 'c-green'], monthly_summary: ['trend', 'c-rose'], custom: ['task', 'c-gold'] };
const ruleText = (a) => ({ duplicate_charges: 'Avise se uma cobrança aparecer duas vezes.', daily_spend: `Avise se o gasto do dia passar de ${brl(a.config.limitCents ?? 0)}.`,
  weekly_summary: 'Toda segunda-feira, resuma a semana anterior.', monthly_summary: 'Todo mês, compare o último mês fechado com o anterior.',
  custom: ({ tx_above: `Avise se um gasto passar de ${brl(a.config.rule?.valueCents ?? 0)}.`, category_month_above: `Avise se ${catOf(a.config.rule?.categoryId)?.name ?? 'a categoria'} passar de ${brl(a.config.rule?.valueCents ?? 0)} no mês.`, merchant_contains: `Avise quando aparecer “${a.config.rule?.text}”.` })[a.config.rule?.metric] })[a.kind];

function agentCard(a, notes, onChange) {
  const [icon, cls] = VISUAL[a.kind]; const last = notes.find((n) => n.agentId === a.id);
  const status = h('span'); const setStatus = (on) => { status.className = `ch ${on ? 'ok' : ''}`; status.replaceChildren(...(on ? [h('span', { class: 'pd' }), 'Ativo'] : [I('pause'), 'Pausado'])); }; setStatus(a.enabled);
  const sw = h('input', { type: 'checkbox', checked: a.enabled, 'aria-label': `Agente ${a.name} ativo` });
  sw.addEventListener('change', async () => {
    const on = sw.checked;
    try { await api.patch(`/agents/${a.id}`, { enabled: on }); setStatus(on);
      undoToast(on ? `${a.name} voltou a trabalhar.` : `${a.name} pausado.`, async () => { try { sw.checked = !on; await api.patch(`/agents/${a.id}`, { enabled: !on }); setStatus(!on); } catch (e) { toast(e.message, 'error'); } });
    } catch (e) { sw.checked = !on; toast(e.message, 'error'); }
  });
  return h('div', { class: `cd at tl ${cls}` }, h('div', { class: 'ah' }, h('span', { class: 'av2' }, I(icon)), h('label', { class: 'sw' }, sw, h('i'))), h('b', {}, a.name),
    h('p', {}, h('small', {}, 'Regra'), `“${ruleText(a)}”`), h('p', {}, h('small', {}, 'Canal'), 'Aviso no app'),
    h('p', {}, h('small', {}, 'Última ação'), last ? `${ddmm(last.createdAt.slice(0, 10))}: ${last.title}` : 'Ainda sem ações'), status,
    a.kind === 'daily_spend' && h('button', { class: 'btn o sm', onclick: () => formDialog({ title: 'Limite diário', fields: [moneyField('limit', 'Avisar acima de (R$)', { value: (a.config.limitCents / 100).toFixed(2).replace('.', ',') })], onSubmit: async (v) => { const c = parseMoney(v.limit); if (!c || c <= 0) bad('limit', 'Informe um valor maior que zero.'); await api.patch(`/agents/${a.id}`, { limitCents: c }); } }).then((ok) => ok && onChange?.()) }, 'Editar limite'),
    a.kind === 'custom' && h('button', { class: 'btn danger sm', onclick: async () => { if (await confirmDialog('Excluir agente?', `“${a.name}” deixa de vigiar. O histórico de avisos continua.`, 'Excluir')) { try { await api.del(`/agents/${a.id}`); onChange?.(); } catch (e) { toast(e.message, 'error'); } } } }, 'Excluir'));
}

function approvalCard(req, reload) {
  const box = h('div', { class: 'cd ap' });
  const render = () => {
    if (req.status !== 'pending') {
      box.className = 'cd'; box.replaceChildren(chip(req.status === 'approved' ? 'ok' : 'bad', req.status === 'approved' ? 'check' : 'x', req.status === 'approved' ? 'Aprovada' : 'Recusada'), h('h4', { class: 'mt' }, req.item), h('p', { class: 'lbl num' }, `${brl(req.amountCents)} · ${req.destination}`)); return;
    }
    box.className = 'cd ap'; const left = req.monthLimitCents - req.monthUsedCents - req.amountCents;
    const decide = async (what) => { try { await api.post(`/purchase-requests/${req.id}/${what}`); req.status = what === 'approve' ? 'approved' : 'declined'; render();
      undoToast(what === 'approve' ? 'Compra aprovada. A decisão ficou registrada.' : 'Compra recusada.', async () => { try { await api.post(`/purchase-requests/${req.id}/undo`); req.status = 'pending'; render(); } catch (e) { toast(e.message, 'error'); } }); } catch (e) { toast(e.message, 'error'); } };
    box.replaceChildren(chip('wn', 'alert', 'Aprovação pendente'), h('span', { class: 'lbl' }, `Pedida pelo ${req.agent}`), h('h4', { class: 'mt' }, req.item),
      h('dl', {}, ...[['Valor', brl(req.amountCents), 1], ['Destino', req.destination], ['Pagamento', req.payment], ['Limite por compra', brl(req.perPurchaseLimitCents), 1], ['Limite restante no mês, após esta compra', `${brl(left)} de ${brl(req.monthLimitCents)}`, 1], ['Preço', req.priceChanged ? '▲ O preço mudou desde o pedido' : '✓ Igual ao do pedido']].flatMap(([k, v, n]) => [h('dt', {}, k), h('dd', { class: n ? 'num' : '' }, v)])),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => decide('approve') }, 'Aprovar compra'), h('button', { class: 'btn o', onclick: () => decide('decline') }, 'Recusar')),
      h('p', { class: 'lbl' }, 'Demonstração: o Fino ainda não faz compras reais. A sua decisão fica registrada e pode ser desfeita.'));
  };
  render(); return box;
}

function chatPanel({ compact = false } = {}) {
  const list = h('div', { class: compact ? 'cv' : 'msgs', 'aria-live': 'polite' });
  const input = h('input', { class: 'input', placeholder: 'Pergunte sobre suas finanças', maxlength: 500, 'aria-label': 'Pergunta' }); const send = h('button', { class: 'btn', type: 'submit' }, 'Enviar');
  const bubble = (role, text) => { const b = h('div', { class: `bb ${role === 'user' ? 'bq' : 'ba'}` }, text); if (!compact) { b.className = `bubble ${role}`; } if (compact && role !== 'user') b.style.display = 'block'; list.append(b); return b; };
  const answer = (b, r) => {
    b.replaceChildren(h('span', { class: 'tg' }, I('bolt'), r.by ?? 'Resposta'), h('br'), r.text);
    const data = (r.chart ?? []).filter((v) => v > 0);
    if (data.length > 1) { const mx = Math.max(...data); const bars = h('div', { class: 'mbs', role: 'img', 'aria-label': `Gráfico de apoio: ${data.map((v) => brl(v)).join(', ')}` }); data.forEach((v) => { const i = h('i'); i.style.height = `${Math.max(6, (v / mx) * 100)}%`; bars.append(i); }); b.append(bars); }
    if (r.source) b.append(h('div', { class: 'src' }, `Fonte: ${r.source}`));
  };
  const ask = async (text) => {
    if (!text.trim()) return; bubble('user', text); input.value = ''; send.disabled = true; const wait = bubble('assistant', '…');
    try { answer(wait, await api.post('/chat', { message: text })); } catch (err) { wait.textContent = `${err.message} Tente de novo em instantes.`; } finally { send.disabled = false; input.focus(); }
  };
  const chips = h('div', { class: 'sg' }, ['Quanto gastei este mês?', 'Quanto gastei com mercado?', 'Quais são minhas assinaturas?', 'Resumo da semana', 'Qual foi meu maior gasto?'].map((q) => h('button', { type: 'button', onclick: () => ask(q) }, q)));
  const form = h('form', { class: 'chat', onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, send);
  return { node: h('div', {}, chips, list, form), list, bubble };
}

// ---------- Telas ----------
const screens = {
  async overview() {
    const [ov, cardsRes, notes, agentsRes, reqs, tx] = await Promise.all([api.get('/overview'), api.get('/cards'), api.get('/notifications'), api.get('/agents'), api.get('/purchase-requests'), api.get(`/transactions?limit=5&to=${today()}`)]);
    state.cards = cardsRes.cards;
    if (!state.accounts.length && !ov.series.some((s) => s.expenseCents || s.incomeCents)) return emptyState();
    const next = cardsRes.cards.filter((c) => c.kind === 'credit' && c.invoiceCents > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    const invoiceCard = (c) => {
      if (!c) return h('div', { class: 'cd' }, h('small', {}, 'Próxima fatura de cartão'), h('div', { class: 'big num' }, 'R$ 0,00'), chip('ok', 'check', 'Nenhuma fatura em aberto'));
      return h('button', { class: 'cd klink', type: 'button', 'aria-label': `Próxima fatura, só as suas compras: ${brl(c.ownInvoiceCents)}. Ver transações`, onclick: () => { state.cardSel = c.id; state.cardView = { period: 'open', owner: 'me' }; state.focusDetail = true; go('cards'); } },
        h('small', {}, 'Próxima fatura: só as suas compras'), h('div', { class: 'big num' }, brl(c.ownInvoiceCents)), chip('wn', 'alert', `Vence em ${ddmm(c.dueDate)}`),
        h('small', { class: 'mt' }, `${c.brand} •••• ${c.last4}${c.othersInvoiceCents ? ` · fatura total ${brl(c.invoiceCents)}, com ${brl(c.othersInvoiceCents)} de outras pessoas` : ''}`), h('small', { class: 'klink-go' }, 'Ver as transações ›'));
    };
    const bs = ov.balanceSeries; const sk = h('div'); if (bs.length > 1 && Math.max(...bs) !== Math.min(...bs)) sk.innerHTML = spark(bs, 400, 90, 'gbal');
    const maxW = Math.max(1, ...ov.weekly);
    const cats = ov.byCategory; const top = cats.slice(0, 3); const rest = cats.slice(3).reduce((s, c) => s + c.cents, 0); const total = cats.reduce((s, c) => s + c.cents, 0) || 1;
    const slices = [...top.map((c) => ({ name: c.name, color: c.color, cents: c.cents })), ...(rest ? [{ name: 'Outras', color: '#8c97ad', cents: rest }] : [])];
    const dn = h('div', { class: 'dn', role: 'img', 'aria-label': `Gastos por categoria: ${slices.map((s) => `${s.name} ${Math.round((s.cents / total) * 100)}%`).join(', ')}` });
    let acc = 0; dn.style.background = slices.length ? `conic-gradient(${slices.map((s) => { const a = acc; acc += (s.cents / total) * 100; return `${s.color} ${a}% ${acc}%`; }).join(',')})` : 'var(--ln)';
    const mo = new Date(`${ov.month}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long' });
    const chat = chatPanel({ compact: true });
    return h('div', {},
      h('h1', { class: 'serif' }, `Olá, ${state.user.name.split(' ')[0]}. Aqui está o seu mês.`), h('p', { class: 'sync' }, `Atualizado às ${hhmm()} · ${state.accounts.length} ${state.accounts.length === 1 ? 'conta' : 'contas'}`),
      h('div', { class: 'rowx' }, h('button', { class: 'ib', onclick: () => go('chat') }, I('chat'), 'Perguntar à IA'), h('button', { class: 'ib', onclick: newAgent }, I('bolt'), 'Criar agente'), h('button', { class: 'ib', onclick: connectBank }, I('link'), 'Conectar banco')),
      h('div', { class: 'kp' },
        h('div', { class: 'cd hb' }, h('small', {}, 'Saldo consolidado nas contas'), h('div', { class: 'big num', 'data-count': ov.balanceCents }, brl(ov.balanceCents)), pctChip(bs.at(-1), bs.at(-2), false, 'vs. mês anterior'), sk),
        h('div', { class: 'k2' },
          h('div', { class: 'cd' }, h('small', {}, `Gastos em ${mo}`), h('div', { class: 'big num' }, brl(ov.monthExpenseCents)), pctChip(ov.monthExpenseCents, ov.previousToDateCents, true, 'vs. mesmo período do mês anterior')),
          invoiceCard(next))),
      h('div', { class: 'two' },
        h('div', { class: 'cd' }, h('h4', {}, `Gastos por semana em ${mo}`), h('div', { class: 'bars', role: 'img', 'aria-label': `Gastos por semana: ${ov.weekly.map((v, i) => `semana ${i + 1}, ${brl(v)}`).join('; ')}` },
          ov.weekly.map((v, i) => { const b = h('div', { class: 'bar' }); b.style.height = `${(v / maxW) * 100}%`; return h('div', { class: 'col' }, h('span', { class: 'num' }, brl(v).replace(',00', '')), b, h('span', {}, `Sem ${i + 1}`)); }))),
        reqs.requests[0] ? approvalCard(reqs.requests[0]) : h('div', { class: 'cd' }, h('h4', {}, 'Aprovações'), h('p', { class: 'muted' }, 'Nenhum pedido de compra pendente. Quando um agente pedir, a aprovação aparece aqui com valor, destino e forma de pagamento.'))),
      h('h4', { class: 'sec-h' }, 'Agentes'), h('div', { class: 'ags' }, agentsRes.agents.slice(0, 4).map((a) => agentCard(a, notes.notifications, () => go('overview', false)))),
      h('div', { class: 'two' },
        h('div', { class: 'cd' }, h('h4', {}, 'Transações recentes'), tx.transactions.length ? h('ul', { class: 'ls' }, tx.transactions.map((t) => h('li', {}, h('span', { class: 'ic' }, I(catIcon(t.categoryId))), h('div', {}, h('b', {}, t.merchant), h('small', {}, `${catOf(t.categoryId)?.name ?? 'Sem categoria'} · ${ddmm(t.date)}`)), h('span', { class: `num ${t.amountCents < 0 ? 'neg' : 'pos'}` }, signed(t.amountCents))))) : h('p', { class: 'muted' }, 'Sem transações ainda.')),
        h('div', { class: 'cd' }, h('h4', {}, `Gastos por categoria em ${mo}`), slices.length ? h('div', { class: 'row dn-row' }, dn, h('div', { class: 'lg' }, slices.map((s) => h('span', {}, (() => { const i = h('i'); i.style.background = s.color; return i; })(), `${s.name} · ${Math.round((s.cents / total) * 100)}%`)))) : h('p', { class: 'muted' }, 'Sem gastos neste mês ainda.'))),
      h('div', { class: 'cd' }, h('h4', {}, 'Pergunte à IA ', h('span', { class: 'lbl' }, '· as respostas dizem de onde veio o dado')), chat.node));
  },

  async chat() {
    const { messages } = await api.get('/chat'); const p = chatPanel();
    messages.forEach((m) => p.bubble(m.role, m.content));
    return h('div', { class: 'cd' }, h('div', { class: 'ah' }, h('h4', {}, 'Pergunte à IA ', h('span', { class: 'lbl' }, '· as respostas citam a fonte do dado')),
      messages.length ? h('button', { class: 'btn o sm', onclick: async () => { if (await confirmDialog('Limpar a conversa?', 'O histórico do chat será apagado.', 'Limpar')) { await api.del('/chat'); go('chat', false); } } }, 'Limpar conversa') : null), p.node);
  },

  async transactions() {
    const f = { q: state.q, categoryId: '', ownerId: '', from: '', to: '', offset: 0 }; state.q = ''; const LIMIT = 50;
    const body = h('tbody'); const more = h('button', { class: 'btn o sm', hidden: true }, 'Carregar mais'); const info = h('p', { class: 'sync' });
    const qs = (offset, limit) => { const p = new URLSearchParams({ limit, offset }); for (const k of ['q', 'categoryId', 'ownerId', 'from', 'to']) if (f[k]) p.set(k, f[k]); return p; };
    const load = async (reset) => {
      if (reset) { f.offset = 0; body.replaceChildren(); }
      const r = await api.get(`/transactions?${qs(f.offset, LIMIT)}`); r.transactions.forEach((t) => body.append(row(t)));
      f.offset += r.transactions.length; more.hidden = f.offset >= r.total; info.textContent = r.total ? `${r.total} transações` : 'Nenhuma transação encontrada. Tente outro filtro ou limpe a busca.';
    };
    const row = (t) => {
      const c = h('select', { class: 'cat-select', 'aria-label': `Categoria de ${t.merchant}`, onchange: async (e) => { try { await api.patch(`/transactions/${t.id}`, { categoryId: e.target.value }); toast('Categoria atualizada. O Fino vai lembrar desse estabelecimento.'); load(true); } catch (err) { toast(err.message, 'error'); e.target.value = t.categoryId; } } },
        state.categories.map((k) => h('option', { value: k.id, selected: k.id === t.categoryId }, k.name)));
      return h('tr', {}, h('td', {}, ddmm(t.date)), h('td', {}, h('div', { class: 'catcell' }, h('span', { class: 'ic' }, I(catIcon(t.categoryId))), h('span', {}, t.merchant, t.installment && h('small', { class: 'muted' }, ` ${t.installment.no}/${t.installment.total}`), t.ownerId && h('small', { class: 'muted' }, ` · ${state.people.find((p) => p.id === t.ownerId)?.name ?? ''}`)))), h('td', {}, c),
        h('td', { class: `n2 num ${t.amountCents < 0 ? 'neg' : 'pos'}` }, signed(t.amountCents)),
        h('td', { class: 'n2' }, txActions(t, () => load(true))));
    };
    const reload = () => load(true).catch((e) => toast(e.message, 'error'));
    let timer; const search = h('input', { class: 'input', type: 'search', value: f.q, placeholder: 'Buscar estabelecimento', 'aria-label': 'Buscar', oninput: (e) => { clearTimeout(timer); timer = setTimeout(() => { f.q = e.target.value; reload(); }, 250); } });
    const catSel = h('select', { class: 'input', 'aria-label': 'Filtrar por categoria', onchange: (e) => { f.categoryId = e.target.value; reload(); } }, h('option', { value: '' }, 'Todas as categorias'), state.categories.map((c) => h('option', { value: c.id }, c.name)));
    const ownSel = h('select', { class: 'input', 'aria-label': 'Filtrar por dono da compra', onchange: (e) => { f.ownerId = e.target.value; reload(); } }, h('option', { value: '' }, 'Todas as pessoas'), h('option', { value: 'me' }, 'Só as minhas'), state.people.map((p) => h('option', { value: p.id }, p.name)));
    const from = h('input', { class: 'input', type: 'date', 'aria-label': 'De', onchange: (e) => { f.from = e.target.value; reload(); } }), to = h('input', { class: 'input', type: 'date', 'aria-label': 'Até', onchange: (e) => { f.to = e.target.value; reload(); } });
    const exportCsv = async () => {
      try { const lines = ['Data;Descrição;Categoria;Valor']; for (let off = 0; ; off += 200) { const r = await api.get(`/transactions?${qs(off, 200)}`); r.transactions.forEach((t) => lines.push([t.date, `"${t.merchant.replace(/"/g, '""')}"`, catOf(t.categoryId)?.name ?? '', (t.amountCents / 100).toFixed(2).replace('.', ',')].join(';'))); if (off + 200 >= r.total) break; }
        const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })), download: `transacoes-${today()}.csv` }); document.body.append(a); a.click(); a.remove(); toast(`${lines.length - 1} transações exportadas.`);
      } catch (e) { toast(e.message, 'error'); }
    };
    await load(true); more.addEventListener('click', () => load(false));
    return h('div', {}, h('div', { class: 'tools' }, search, catSel, state.people.length ? ownSel : null, from, to, h('button', { class: 'btn sm', onclick: () => addTransaction().then((ok) => ok && reload()) }, 'Nova transação'), h('button', { class: 'btn o sm', onclick: importCsv }, 'Importar CSV'), h('button', { class: 'btn o sm', onclick: exportCsv }, 'Exportar CSV')),
      h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Data'), h('th', {}, 'Descrição'), h('th', {}, 'Categoria'), h('th', { class: 'n2' }, 'Valor'), h('th', {}))), body)), info, more);
  },

  async recurring() {
    const [{ installments: ins }, { subscriptions: subs }] = await Promise.all([api.get('/installments'), api.get('/subscriptions')]);
    const month = subs.reduce((s, x) => s + x.amountCents, 0), open = ins.filter((i) => !i.done).reduce((s, i) => s + i.remainingCents, 0);
    const bar = (i) => { const b = h('span'); b.dataset.w = `${(i.paid / i.total) * 100}%`; return b; };
    const root = h('div', {}, h('div', { class: 'ledger' }, h('div', { class: 'cd' }, h('small', {}, 'Assinaturas por mês'), h('div', { class: 'big num' }, brl(month))), h('div', { class: 'cd' }, h('small', {}, 'Assinaturas por ano'), h('div', { class: 'big num' }, brl(month * 12))), h('div', { class: 'cd' }, h('small', {}, 'Falta pagar em parcelas'), h('div', { class: 'big num' }, brl(open)))),
      h('h4', { class: 'sec-h' }, 'Assinaturas'), table([['Serviço'], ['Última cobrança'], ['Próxima'], ['Por mês', 1], ['Por ano', 1]], subs.map((s) => h('tr', {}, h('td', {}, s.merchant), h('td', {}, ddmm(s.lastDate)), h('td', {}, ddmm(s.nextDate)), h('td', { class: 'n2 num' }, brl(s.amountCents)), h('td', { class: 'n2 num' }, brl(s.yearlyCents)))), 'Ainda não encontrei cobranças recorrentes. Preciso de pelo menos três cobranças mensais parecidas do mesmo estabelecimento.'),
      h('h4', { class: 'sec-h' }, 'Parcelas'), table([['Compra'], ['Progresso'], ['Parcela', 1], ['Falta pagar', 1], ['Próxima', 1]], ins.map((i) => h('tr', {}, h('td', {}, i.description), h('td', {}, `${i.paid} de ${i.total}`, h('div', { class: 'progress' }, bar(i))), h('td', { class: 'n2 num' }, brl(i.installmentCents)), h('td', { class: 'n2 num' }, i.done ? 'Quitado' : brl(i.remainingCents)), h('td', { class: 'n2' }, ddmm(i.nextDate) || '—'))), 'Nenhuma compra parcelada. Ao adicionar uma transação, informe o número de parcelas.'));
    queueMicrotask(() => animateIn(root)); return root;
  },

  async categories() {
    const ov = await api.get('/overview'); const spent = new Map(ov.byCategory.map((c) => [c.categoryId, c.cents]));
    return h('div', {}, h('div', { class: 'tools' }, h('button', { class: 'btn sm', onclick: () => formDialog({ title: 'Nova categoria', fields: [{ name: 'name', label: 'Nome' }, { name: 'color', label: 'Cor', type: 'color', value: '#cdaa80' }, sel('kind', 'Tipo', [{ value: 'expense', label: 'Gasto' }, { value: 'income', label: 'Entrada' }])], onSubmit: async (v) => { await api.post('/categories', v); await refs(); } }).then((ok) => ok && go('categories', false)) }, 'Nova categoria')),
      table([['Categoria'], ['Tipo'], ['Neste mês', 1], ['']], state.categories.map((c) => h('tr', {}, h('td', {}, h('div', { class: 'catcell' }, h('span', { class: 'ic' }, I(CAT_ICON[c.name] ?? 'tag')), c.name)), h('td', {}, c.kind === 'income' ? 'Entrada' : 'Gasto'), h('td', { class: 'n2 num' }, brl(spent.get(c.id) ?? 0)),
        h('td', { class: 'n2' }, h('button', { class: 'btn o sm', onclick: async () => { if (await confirmDialog('Excluir categoria?', `As transações de “${c.name}” ficam sem categoria.`, 'Excluir')) { try { await api.del(`/categories/${c.id}`); await refs(); go('categories', false); } catch (e) { toast(e.message, 'error'); } } } }, 'Excluir')))), 'Sem categorias.'));
  },

  async agents() {
    const [{ agents }, { notifications }] = await Promise.all([api.get('/agents'), api.get('/notifications')]);
    return h('div', {}, h('div', { class: 'tools' }, h('button', { class: 'btn sm', onclick: newAgent }, 'Novo agente'), h('span', { class: 'sync' }, 'Cada agente tem uma chave liga/desliga. Pausar não apaga o histórico.')),
      h('div', { class: 'ags' }, agents.map((a) => agentCard(a, notifications, () => go('agents', false)))),
      h('h4', { class: 'sec-h' }, 'O que os agentes fizeram'), notifications.length ? h('div', { class: 'cd' }, h('ul', { class: 'hist' }, notifications.map((n) => h('li', {}, h('time', {}, ddmm(n.createdAt.slice(0, 10))), h('div', {}, h('b', {}, `${n.agentName ?? 'Agente'}: ${n.title}`), h('p', { class: 'muted' }, n.body)))))) : h('p', { class: 'muted' }, 'Nenhum aviso ainda. Quando um agente encontrar algo, o motivo aparece aqui.'));
  },

  async tasks() { return soon('Tarefas', 'Aqui ficarão as tarefas que o Fino executa por você, com progresso, arquivos gerados e cartões de aprovação como o do Início. Hoje o Fino só lê os seus dados e responde no chat. Nada é executado sem a sua aprovação.', 'task'); },
  async budget() { return budgetScreen({ reload: () => go('budget', false, true) }); },

  async invest() { return investScreen({ reload: () => go('invest', false), refs }); },

  async cards() {
    const [{ cards }, { accounts }] = await Promise.all([api.get('/cards'), api.get('/accounts')]); state.cards = cards; state.accounts = accounts;
    const KIND = { checking: 'Conta corrente', savings: 'Poupança', credit_card: 'Cartão', investment: 'Investimento' };
    const accName = (id) => accounts.find((a) => a.id === id)?.name ?? 'sem conta';
    const card = (c) => {
      if (c.kind === 'debit') return h('div', { class: 'credit' }, h('div', { class: 'brand' }, h('span', {}, c.brand), h('span', {}, 'Débito')), h('div', { class: 'cn num' }, `•••• •••• •••• ${c.last4}`), h('div', { class: 'meta' }, h('span', {}, `Conta: ${accName(c.accountId)}`)));
      const used = c.limitCents ? Math.min(100, ((c.invoiceCents + c.futureCents) / c.limitCents) * 100) : 0; const bar = h('span'); bar.dataset.w = `${used}%`;
      return h('div', { class: 'credit' }, h('div', { class: 'brand' }, h('span', {}, `${c.brand} · Crédito`), h('span', { class: 'num' }, brl(c.invoiceCents))), h('div', { class: 'cn num' }, `•••• •••• •••• ${c.last4}`), h('div', {}, h('div', { class: 'progress' }, bar), h('div', { class: 'meta' }, h('span', { class: 'num' }, `Disponível ${brl(c.availableCents)}`), h('span', {}, `Vence ${ddmm(c.dueDate)}`))), h('div', { class: 'meta' }, h('span', { class: 'num' }, `Parcelas futuras ${brl(c.futureCents)}`), h('span', {}, `Fecha dia ${c.closingDay}`)));
    };
    const newCard = () => formDialog({ title: 'Novo cartão', fields: [
      sel('kind', 'Tipo', [{ value: 'credit', label: 'Crédito' }, { value: 'debit', label: 'Débito' }]),
      { name: 'brand', label: 'Bandeira', placeholder: 'Visa' }, { name: 'last4', label: 'Últimos 4 dígitos', inputmode: 'numeric' },
      sel('accountId', 'Conta do cartão (obrigatória no débito)', [{ value: '', label: '—' }, ...accounts.filter((a) => a.kind === 'checking' || a.kind === 'savings').map((a) => ({ value: a.id, label: a.name }))], { required: false }),
      moneyField('limit', 'Limite (R$), só no crédito', { required: false }), { name: 'closingDay', label: 'Dia de fechamento, só no crédito', type: 'number', min: 1, max: 31, required: false }, { name: 'dueDay', label: 'Dia de vencimento, só no crédito', type: 'number', min: 1, max: 31, required: false }],
    onSubmit: async (v) => {
      if (v.kind === 'debit') { if (!v.accountId) bad('accountId', 'Escolha a conta do cartão de débito.'); await api.post('/cards', { kind: 'debit', brand: v.brand, last4: v.last4, accountId: v.accountId }); }
      else {
        const limitCents = parseMoney(v.limit); if (limitCents === null) bad('limit', 'Informe o limite, como 5000,00.');
        if (!v.closingDay) bad('closingDay', 'Informe o dia de fechamento.'); if (!v.dueDay) bad('dueDay', 'Informe o dia de vencimento.');
        await api.post('/cards', { kind: 'credit', brand: v.brand, last4: v.last4, limitCents, closingDay: Number(v.closingDay), dueDay: Number(v.dueDay) });
      }
      await refs();
    } }).then((ok) => ok && go('cards', false));
    const adjust = (a) => formDialog({ title: `Ajustar saldo: ${a.name}`, note: 'Informe o saldo real de agora. As próximas transações somam ou subtraem a partir dele.', fields: [moneyField('balance', 'Saldo atual (R$)', { value: (a.balanceCents / 100).toFixed(2).replace('.', ',') })],
      onSubmit: async (v) => { const c = parseMoney(v.balance); if (c === null) bad('balance', 'Informe um valor, como 1500,00.'); await api.patch(`/accounts/${a.id}`, { balanceCents: c }); await refs(); } }).then((ok) => ok && go('cards', false));
    const pick = (c) => {
      const el = card(c); const choose = () => { state.cardSel = state.cardSel === c.id ? null : c.id; state.cardView = { period: 'open', owner: '' }; go('cards', false, true); };
      el.classList.add('pick'); if (state.cardSel === c.id) el.classList.add('sel');
      el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-pressed', String(state.cardSel === c.id)); el.setAttribute('aria-label', `Cartão ${c.brand} final ${c.last4}. Ver transações`);
      el.addEventListener('click', choose); el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } }); return el;
    };
    if (state.cardSel && !cards.some((c) => c.id === state.cardSel)) state.cardSel = null;
    const detail = await cardDetail(cards.find((c) => c.id === state.cardSel));
    if (state.focusDetail) { state.focusDetail = false; setTimeout(() => document.querySelector('.detail')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }), 200); }
    const root = h('div', {}, h('div', { class: 'tools' }, h('button', { class: 'btn sm', onclick: newCard }, 'Novo cartão'),
      h('button', { class: 'btn o sm', onclick: () => formDialog({ title: 'Nova conta', fields: [{ name: 'name', label: 'Nome', placeholder: 'Ex.: Santander' }, sel('kind', 'Tipo', Object.entries(KIND).map(([value, label]) => ({ value, label }))), moneyField('balance', 'Saldo atual (R$)', { value: '0,00' })],
        onSubmit: async (v) => { const balanceCents = parseMoney(v.balance); if (balanceCents === null) bad('balance', 'Informe um valor, como 1500,00.'); await api.post('/accounts', { name: v.name, kind: v.kind, balanceCents }); await refs(); } }).then((ok) => ok && go('cards', false)) }, 'Nova conta')),
    cards.length ? h('div', { class: 'cards-row' }, cards.map(pick)) : h('p', { class: 'muted' }, 'Nenhum cartão cadastrado.'), detail, h('h4', { class: 'sec-h' }, 'Contas'),
    table([['Conta'], ['Tipo'], ['Origem'], ['Saldo', 1], ['']], accounts.map((a) => h('tr', {}, h('td', {}, a.name), h('td', {}, KIND[a.kind]), h('td', {}, a.provider === 'manual' ? 'Manual' : a.provider === 'demo' ? 'Exemplo' : 'Open Finance'), h('td', { class: 'n2 num' }, brl(a.balanceCents)),
      h('td', { class: 'n2' }, h('div', { class: 'row' }, h('button', { class: 'btn o sm', onclick: () => adjust(a) }, 'Ajustar saldo'), h('button', { class: 'btn o sm', onclick: async () => { if (await confirmDialog('Excluir conta?', `“${a.name}”. As transações continuam, sem conta associada.`, 'Excluir')) { try { await api.del(`/accounts/${a.id}`); await refs(); go('cards', false); } catch (e) { toast(e.message, 'error'); } } } }, 'Excluir'))))), 'Nenhuma conta cadastrada.'));
    queueMicrotask(() => animateIn(root)); return root;
  },

  async people() {
    const { people } = await api.get('/people'); state.people = people;
    const addPerson = () => formDialog({ title: 'Nova pessoa', note: 'Quem usa o seu cartão de crédito. Cada pessoa ganha uma aba com as compras e o total do mês.', submitLabel: 'Adicionar', fields: [{ name: 'name', label: 'Nome' }],
      onSubmit: async (v) => { await api.post('/people', { name: v.name }); } }).then((ok) => { if (ok) go('people', false); });
    if (!people.length) return h('div', { class: 'empty' }, h('h2', { class: 'serif' }, 'Quem usa o seu cartão?'), h('p', { class: 'muted' }, 'Cadastre as pessoas. Ao lançar uma compra no cartão de crédito, escolha o dono: a compra vai para a aba dele e você exporta o mês em planilha.'), h('button', { class: 'btn', onclick: addPerson }, 'Cadastrar a primeira pessoa'));
    const now = new Date(); state.pm ??= `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (!people.some((p) => p.id === state.pp)) state.pp = people[0].id;
    const person = people.find((p) => p.id === state.pp); const [y, m] = state.pm.split('-').map(Number);
    const from = `${state.pm}-01`, to = `${state.pm}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
    const list = []; for (let off = 0; ; off += 200) { const r = await api.get(`/transactions?ownerId=${person.id}&from=${from}&to=${to}&limit=200&offset=${off}`); list.push(...r.transactions); if (off + 200 >= r.total) break; }
    list.sort((a, b) => a.date.localeCompare(b.date));
    const total = list.reduce((s, t) => s - t.amountCents, 0); const parcela = (t) => (t.installment ? `${t.installment.no}/${t.installment.total}` : '');
    const exportCsv = () => {
      const q = (x) => `"${String(x).replace(/"/g, '""')}"`; const num = (c) => (c / 100).toFixed(2).replace('.', ',');
      const lines = ['Data;Descrição;Parcela;Valor', ...list.map((t) => [fmtDate(t.date), q(t.merchant), parcela(t), num(-t.amountCents)].join(';')), `;;Total;${num(total)}`];
      const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })), download: `compras-${person.name.toLowerCase().replace(/\s+/g, '-')}-${state.pm}.csv` });
      document.body.append(a); a.click(); a.remove(); toast(`Planilha de ${person.name} exportada.`);
    };
    const mes = new Date(y, m - 1, 15).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return h('div', {}, h('div', { class: 'tools' }, h('div', { class: 'tabs', role: 'tablist' }, people.map((p) => h('button', { role: 'tab', 'aria-selected': String(p.id === state.pp), onclick: () => { state.pp = p.id; go('people', false); } }, p.name))),
      h('button', { class: 'btn o sm', onclick: addPerson }, '+ Nova pessoa'),
      h('input', { class: 'input', type: 'month', value: state.pm, 'aria-label': 'Mês', onchange: (e) => { if (e.target.value) { state.pm = e.target.value; go('people', false); } } })),
      h('div', { class: 'cd' }, h('small', {}, `Total de ${person.name} em ${mes}`), h('div', { class: 'big num' }, brl(total)), h('p', { class: 'muted' }, 'As parcelas aparecem no mês em que vencem. Essas compras entram na fatura do cartão, mas não nos seus gastos.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: exportCsv, disabled: !list.length }, 'Exportar planilha'), h('button', { class: 'btn o', onclick: () => addTransaction().then((ok) => ok && go('people', false)) }, 'Nova compra'),
          h('button', { class: 'btn danger', onclick: async () => { if (await confirmDialog('Remover pessoa?', `${person.name} sai da lista. Só é possível se não houver compras registradas.`, 'Remover')) { try { await api.del(`/people/${person.id}`); state.pp = null; go('people', false); } catch (e) { toast(e.message, 'error'); } } } }, 'Remover pessoa'))),
      h('br'), table([['Data'], ['Descrição'], ['Parcela'], ['Valor', 1], ['']], list.map((t) => h('tr', {}, h('td', {}, ddmm(t.date)), h('td', {}, t.merchant), h('td', {}, parcela(t)), h('td', { class: 'n2 num' }, brl(-t.amountCents)), h('td', { class: 'n2' }, txActions(t, () => go('people', false, true))))), `Nenhuma compra de ${person.name} em ${mes}.`));
  },

  async connections() {
    const { accounts } = await api.get('/accounts'); const KIND = { demo: 'Dados de exemplo', manual: 'Cadastro manual', open_finance: 'Open Finance' };
    return h('div', {}, h('div', { class: 'cd' }, h('div', { class: 'empty' }, h('span', { class: 'ico' }, I('link')), h('h2', { class: 'serif' }, 'Conexões com bancos'), chip('wn', 'clock', 'Open Finance em breve'),
      h('p', { class: 'muted' }, 'Quando a conexão estiver ativa, o Fino só lê saldos, extratos e faturas. Você autoriza no banco e revoga quando quiser. Hoje as contas são cadastradas à mão ou por CSV.'), h('button', { class: 'btn', onclick: connectBank }, 'Ver como vai funcionar'))),
    h('h4', { class: 'sec-h' }, 'Contas no Fino'), table([['Conta'], ['Origem'], ['Status']], accounts.map((a) => h('tr', {}, h('td', {}, a.name), h('td', {}, KIND[a.provider] ?? a.provider), h('td', {}, chip('ok', 'check', 'Ativa')))), 'Nenhuma conta ainda. Cadastre uma em Cartões, ou carregue os dados de exemplo no Início.'));
  },

  async account() {
    return h('div', { class: 'cd' }, h('h4', {}, 'Seus dados'), h('p', {}, h('b', {}, state.user.name)), h('p', { class: 'muted' }, state.user.email), h('br'),
      h('div', { class: 'row' }, h('a', { class: 'btn o', href: '/api/me/export' }, 'Exportar meus dados (JSON)'), h('button', { class: 'btn o', onclick: toggleTheme }, 'Alternar tema'), h('button', { class: 'btn o', onclick: logout }, 'Sair')),
      h('br'), h('h4', {}, 'Excluir conta'), h('p', { class: 'muted' }, 'Apaga a conta e todos os registros, de forma permanente. Exporte antes se quiser guardar uma cópia.'), h('br'), h('button', { class: 'btn danger', onclick: deleteAccount }, 'Excluir minha conta'));
  },

  async help() {
    const faq = [['Como importo meu extrato?', 'Em Transações, toque em “Importar CSV”. O arquivo precisa de três colunas: data, descrição e valor. Gastos têm sinal negativo. Exemplo: 03/12/2026;Padaria;-18,50.'],
      ['Como o Fino categoriza os gastos?', 'Por palavras-chave do estabelecimento. Se errar, troque a categoria na lista: o Fino aprende e aplica aos próximos lançamentos do mesmo lugar.'],
      ['O Fino movimenta o meu dinheiro?', 'Não. Ele não faz Pix, pagamentos nem transferências. O cartão de aprovação do Início mostra como será o portão de aprovação quando houver ações com dinheiro.'],
      ['Meus dados estão seguros?', 'Valores, descrições, estabelecimentos, e-mail e chat são cifrados com AES-256-GCM no banco. Sua senha nunca é guardada.'],
      ['Como pauso um agente?', 'Em Agentes, use a chave do cartão. Você pode desfazer logo em seguida.'], ['Como apago a minha conta?', 'Em Conta, toque em “Excluir minha conta”. Todos os registros são removidos.']];
    return h('div', { class: 'cd' }, h('h4', {}, 'Perguntas frequentes'), ...faq.map(([q, a]) => h('details', { class: 'faq' }, h('summary', {}, q), h('p', {}, a))));
  },
};
const emptyState = () => h('div', { class: 'empty' }, h('h1', { class: 'serif' }, `Olá, ${state.user.name.split(' ')[0]}. Vamos começar.`),
  h('p', { class: 'muted' }, 'Ainda não há movimentações. Carregue dados de exemplo para explorar tudo, ou adicione a primeira transação. Você pode apagar tudo depois, em Conta.'),
  h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { await api.post('/demo'); toast('Dados de exemplo carregados.'); await refs(); go('overview', false); loadBell(); } catch (err) { toast(err.message, 'error'); e.target.disabled = false; } } }, 'Carregar dados de exemplo'),
    h('button', { class: 'btn o', onclick: () => addTransaction().then((ok) => ok && go('overview', false)) }, 'Adicionar transação'), h('button', { class: 'btn o', onclick: importCsv }, 'Importar CSV')),
  h('p', { class: 'lbl' }, 'Seus dados ficam criptografados. O Fino só lê o que você cadastrar.'));

// ---------- Navegação ----------
let token = 0;
async function go(name, push = true, keep = false) {
  const y = scrollY;
  if (!screens[name]) name = 'overview'; const my = ++token;
  document.querySelectorAll('[data-v]').forEach((b) => { if (b.dataset.v === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  document.title = `${TITLES[name]} · Fino`; if (push) history.pushState(null, '', `#${name}`);
  const view = $('#view'); view.replaceChildren(h('div', { class: 'skeleton' }));
  try {
    if (!state.categories.length) await refs();
    const node = await screens[name](); if (my !== token) return;
    if (name !== 'overview' && name !== 'chat') node.prepend?.(h('h1', { class: 'serif page-h' }, TITLES[name]));
    view.replaceChildren(node); if (name === 'overview') animateIn(view); scrollTo(0, keep ? y : 0);
  } catch (err) { if (my === token) view.replaceChildren(errorPanel(err, () => go(name, false))); }
}
const navBtn = ([k, icon, label, isSoon]) => h('button', { class: 'nv', 'data-v': k, onclick: () => go(k) }, I(icon), label, isSoon && h('span', { class: 'soon' }, 'em breve'));
$('#nv').append(...NAV.map((n) => (n ? navBtn(n) : h('hr'))));
const MORE = ['cards', 'people', 'invest', 'recurring', 'budget', 'categories', 'tasks', 'connections', 'account', 'help'];
$('#bn').append(...[['overview', 'home', 'Início'], ['transactions', 'list', 'Transações'], ['chat', 'chat', 'Chat', 'c'], ['agents', 'bolt', 'Agentes']].map(([k, i, l, c]) => h('button', { 'data-v': k, class: c, onclick: () => go(k) }, I(i), l)),
  h('button', { onclick: () => { const dlg = h('dialog', {}, h('div', { class: 'box' }, h('h2', { class: 'serif' }, 'Mais'), h('div', { class: 'more-list' }, MORE.map((k) => { const n = NAV.find((x) => x && x[0] === k); return h('button', { onclick: () => { dlg.close(); go(k); } }, I(n[1]), n[2]); })), h('div', { class: 'form-actions' }, h('button', { class: 'btn o', onclick: () => dlg.close() }, 'Fechar')))); dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal(); } }, I('dots'), 'Mais'));
addEventListener('popstate', () => go(location.hash.slice(1), false));

// ---------- Topo ----------
async function loadBell() {
  try {
    const { notifications } = await api.get('/notifications'); const unread = notifications.filter((n) => !n.read).length;
    $('#count').textContent = unread; $('#count').hidden = !unread; $('#bell').setAttribute('aria-label', unread ? `Avisos: ${unread} novos` : 'Avisos');
    $('#pop').replaceChildren(...(notifications.length ? notifications.slice(0, 8).map((n) => h('article', { class: n.read ? '' : 'unread' }, h('h4', {}, n.title), h('p', {}, n.body), h('small', { class: 'muted' }, `${n.agentName ?? 'Agente'} · ${ddmm(n.createdAt.slice(0, 10))}`))) : [h('article', {}, h('p', {}, 'Nenhum aviso por enquanto.'))]),
      ...(unread ? [h('button', { class: 'btn o sm', onclick: async () => { await api.post('/notifications/read-all'); loadBell(); } }, 'Marcar como lidos')] : []));
  } catch { /* o sino é secundário: as telas mostram os próprios erros */ }
}
$('#bell').addEventListener('click', () => { const p = $('#pop'); p.hidden = !p.hidden; $('#bell').setAttribute('aria-expanded', String(!p.hidden)); });
document.addEventListener('click', (e) => { if (!e.target.closest('#pop,#bell')) { $('#pop').hidden = true; $('#bell').setAttribute('aria-expanded', 'false'); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#pop').hidden = true; });
$('#gsearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.q = e.target.value.trim(); e.target.value = ''; go('transactions'); } });
$('#eye').addEventListener('click', (e) => { const on = document.body.classList.toggle('hide'); e.currentTarget.setAttribute('aria-pressed', String(on)); e.currentTarget.textContent = on ? 'Mostrar saldos' : 'Ocultar saldos'; });
$('#th').addEventListener('click', toggleTheme); $('#avatar').addEventListener('click', () => go('account'));

async function logout() { try { await api.post('/logout'); } finally { location.href = '/'; } }
async function deleteAccount() {
  if (!(await confirmDialog('Excluir sua conta?', 'Todos os seus dados serão apagados de forma permanente. Exporte antes, se quiser guardar uma cópia.', 'Excluir tudo'))) return;
  try { await api.del('/me'); location.href = '/'; } catch (e) { toast(e.message, 'error'); }
}
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); toast('Algo inesperado aconteceu. Tente de novo.', 'error'); });

(async () => {
  try { const { user } = await api.get('/me'); state.user = user; $('#avatar').textContent = user.name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase(); } catch { return; }
  initHover(); loadBell(); go(location.hash.slice(1) || 'overview', false);
})();
