import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';
import { log } from '../utils/logger.js';

export function notFoundHandler(req, res, next) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: { code: 'not_found', message: 'Rota não encontrada.' } });
  }
  next();
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let status = 500, code = 'internal_error', message = 'Algo deu errado do nosso lado. Tente novamente em instantes.', details;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof ZodError) {
    status = 400; code = 'validation_error'; message = 'Alguns campos estão inválidos.';
    details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
  } else if (err?.type === 'entity.parse.failed') {
    status = 400; code = 'invalid_json'; message = 'O corpo da requisição não é um JSON válido.';
  } else if (err?.type === 'entity.too.large') {
    status = 413; code = 'payload_too_large'; message = 'O envio é grande demais.';
  } else if (String(err?.code).startsWith('SQLITE_CONSTRAINT')) {
    status = 409; code = 'conflict'; message = 'Esse registro conflita com outro já existente.';
  }

  if (status >= 500) log.error('erro não tratado', { path: req.path, method: req.method, err: err?.stack ?? String(err) });
  if (res.headersSent) return;
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}
