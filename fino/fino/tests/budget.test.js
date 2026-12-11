import './setup.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { computePlan } from '../src/services/budget.js';
const { openDb } = await import('../src/db/index.js');
const { migrate } = await import('../src/db/migrate.js');
const { createApp } = await import('../src/app.js');

test('proporção da renda, soma, guardar e sobra', () => {
  const g = (name, o) => ({ id: name, name, kind: 'expense', mode: 'amount', value: 0, items: [], ...o });
  const p = computePlan(211200, [g('Fixos', { items: [{ name: 'Aluguel', amountCents: 60000 }, { name: 'Academia', amountCents: 24906 }] }), g('Alimentação', { value: 33000 }),
    g('Guardar', { kind: 'saving', value: 50000 }), g('Lazer', { value: 43294 })]);
  assert.deepEqual(p.rows.map((r) => r.valueCents), [84906, 33000, 50000, 43294]); assert.deepEqual(p.rows.map((r) => r.percentOfIncome), [40.2, 15.63, 23.67, 20.5]);
  assert.equal(p.totals.plannedCents, 211200); assert.equal(p.totals.plannedPercent, 100); assert.equal(p.totals.remainingCents, 0); assert.equal(p.totals.savingCents, 50000);
});
test('grupo em % acompanha a renda; renda zero não quebra; passar da renda fica negativo', () => {
  const g = [{ id: 'a', name: 'Guardar', kind: 'saving', mode: 'percent', value: 20, items: [] }, { id: 'b', name: 'Resto', kind: 'expense', mode: 'amount', value: 90000, items: [] }];
  assert.equal(computePlan(300000, g).rows[0].valueCents, 60000); assert.equal(computePlan(500000, g).rows[0].valueCents, 100000);
  assert.equal(computePlan(0, g).rows[0].percentOfIncome, 0); assert.equal(computePlan(100000, g).totals.remainingCents, 100000 - 20000 - 90000);
});

let server, base, db;
before(async () => { db = openDb(':memory:'); migrate(db); server = createApp(db).listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); db.close(); });
class Client { cookie = ''; async call(method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'fino', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]; const text = await res.text(); return { status: res.status, body: text ? JSON.parse(text) : null }; } }
const signup = async (email) => { const c = new Client(); assert.equal((await c.call('POST', '/api/auth/register', { email, password: 'senha-bem-longa-1', name: 'Carla' })).status, 201); return c; };

test('API do plano: renda, grupos, itens, % da renda, ordem, validação e cifragem', async () => {
  const c = await signup('plano@teste.com');
  assert.equal((await c.call('GET', '/api/budget')).body.hasPlan, false);
  await c.call('PUT', '/api/budget/income', { incomeCents: 300000 });
  const fixos = (await c.call('POST', '/api/budget/groups', { name: 'Gastos fixos Secretos', items: [{ name: 'Aluguel', amountCents: 90000 }, { name: 'Internet', amountCents: 10000 }] })).body.rows[0];
  assert.equal(fixos.valueCents, 100000); assert.equal(fixos.percentOfIncome, 33.33);
  const g2 = (await c.call('POST', '/api/budget/groups', { name: 'Guardar', kind: 'saving', mode: 'percent', value: 20 })).body;
  assert.equal(g2.rows[1].valueCents, 60000); assert.equal(g2.totals.savingCents, 60000); assert.equal(g2.totals.remainingCents, 300000 - 160000);
  assert.equal((await c.call('PUT', '/api/budget/income', { incomeCents: 500000 })).body.rows[1].valueCents, 100000, '% acompanha a nova renda');
  assert.equal((await c.call('POST', '/api/budget/groups', { name: 'X', mode: 'percent', value: 150 })).status, 400);
  assert.equal((await c.call('POST', '/api/budget/groups', { name: 'X', mode: 'amount', value: 10.5 })).status, 400);
  const moved = (await c.call('POST', `/api/budget/groups/${g2.rows[1].id}/move`, { direction: 'up' })).body; assert.deepEqual(moved.rows.map((r) => r.name), ['Guardar', 'Gastos fixos Secretos']);
  const upd = (await c.call('PUT', `/api/budget/groups/${g2.rows[1].id}`, { name: 'Reserva', kind: 'saving', mode: 'amount', value: 70000 })).body; assert.equal(upd.rows[0].name, 'Reserva'); assert.equal(upd.rows[0].valueCents, 70000);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM budget_groups').all()).includes('Secretos'), 'nome cifrado');
  assert.equal((await c.call('DELETE', `/api/budget/groups/${fixos.id}`)).body.rows.length, 1);
  const o = await signup('outro@teste.com'); assert.equal((await o.call('PUT', `/api/budget/groups/${fixos.id}`, { name: 'x', value: 1 })).status, 404, 'isolamento');
  assert.equal((await o.call('POST', '/api/budget/example')).status, 201); assert.equal((await o.call('POST', '/api/budget/example')).status, 400);
  const ex = (await o.call('GET', '/api/budget')).body; assert.equal(ex.totals.plannedPercent, 100);
});
