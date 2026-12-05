// Criptografia em camadas (envelope encryption):
//  - APP_MASTER_KEY (env) --HKDF--> chave de embrulho (KEK) e chave de índice cego
//  - Cada usuário tem uma DEK aleatória de 32 bytes, guardada embrulhada (AES-256-GCM) com a KEK
//  - Campos sensíveis são cifrados com a DEK do usuário (AES-256-GCM, IV único, AAD = contexto)
//  - Senhas: scrypt (N=2^15) com salt único. E-mail: índice cego HMAC-SHA256 para busca sem expor o valor.
import {
  createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes,
  scrypt as scryptCb, timingSafeEqual, createHash,
} from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';

const scrypt = promisify(scryptCb);
const VERSION = 'v1';
const hkdf = (info) => Buffer.from(hkdfSync('sha256', config.masterKey, Buffer.alloc(0), info, 32));
const KEK = hkdf('fino/kek');
const INDEX_KEY = hkdf('fino/blind-index');

function seal(key, plaintext, aad) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return [VERSION, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

function open(key, payload, aad) {
  const [ver, iv, tag, ct] = String(payload).split(':');
  if (ver !== VERSION || !iv || !tag || !ct) throw new Error('Formato de dado criptografado inválido.');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  if (aad) d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

/** Gera uma nova chave de dados de usuário e devolve a versão embrulhada para guardar no banco. */
export function newWrappedDek(userId) {
  return seal(KEK, randomBytes(32).toString('base64'), `dek:${userId}`);
}

export function unwrapDek(wrapped, userId) {
  return Buffer.from(open(KEK, wrapped, `dek:${userId}`), 'base64');
}

/** Cifra um valor (qualquer JSON) com a DEK. `context` amarra o dado à tabela/coluna/linha. */
export function encryptField(dek, value, context) {
  if (value === null || value === undefined) return null;
  return seal(dek, JSON.stringify(value), context);
}

export function decryptField(dek, payload, context) {
  if (payload === null || payload === undefined) return null;
  return JSON.parse(open(dek, payload, context));
}

/** Índice cego: permite buscar/agrupar por e-mail ou estabelecimento sem guardar o texto em claro. */
export function blindIndex(value, scope = 'generic') {
  const norm = String(value).normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase();
  return createHmac('sha256', INDEX_KEY).update(`${scope}:${norm}`).digest('hex');
}

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length,
    { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return timingSafeEqual(actual, expected);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t) => createHash('sha256').update(t).digest('hex');
