import 'dotenv/config';
import { resolve } from 'node:path';

function required(name) {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Variável de ambiente ${name} ausente. Veja .env.example (use "npm run keygen" para gerar a chave).`);
  }
  return v;
}

const masterKey = Buffer.from(required('APP_MASTER_KEY'), 'base64');
if (masterKey.length !== 32) {
  throw new Error('APP_MASTER_KEY deve ter exatamente 32 bytes em base64. Gere com "npm run keygen".');
}

export const config = Object.freeze({
  env: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT ?? 3000),
  dbPath: resolve(process.env.DATABASE_PATH ?? './data/fino.db'),
  sessionTtlMs: Number(process.env.SESSION_TTL_HOURS ?? 168) * 3600_000,
  masterKey,
  anthropicKey: process.env.ANTHROPIC_API_KEY || null,
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
});
