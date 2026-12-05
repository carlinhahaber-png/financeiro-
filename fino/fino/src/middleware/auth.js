import { AppError, unauthorized } from '../utils/errors.js';
import { hashToken, unwrapDek } from '../crypto/vault.js';
import { makeCodec } from '../services/store.js';

export const COOKIE = 'fino_session';

export function authMiddleware(db) {
  const find = db.prepare(`SELECT s.id AS sid, s.expires_at, u.id, u.wrapped_dek
                           FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
  const drop = db.prepare('DELETE FROM sessions WHERE id = ?');
  return (req, _res, next) => {
    const token = req.cookies?.[COOKIE];
    if (!token) throw unauthorized();
    const row = find.get(hashToken(token));
    if (!row) throw unauthorized('Sessão inválida. Entre novamente.');
    if (row.expires_at < Date.now()) { drop.run(row.sid); throw unauthorized('Sua sessão expirou. Entre novamente.'); }
    const dek = unwrapDek(row.wrapped_dek, row.id);
    req.user = { id: row.id, sessionId: row.sid, dek, codec: makeCodec(dek) };
    next();
  };
}

/** Defesa extra contra CSRF: exige cabeçalho customizado em métodos que alteram dados (além de SameSite=Strict). */
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'fino') {
    throw new AppError(403, 'forbidden', 'Requisição bloqueada por segurança.');
  }
  next();
}
