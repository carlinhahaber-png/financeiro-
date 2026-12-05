import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { validate } from '../middleware/validate.js';
import { COOKIE } from '../middleware/auth.js';
import { config } from '../config.js';
import { AppError, unauthorized } from '../utils/errors.js';
import { blindIndex, encryptField, hashPassword, verifyPassword, newWrappedDek, unwrapDek, newToken, hashToken } from '../crypto/vault.js';
import { id, seedCategories } from '../services/store.js';
import { ensureDefaultAgents } from '../services/agents.js';
import { makeCodec } from '../services/store.js';

const creds = z.object({ email: z.email().max(200), password: z.string().min(10, 'Use ao menos 10 caracteres.').max(200) });
const registerSchema = creds.extend({ name: z.string().trim().min(1, 'Informe seu nome.').max(80) });
// Hash fictício para gastar o mesmo tempo quando o e-mail não existe (evita enumeração por tempo de resposta).
const DUMMY = await hashPassword('dummy-password-for-timing');

export function authRoutes(db) {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: config.isProd ? 10 : 100, standardHeaders: true, legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'rate_limited', 'Muitas tentativas. Aguarde alguns minutos.')) });

  const startSession = (res, userId) => {
    const token = newToken();
    db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?,?,?,?)')
      .run(id(), userId, hashToken(token), Date.now() + config.sessionTtlMs);
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: config.isProd, maxAge: config.sessionTtlMs, path: '/' });
  };
  const audit = (userId, action, ip) => db.prepare('INSERT INTO audit_log (user_id, action, ip) VALUES (?,?,?)').run(userId, action, ip ?? null);

  r.post('/register', limiter, validate(registerSchema), async (req, res) => {
    const { email, password, name } = req.valid.body;
    const emailKey = blindIndex(email, 'email');
    if (db.prepare('SELECT 1 FROM users WHERE email_key = ?').get(emailKey)) {
      throw new AppError(409, 'email_taken', 'Já existe uma conta com esse e-mail.');
    }
    const userId = id();
    const wrapped = newWrappedDek(userId);
    const dek = unwrapDek(wrapped, userId);
    const passwordHash = await hashPassword(password);
    db.transaction(() => {
      db.prepare('INSERT INTO users (id, email_key, email_enc, name_enc, password_hash, wrapped_dek) VALUES (?,?,?,?,?,?)')
        .run(userId, emailKey, encryptField(dek, email, `users.email:${userId}`), encryptField(dek, name, `users.name:${userId}`), passwordHash, wrapped);
      seedCategories(db, userId);
      ensureDefaultAgents(db, { id: userId, codec: makeCodec(dek) });
    })();
    startSession(res, userId);
    audit(userId, 'register', req.ip);
    res.status(201).json({ user: { name } });
  });

  r.post('/login', limiter, validate(creds), async (req, res) => {
    const { email, password } = req.valid.body;
    const u = db.prepare('SELECT * FROM users WHERE email_key = ?').get(blindIndex(email, 'email'));
    const ok = await verifyPassword(password, u?.password_hash ?? DUMMY);
    if (!u || !ok) { audit(u?.id ?? null, 'login_failed', req.ip); throw unauthorized('E-mail ou senha incorretos.'); }
    startSession(res, u.id);
    audit(u.id, 'login', req.ip);
    const name = makeCodec(unwrapDek(u.wrapped_dek, u.id)).dec(u.name_enc, 'users', 'name', u.id);
    res.json({ user: { name } });
  });

  return r;
}
