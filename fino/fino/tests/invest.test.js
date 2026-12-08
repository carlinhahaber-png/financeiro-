import './setup.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as calc from '../src/services/invest-calc.js';
const { openDb } = await import('../src/db/index.js');
const { migrate } = await import('../src/db/migrate.js');
const { createApp } = await import('../src/app.js');

const RATES = { cdi: 13.65, selic: 13.75, ipca: 4.63 };
const pre12 = { kind: 'cdb', indexer: 'prefixed', rate: { annual: 12 } };

test('prefixado 12% por 365 dias: bruto 11.200, IR 17,5% sobre o rendimento, líquido 10.990', () => {
  const p = calc.valuePosition(pre12, [{ kind: 'deposit', date: '2025-12-08', amountCents: 1_000_000 }], RATES, '2026-12-08');
  assert.equal(p.grossCents, 1_120_000); assert.equal(p.taxCents, 21_000); assert.equal(p.netCents, 1_099_000);
});
test('LCI/LCA e poupança não pagam IR', () => {
  const lci = { kind: 'lci_lca', indexer: 'prefixed', rate: { annual: 10 } };
  const p = calc.valuePosition(lci, [{ kind: 'deposit', date: '2025-12-08', amountCents: 100_000 }], RATES, '2026-12-08');
  assert.equal(p.taxCents, 0); assert.equal(p.netCents, p.grossCents);
});
test('tabela regressiva de IR e IOF', () => {
  assert.deepEqual([180, 181, 360, 361, 720, 721].map((d) => calc.irRate('cdb', d)), [0.225, 0.2, 0.2, 0.175, 0.175, 0.15]);
  assert.equal(calc.iofRate('cdb', 1), 0.96); assert.equal(calc.iofRate('cdb', 29), 0.03); assert.equal(calc.iofRate('cdb', 30), 0);
});
test('resgate parcial consome o lote mais antigo e calcula o imposto só do rendimento retirado', () => {
  const w = calc.previewWithdraw(pre12, [{ kind: 'deposit', date: '2025-12-08', amountCents: 1_000_000 }], RATES, '2026-12-08', 560_000);
  assert.equal(w.grossCents, 560_000); assert.equal(w.yieldCents, 60_000); assert.equal(w.taxCents, 10_500); assert.equal(w.netCents, 549_500);
  const after = calc.valuePosition(pre12, [{ kind: 'deposit', date: '2025-12-08', amountCents: 1_000_000 }, { kind: 'withdraw', date: '2026-12-08', amountCents: 560_000 }], RATES, '2026-12-08');
  assert.equal(after.grossCents, 560_000);
});
test('resgate acima do saldo é sinalizado', () => {
  const w = calc.previewWithdraw(pre12, [{ kind: 'deposit', date: '2026-12-01', amountCents: 100_000 }], RATES, '2026-12-08', 500_000);
  assert.ok(w.shortCents > 0 && w.availableCents < 101_000);
});
test('% do CDI, IPCA+ e poupança', () => {
  assert.ok(Math.abs(calc.annualRate('cdi_pct', { pct: 110 }, RATES) - 0.15015) < 1e-9);
  assert.ok(Math.abs(calc.annualRate('ipca_plus', { spread: 6 }, RATES) - (1.0463 * 1.06 - 1)) < 1e-9);
  assert.ok(Math.abs(calc.annualRate('savings', {}, RATES) - 0.061678) < 1e-6);
  assert.ok(Math.abs(calc.annualRate('savings', {}, { ...RATES, selic: 8 }) - 0.056) < 1e-9);
});
test('simulação de 12 meses sem aporte bate com o cálculo da carteira', () => {
  const s = calc.simulate({ ...pre12, initialCents: 1_000_000, monthlyCents: 0, months: 12 }, RATES);
  assert.equal(s.grossCents, 1_120_000); assert.equal(s.netCents, 1_099_000); assert.equal(s.series.length, 13); assert.ok(Math.abs(s.netAnnualPct - 9.9) < 0.01);
});

let server, base, db;
before(async () => { db = openDb(':memory:'); migrate(db); server = createApp(db).listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); db.close(); });
class Client { cookie = ''; async call(method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'fino', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]; const text = await res.text(); return { status: res.status, body: text ? JSON.parse(text) : null }; } }
const signup = async (email) => { const c = new Client(); assert.equal((await c.call('POST', '/api/auth/register', { email, password: 'senha-bem-longa-1', name: 'Carla' })).status, 201); return c; };
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

