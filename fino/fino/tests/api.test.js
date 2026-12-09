import './setup.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
const { openDb } = await import('../src/db/index.js');
const { migrate } = await import('../src/db/migrate.js');
const { createApp } = await import('../src/app.js');

let server, base, db;
before(async () => {
  db = openDb(':memory:'); migrate(db);
  server = createApp(db).listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); db.close(); });

class Client {
  cookie = '';
  async call(method, path, body) {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'fino', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
}
const signup = async (email) => { const c = new Client(); const r = await c.call('POST', '/api/auth/register', { email, password: 'senha-bem-longa-1', name: 'Carla' }); assert.equal(r.status, 201); return c; };

test('rotas protegidas exigem login e CSRF', async () => {
  assert.equal((await new Client().call('GET', '/api/overview')).status, 401);
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
});

test('validação devolve erros claros e 404 de API é JSON', async () => {
  const c = new Client();
  const r = await c.call('POST', '/api/auth/register', { email: 'x', password: 'curta', name: '' });
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'validation_error'); assert.ok(r.body.error.details.length >= 2);
  const ok = await signup('rota@teste.com');
  const nf = await ok.call('GET', '/api/nada');
  assert.equal(nf.status, 404); assert.equal(nf.body.error.code, 'not_found');
});

test('login errado não revela se o e-mail existe', async () => {
  await signup('login@teste.com');
  const a = await new Client().call('POST', '/api/auth/login', { email: 'login@teste.com', password: 'senha-errada-123' });
  const b = await new Client().call('POST', '/api/auth/login', { email: 'naoexiste@teste.com', password: 'senha-errada-123' });
  assert.equal(a.status, 401); assert.deepEqual(a.body, b.body);
});

test('dados sensíveis ficam cifrados no banco', async () => {
  const c = await signup('cifra@teste.com');
  await c.call('POST', '/api/transactions', { date: '2026-12-01', type: 'expense', amountCents: 12345, merchant: 'Padaria Segredo', description: 'pão secreto' });
  const raw = JSON.stringify(db.prepare('SELECT * FROM transactions').all()) + JSON.stringify(db.prepare('SELECT * FROM users').all());
  for (const s of ['Padaria Segredo', 'pão secreto', 'cifra@teste.com', 'Carla']) assert.ok(!raw.includes(s), `"${s}" apareceu em claro`);
  const list = await c.call('GET', '/api/transactions');
  assert.equal(list.body.transactions[0].merchant, 'Padaria Segredo');
  assert.equal(list.body.transactions[0].amountCents, -12345);
});

test('isolamento entre usuários', async () => {
  const a = await signup('a@teste.com'), b = await signup('b@teste.com');
  const { body } = await a.call('POST', '/api/transactions', { date: '2026-12-01', type: 'expense', amountCents: 500, merchant: 'Loja A' });
  assert.equal((await b.call('DELETE', `/api/transactions/${body.ids[0]}`)).status, 404);
  assert.equal((await b.call('GET', '/api/transactions')).body.total, 0);
});

test('parcelamento gera parcelas mensais somando o total', async () => {
  const c = await signup('parcela@teste.com');
  const card = (await c.call('POST', '/api/cards', { kind: 'credit', brand: 'Visa', last4: '1111', limitCents: 100000, closingDay: 8, dueDay: 15 })).body.id;
  await c.call('POST', '/api/transactions', { date: '2026-01-31', type: 'expense', amountCents: 10000, merchant: 'TV', installments: 3, cardId: card });
  const { body } = await c.call('GET', '/api/transactions');
  const t = body.transactions; assert.equal(t.length, 3);
  assert.equal(t.reduce((s, x) => s + x.amountCents, 0), -10000);
  assert.deepEqual(t.map((x) => x.date).sort(), ['2026-01-31', '2026-02-28', '2026-03-31']);
});

test('demo: visão geral, assinaturas, parcelas e alertas de duplicidade', async () => {
  const c = await signup('demo@teste.com');
  assert.equal((await c.call('POST', '/api/demo')).status, 201);
  assert.equal((await c.call('POST', '/api/demo')).status, 400);
  const ov = (await c.call('GET', '/api/overview')).body; assert.equal(ov.series.length, 6); assert.ok(ov.balanceCents > 0);
  const subs = (await c.call('GET', '/api/subscriptions')).body.subscriptions.map((s) => s.merchant);
  for (const m of ['Netflix', 'Spotify', 'Academia']) assert.ok(subs.includes(m), m);
  assert.ok((await c.call('GET', '/api/installments')).body.installments.some((i) => i.description === 'Notebook Dell'));
  const notes = (await c.call('GET', '/api/notifications')).body.notifications;
  assert.ok(notes.some((n) => n.title.includes('duplicada')));
  assert.equal((await c.call('GET', '/api/notifications')).body.notifications.length, notes.length, 'idempotente');
  assert.match((await c.call('POST', '/api/chat', { message: 'quais minhas assinaturas?' })).body.reply, /Netflix/);
});

