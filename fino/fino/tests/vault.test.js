import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const v = await import('../src/crypto/vault.js');

test('cifra e decifra com contexto correto', () => {
  const dek = v.unwrapDek(v.newWrappedDek('u1'), 'u1');
  const c = v.encryptField(dek, { valor: 1234 }, 'transactions.amount:t1');
  assert.ok(c.startsWith('v1:'));
  assert.deepEqual(v.decryptField(dek, c, 'transactions.amount:t1'), { valor: 1234 });
});

test('dado cifrado não pode ser movido para outra linha (AAD)', () => {
  const dek = v.unwrapDek(v.newWrappedDek('u1'), 'u1');
  const c = v.encryptField(dek, 99, 'transactions.amount:t1');
  assert.throws(() => v.decryptField(dek, c, 'transactions.amount:t2'));
});

test('dado adulterado é rejeitado', () => {
  const dek = v.unwrapDek(v.newWrappedDek('u1'), 'u1');
  const parts = v.encryptField(dek, 'segredo', 'x:1').split(':');
  parts[3] = Buffer.from('adulterado').toString('base64');
  assert.throws(() => v.decryptField(dek, parts.join(':'), 'x:1'));
});

test('chave de um usuário não abre dados de outro', () => {
  const a = v.unwrapDek(v.newWrappedDek('a'), 'a'), b = v.unwrapDek(v.newWrappedDek('b'), 'b');
  assert.throws(() => v.decryptField(b, v.encryptField(a, 1, 'c'), 'c'));
});

test('IV diferente a cada cifragem', () => {
  const dek = v.unwrapDek(v.newWrappedDek('u'), 'u');
  assert.notEqual(v.encryptField(dek, 'igual', 'c'), v.encryptField(dek, 'igual', 'c'));
});

test('senha: hash correto, errado e índice cego estável', async () => {
  const h = await v.hashPassword('uma-senha-longa');
  assert.ok(await v.verifyPassword('uma-senha-longa', h));
  assert.ok(!(await v.verifyPassword('outra-senha', h)));
  assert.equal(v.blindIndex(' Ana@X.com ', 'email'), v.blindIndex('ana@x.com', 'email'));
});
