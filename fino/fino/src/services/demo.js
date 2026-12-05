import { id, insertTransaction, categorize } from './store.js';
import { today, addDays, addMonths, clampDay } from '../utils/dates.js';

/** Dados de exemplo determinísticos: 6 meses com renda, assinaturas, parcelas, mercado e uma cobrança duplicada. */
export function seedDemo(db, user) {
  const { codec } = user;
  const accId = id(), saveId = id(), cardAcc = id(), cardId = id();
  db.transaction(() => {
    const acc = db.prepare('INSERT INTO accounts (id, user_id, kind, name_enc, balance_enc, provider) VALUES (?,?,?,?,?,?)');
    acc.run(accId, user.id, 'checking', codec.enc('Conta corrente', 'accounts', 'name', accId), codec.enc(482035, 'accounts', 'balance', accId), 'demo');
    acc.run(saveId, user.id, 'savings', codec.enc('Reserva', 'accounts', 'name', saveId), codec.enc(1250000, 'accounts', 'balance', saveId), 'demo');
    acc.run(cardAcc, user.id, 'credit_card', codec.enc('Cartão Visa', 'accounts', 'name', cardAcc), codec.enc(0, 'accounts', 'balance', cardAcc), 'demo');
    db.prepare('INSERT INTO cards (id, user_id, account_id, brand, last4_enc, limit_enc, closing_day, due_day) VALUES (?,?,?,?,?,?,?,?)')
      .run(cardId, user.id, cardAcc, 'Visa', codec.enc('2381', 'cards', 'last4', cardId), codec.enc(800000, 'cards', 'limit', cardId), 8, 15);
  })();

  const prId = id();
  db.prepare('INSERT INTO purchase_requests (id, user_id, agent_name, details_enc) VALUES (?,?,?,?)').run(prId, user.id, 'Agente de compras',
    codec.enc({ item: 'Fone de ouvido sem fio', amountCents: 38990, destination: 'loja-audio.com.br', payment: 'Cartão virtual ••4821 (uso único)',
      perPurchaseLimitCents: 50000, monthLimitCents: 100000, monthUsedCents: 0, priceChanged: false }, 'purchase_requests', 'details', prId));
  let seed = 42;
  const rnd = (a, b) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return a + Math.floor((seed / 4294967296) * (b - a + 1)); };
  const now = today();
  const add = (date, merchant, cents, extra = {}) => {
    if (date > now && !extra.installments) return;
    insertTransaction(db, user, { date, merchant, description: merchant, amountCents: cents, accountId: accId, ...extra });
  };
  const groceries = ['Carrefour', 'Supermercado Pão de Açúcar', 'Hortifruti Central'];
  const food = ['iFood', 'Padaria Estrela', 'Pizzaria Bella'];
  for (let m = 5; m >= 0; m--) {
    const ym = addMonths(now, -m).slice(0, 7);
    add(clampDay(ym, 5), 'Salário', 520000, { categoryId: categorize(db, user.id, 'Salário') });
    add(clampDay(ym, 10), 'Aluguel', -145000);
    add(clampDay(ym, 12), 'Cemig Energia', -rnd(18000, 24000));
    add(clampDay(ym, 14), 'Vivo Internet', -9990);
    add(clampDay(ym, 3), 'Netflix', -4490);
    add(clampDay(ym, 7), 'Spotify', -2190);
    add(clampDay(ym, 9), 'Academia', -9990);
    for (let i = 0; i < 6; i++) add(clampDay(ym, rnd(1, 28)), groceries[rnd(0, 2)], -rnd(6500, 21000), { cardId });
    for (let i = 0; i < 5; i++) add(clampDay(ym, rnd(1, 28)), food[rnd(0, 2)], -rnd(2800, 7800), { cardId });
    for (let i = 0; i < 4; i++) add(clampDay(ym, rnd(1, 28)), 'Uber', -rnd(1400, 4200));
  }
  add(addMonths(now, -3), 'Notebook Dell', -360000, { installments: 6, cardId, categoryId: categorize(db, user.id, 'Notebook') });
  add(addMonths(now, -1), 'Curso Udemy', -9900, { installments: 3, cardId });
  add(addDays(now, -2), 'Drogaria São Paulo', -8790);
  add(addDays(now, -2), 'Drogaria São Paulo', -8790);
}