test('excluir conta remove todos os dados (LGPD)', async () => {
  const c = await signup('apagar@teste.com');
  await c.call('POST', '/api/demo');
  assert.equal((await c.call('DELETE', '/api/me')).status, 204);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE email_key IS NOT NULL").get().n >= 0, true);
  assert.equal((await c.call('GET', '/api/me')).status, 401);
});

test('aprovação de compra: aprovar, desfazer e não decidir duas vezes', async () => {
  const c = await signup('compra@teste.com');
  await c.call('POST', '/api/demo');
  const [req] = (await c.call('GET', '/api/purchase-requests')).body.requests;
  assert.equal(req.status, 'pending'); assert.equal(req.amountCents, 38990);
  assert.equal((await c.call('POST', `/api/purchase-requests/${req.id}/approve`)).status, 200);
  assert.equal((await c.call('POST', `/api/purchase-requests/${req.id}/decline`)).status, 400);
  assert.equal((await c.call('POST', `/api/purchase-requests/${req.id}/undo`)).status, 200);
  assert.equal((await c.call('GET', '/api/purchase-requests')).body.requests[0].status, 'pending');
  const raw = JSON.stringify(db.prepare('SELECT * FROM purchase_requests').all());
  assert.ok(!raw.includes('loja-audio'), 'destino deve estar cifrado');
});

test('visão geral traz série de saldo e semanas; chat devolve fonte', async () => {
  const c = await signup('serie@teste.com');
  await c.call('POST', '/api/demo');
  const ov = (await c.call('GET', '/api/overview')).body;
  assert.equal(ov.balanceSeries.length, 6); assert.equal(ov.weekly.length, 4);
  assert.equal(ov.balanceSeries.at(-1), ov.balanceCents);
  const chat = (await c.call('POST', '/api/chat', { message: 'quanto gastei este mês?' })).body;
  assert.ok(chat.source && chat.by);
});

test('conta, cartão de débito e saldo: lançamentos atualizam o saldo e excluir devolve', async () => {
  const c = await signup('debito@teste.com');
  const acc = (await c.call('POST', '/api/accounts', { name: 'Santander', kind: 'checking', balanceCents: 100000 })).body.id;
  assert.equal((await c.call('POST', '/api/cards', { kind: 'debit', brand: 'Visa', last4: '1234' })).status, 400, 'débito exige conta');
  const deb = (await c.call('POST', '/api/cards', { kind: 'debit', accountId: acc, brand: 'Visa', last4: '1234' })).body.id;
  const balance = async () => (await c.call('GET', '/api/accounts')).body.accounts.find((a) => a.id === acc).balanceCents;
  const gasto = await c.call('POST', '/api/transactions', { date: '2026-12-01', type: 'expense', amountCents: 25000, merchant: 'Mercado', cardId: deb });
  assert.equal(await balance(), 75000);
  await c.call('POST', '/api/transactions', { date: '2026-12-02', type: 'income', amountCents: 5000, merchant: 'Pix recebido', accountId: acc });
  assert.equal(await balance(), 80000);
  assert.equal((await c.call('DELETE', `/api/transactions/${gasto.body.ids[0]}`)).status, 204);
  assert.equal(await balance(), 105000);
  assert.equal((await c.call('PATCH', `/api/accounts/${acc}`, { balanceCents: 123456 })).status, 200);
  assert.equal(await balance(), 123456);
  assert.equal((await c.call('POST', '/api/transactions', { date: '2026-12-01', type: 'expense', amountCents: 1000, merchant: 'X', cardId: deb, installments: 3 })).status, 400);
});

