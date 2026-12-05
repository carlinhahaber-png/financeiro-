import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { authRoutes } from './routes/auth.js';
import { apiRoutes } from './routes/api.js';
import { authMiddleware, csrfGuard } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { config } from './config.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (p) => join(root, 'node_modules', p);

export function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'"], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"],
      upgradeInsecureRequests: config.isProd ? [] : null,
    } },
  }));
  app.use(express.json({ limit: '300kb' }));
  app.use(cookieParser());

  app.get('/healthz', (_req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });

  app.use('/api/auth', csrfGuard, authRoutes(db));
  app.use('/api', csrfGuard, authMiddleware(db), apiRoutes(db));

  // Bibliotecas servidas do próprio servidor (sem CDN), com versão travada pelo package-lock.
  app.use('/vendor/three', express.static(nm('three/build'), { maxAge: '7d' }));
  app.use('/vendor/gsap', express.static(nm('gsap/dist'), { maxAge: '7d' }));
  app.use('/vendor/lenis', express.static(nm('lenis/dist'), { maxAge: '7d' }));
  app.use('/vendor/fonts/fraunces', express.static(nm('@fontsource-variable/fraunces'), { maxAge: '30d' }));
  app.use('/vendor/fonts/inter', express.static(nm('@fontsource-variable/inter'), { maxAge: '30d' }));
  app.use(express.static(join(root, 'public'), { extensions: ['html'], maxAge: config.isProd ? '1h' : 0 }));

  app.use(notFoundHandler);
  app.use((req, res) => res.status(404).sendFile(join(root, 'public', '404.html')));
  app.use(errorHandler);
  return app;
}