test('API: criar, confirmar (prévia), registrar, extrato e desfazer movendo o saldo da conta', async () => {
  const c = await signup('invest@teste.com');
  const acc = (await c.call('POST', '/api/accounts', { name: 'Santander', kind: 'checking', balanceCents: 1_000_000 })).body.id;
  assert.equal((await c.call('POST', '/api/investments', { name: 'CDB X', kind: 'cdb', indexer: 'cdi_pct', rate: {} })).status, 400, 'CDI exige a porcentagem');
  const inv = (await c.call('POST', '/api/investments', { name: 'CDB Banco X', institution: 'Banco X', kind: 'cdb', indexer: 'cdi_pct', rate: { pct: 110 }, maturity: '2028-01-01' })).body.id;
  const dep = { kind: 'deposit', amountCents: 500_000, date: iso(400), accountId: acc };
  const pv = await c.call('POST', `/api/investments/${inv}/preview`, dep); assert.equal(pv.status, 200); assert.equal(pv.body.account.afterCents, 500_000);
  assert.equal((await c.call('GET', '/api/accounts')).body.accounts[0].balanceCents, 1_000_000, 'prévia não grava');
  const mv = await c.call('POST', `/api/investments/${inv}/movements`, dep); assert.equal(mv.status, 201);
  assert.equal((await c.call('GET', '/api/accounts')).body.accounts[0].balanceCents, 500_000);
  const list = (await c.call('GET', '/api/investments')).body; const pos = list.investments[0].position;
  assert.ok(pos.grossCents > 500_000 && pos.netCents < pos.grossCents && pos.netCents > 500_000); assert.equal(list.totals.principalCents, 500_000);
  assert.equal((await c.call('POST', `/api/investments/${inv}/preview`, { kind: 'withdraw', amountCents: 9_000_000, date: iso(0) })).status, 400, 'acima do saldo');
  const wd = await c.call('POST', `/api/investments/${inv}/movements`, { kind: 'withdraw', amountCents: 200_000, date: iso(0), accountId: acc });
  assert.equal(wd.status, 201); assert.ok(wd.body.summary.taxCents > 0 && wd.body.summary.netCents < 200_000);
  assert.equal((await c.call('GET', '/api/accounts')).body.accounts[0].balanceCents, 500_000 + wd.body.summary.netCents);
  assert.equal((await c.call('POST', `/api/investments/${inv}/preview`, { kind: 'deposit', amountCents: 1, date: '2999-01-01' })).status, 400, 'sem data futura');
  const ext = (await c.call('GET', '/api/investments/movements/all')).body.movements; assert.equal(ext.length, 2); assert.equal(ext[0].investment, 'CDB Banco X');
  assert.equal((await c.call('DELETE', `/api/investments/movements/${wd.body.id}`)).status, 204);
  assert.equal((await c.call('GET', '/api/accounts')).body.accounts[0].balanceCents, 500_000, 'desfazer devolve o saldo');
  assert.equal((await c.call('DELETE', `/api/investments/${inv}`)).status, 204);
  assert.equal((await c.call('GET', '/api/accounts')).body.accounts[0].balanceCents, 1_000_000, 'excluir devolve a aplicação');
});
test('API: nomes e valores cifrados, isolamento e simulação', async () => {
  const a = await signup('inv-a@teste.com'), b = await signup('inv-b@teste.com');
  const inv = (await a.call('POST', '/api/investments', { name: 'Tesouro Segredo', kind: 'tesouro_selic', rate: {} })).body.id;
  await a.call('POST', `/api/investments/${inv}/movements`, { kind: 'deposit', amountCents: 123_456, date: iso(10) });
  const raw = JSON.stringify(db.prepare('SELECT * FROM investments').all()) + JSON.stringify(db.prepare('SELECT * FROM investment_movements').all());
  assert.ok(!raw.includes('Segredo') && !raw.includes('123456'));
  assert.equal((await b.call('POST', `/api/investments/${inv}/preview`, { kind: 'deposit', amountCents: 1, date: iso(1) })).status, 404);
  const sim = (await b.call('POST', '/api/investments/simulate', { kind: 'cdb', indexer: 'cdi_pct', rate: { pct: 110 }, initialCents: 1_000_000, monthlyCents: 50_000, months: 24 })).body;
  assert.equal(sim.result.series.length, 25); assert.equal(sim.benchmarks.length, 2); assert.ok(sim.result.netCents > sim.result.investedCents);
  assert.equal((await b.call('PUT', '/api/investments/rates', { cdi: 12, selic: 12.1, ipca: 4 })).body.cdi, 12);
});