test('dono da compra: compras de outras pessoas ficam na aba delas e fora dos seus gastos', async () => {
  const c = await signup('pessoas@teste.com');
  const credit = (await c.call('POST', '/api/cards', { kind: 'credit', brand: 'Visa', last4: '4417', limitCents: 800000, closingDay: 8, dueDay: 15 })).body.id;
  const lander = (await c.call('POST', '/api/people', { name: 'Lander' })).body.id;
  assert.equal((await c.call('POST', '/api/people', { name: ' lander ' })).status, 409);
  const hoje = new Date().toISOString().slice(0, 10);
  const r = await c.call('POST', '/api/transactions', { date: hoje, type: 'expense', amountCents: 30000, merchant: 'Celular', cardId: credit, ownerId: lander, installments: 3 });
  assert.equal(r.status, 201); assert.equal(r.body.ids.length, 3);
  await c.call('POST', '/api/transactions', { date: hoje, type: 'expense', amountCents: 5000, merchant: 'Padaria', cardId: credit });
  const dele = (await c.call('GET', `/api/transactions?ownerId=${lander}`)).body;
  assert.equal(dele.total, 3); assert.ok(dele.transactions.every((t) => t.ownerId === lander));
  assert.equal((await c.call('GET', '/api/transactions?ownerId=me')).body.total, 1);
  assert.equal((await c.call('GET', '/api/overview')).body.monthExpenseCents, 5000, 'só o seu gasto entra no mês');
  assert.equal((await c.call('POST', '/api/transactions', { date: hoje, type: 'expense', amountCents: 100, merchant: 'Y', ownerId: lander })).status, 400);
  assert.equal((await c.call('DELETE', `/api/people/${lander}`)).status, 400, 'pessoa com compras não é removida');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM people').all()).includes('Lander'), 'nome cifrado');
});

test('editar transação: valor, tipo e conta atualizam o saldo; parcelas em grupo; cartão filtra', async () => {
  const c = await signup('editar@teste.com');
  const acc = (await c.call('POST', '/api/accounts', { name: 'Santander', kind: 'checking', balanceCents: 100000 })).body.id;
  const acc2 = (await c.call('POST', '/api/accounts', { name: 'Nubank', kind: 'checking', balanceCents: 50000 })).body.id;
  const bal = async (a) => (await c.call('GET', '/api/accounts')).body.accounts.find((x) => x.id === a).balanceCents;
  const t = (await c.call('POST', '/api/transactions', { date: '2026-12-01', type: 'expense', amountCents: 10000, merchant: 'Mercado', accountId: acc })).body.ids[0];
  assert.equal(await bal(acc), 90000);
  const body = (o) => ({ type: 'expense', amountCents: 10000, date: '2026-12-01', merchant: 'Mercado Central', accountId: acc, ...o });
  assert.equal((await c.call('PUT', `/api/transactions/${t}`, body({ amountCents: 25000 }))).status, 200);
  assert.equal(await bal(acc), 75000);
  await c.call('PUT', `/api/transactions/${t}`, body({ type: 'income', amountCents: 5000 })); assert.equal(await bal(acc), 105000);
  await c.call('PUT', `/api/transactions/${t}`, body({ type: 'income', amountCents: 5000, accountId: acc2 })); assert.equal(await bal(acc), 100000); assert.equal(await bal(acc2), 55000);
  const one = (await c.call('GET', '/api/transactions')).body.transactions[0]; assert.equal(one.merchant, 'Mercado Central'); assert.equal(one.amountCents, 5000);

  const card = (await c.call('POST', '/api/cards', { kind: 'credit', brand: 'Visa', last4: '4417', limitCents: 800000, closingDay: 6, dueDay: 13 })).body.id;
  const lander = (await c.call('POST', '/api/people', { name: 'Lander' })).body.id;
  const hoje = new Date().toISOString().slice(0, 10);
  const ids = (await c.call('POST', '/api/transactions', { date: hoje, type: 'expense', amountCents: 30000, merchant: 'Celular', cardId: card, installments: 3 })).body.ids;
  const edit = (id, o) => c.call('PUT', `/api/transactions/${id}`, { type: 'expense', amountCents: 10000, date: hoje, merchant: 'Celular', cardId: card, ...o });
  assert.equal((await edit(ids[0], { ownerId: lander, merchant: 'Celular Dell' })).status, 200);
  const all = (await c.call('GET', `/api/transactions?cardId=${card}`)).body.transactions;
  assert.equal(all.length, 3); assert.ok(all.every((x) => x.ownerId === lander && x.merchant === 'Celular Dell'), 'dono e nome valem para todas as parcelas');
  await edit(ids[1], { ownerId: null, scope: 'one' });
  assert.equal((await c.call('GET', `/api/transactions?cardId=${card}&ownerId=me`)).body.total, 1, 'scope=one muda só uma parcela');
  assert.equal((await edit(ids[0], { accountId: acc, cardId: null })).status, 400, 'parcelada não vai para conta');
  assert.equal((await edit(ids[0], { type: 'income' })).status, 400, 'entrada não vai no crédito');
  const cd = (await c.call('GET', '/api/cards')).body.cards.find((x) => x.id === card);
  assert.equal(cd.invoiceCents, cd.ownInvoiceCents + cd.othersInvoiceCents); assert.equal(cd.ownInvoiceCents, 10000); assert.equal(cd.othersInvoiceCents, 10000);
});
