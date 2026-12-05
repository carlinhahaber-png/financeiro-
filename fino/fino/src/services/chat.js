import { config } from '../config.js';
import { overview, subscriptions, installments } from './insights.js';
import { loadTx, loadCategories } from './store.js';
import { brl } from './agents.js';
import { today, addDays, weekStart, monthStart } from '../utils/dates.js';
import { log } from '../utils/logger.js';

const norm = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const spent = (txs) => -txs.filter((t) => t.amountCents < 0).reduce((s, t) => s + t.amountCents, 0);

/** Respostas locais, por regras. Funcionam sem chave de API e sem enviar dados a terceiros. */
function localAnswer(db, user, message) {
  const R = (text, source, chart) => ({ text, source, chart: chart ?? null, by: 'Assistente do Fino (regras locais)' });
  const q = norm(message);
  const now = today();
  const ov = overview(db, user);

  if (/semana/.test(q)) {
    const start = addDays(weekStart(now), -7), end = addDays(weekStart(now), -1);
    const w = loadTx(db, user, { from: start, to: end });
    return R(`Na semana passada (${start} a ${end}) você gastou ${brl(spent(w))} em ${w.filter((t) => t.amountCents < 0).length} movimentações.`, `transações de ${start} a ${end}`, ov.weekly);
  }
  if (/assinatura/.test(q)) {
    const subs = subscriptions(db, user);
    if (!subs.length) return R('Não encontrei assinaturas recorrentes ainda. Preciso de pelo menos três cobranças mensais parecidas.', 'Parcelas e assinaturas');
    return R(`Você tem ${subs.length} assinaturas, somando ${brl(subs.reduce((s, x) => s + x.amountCents, 0))} por mês: ${subs.map((s) => `${s.merchant} (${brl(s.amountCents)})`).join(', ')}. Eu não cancelo nada sozinho.`, 'Parcelas e assinaturas · últimos 8 meses', subs.map((x) => x.amountCents));
  }
  if (/parcela|parcelad/.test(q)) {
    const open = installments(db, user).filter((i) => !i.done);
    if (!open.length) return R('Você não tem parcelamentos em aberto.', 'Parcelas e assinaturas');
    return R(`Faltam ${brl(open.reduce((s, i) => s + i.remainingCents, 0))} em ${open.length} parcelamentos: ${open.map((i) => `${i.description} (${i.paid}/${i.total})`).join(', ')}.`, 'Parcelas e assinaturas', open.map((i) => i.remainingCents));
  }
  if (/maior|mais caro/.test(q)) {
    const m = loadTx(db, user, { from: monthStart(now), to: now }).filter((t) => t.amountCents < 0).sort((a, b) => a.amountCents - b.amountCents)[0];
    return R(m ? `Seu maior gasto deste mês foi ${m.merchant}: ${brl(-m.amountCents)} em ${m.date}.` : 'Ainda não há gastos neste mês.', `transações de ${monthStart(now)} a ${now}`);
  }
  const cat = loadCategories(db, user.id).find((c) => q.includes(norm(c.name)));
  if (cat && /gast|quanto/.test(q)) {
    const v = ov.byCategory.find((c) => c.categoryId === cat.id)?.cents ?? 0;
    return R(`Em ${cat.name} você gastou ${brl(v)} neste mês.`, `transações do mês, categoria ${cat.name}`, ov.weekly);
  }
  if (/saldo/.test(q)) return R(`O saldo somado das suas contas é ${brl(ov.balanceCents)}.`, 'Cartões e contas', ov.balanceSeries);
  if (/gast|mes|quanto/.test(q)) {
    const top = ov.byCategory[0];
    const diff = ov.previousExpenseCents ? Math.round(((ov.monthExpenseCents - ov.previousExpenseCents) / ov.previousExpenseCents) * 100) : null;
    return R(`Neste mês você gastou ${brl(ov.monthExpenseCents)}${diff === null ? '' : `, ${Math.abs(diff)}% ${diff >= 0 ? 'a mais' : 'a menos'} que no mês anterior`}, e recebeu ${brl(ov.monthIncomeCents)}.${top ? ` A categoria que mais pesou foi ${top.name}, com ${brl(top.cents)}.` : ''}`, `transações de ${monthStart(now)} a ${now}`, ov.weekly);
  }
  return R('Ainda não sei responder a isso. Posso falar de gastos do mês, de uma categoria, da semana, assinaturas, parcelas, maior gasto e saldo. Por exemplo: "quanto gastei com mercado?".', 'nenhum dado consultado');
}

/** Com ANTHROPIC_API_KEY, envia apenas totais agregados (nunca descrições nem valores individuais). */
async function remoteAnswer(db, user, message, history) {
  const ov = overview(db, user);
  const context = {
    mes: ov.month, gastoMes: brl(ov.monthExpenseCents), receitaMes: brl(ov.monthIncomeCents), gastoMesAnterior: brl(ov.previousExpenseCents),
    porCategoria: ov.byCategory.map((c) => `${c.name}: ${brl(c.cents)}`),
    assinaturas: subscriptions(db, user).map((s) => `${s.merchant}: ${brl(s.amountCents)}/mês`),
    parcelasEmAberto: installments(db, user).filter((i) => !i.done).map((i) => `${i.description}: faltam ${brl(i.remainingCents)}`),
  };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json', 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: config.anthropicModel, max_tokens: 600,
      system: 'Você é um assistente financeiro pessoal. Responda em português do Brasil, de forma curta e clara, usando só os dados fornecidos. Não recomende compra ou venda de investimentos. Se faltar dado, diga isso.\nDados do usuário: ' + JSON.stringify(context),
      messages: [...history.slice(-8), { role: 'user', content: message }],
    }),
  });
  if (!res.ok) throw new Error(`API respondeu ${res.status}`);
  const data = await res.json();
  const text = data.content?.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return text ? { text, source: 'totais do mês, categorias, assinaturas e parcelas (sem descrições de transações)', chart: ov.weekly, by: 'Resposta da IA' } : null;
}

export async function answer(db, user, message, history) {
  if (config.anthropicKey) {
    try {
      const r = await remoteAnswer(db, user, message, history);
      if (r) return r;
    } catch (err) {
      log.warn('chat remoto falhou, usando respostas locais', { err: String(err) });
    }
  }
  return localAnswer(db, user, message);
}
