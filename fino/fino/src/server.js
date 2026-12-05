import { config } from './config.js';
import { openDb } from './db/index.js';
import { migrate } from './db/migrate.js';
import { createApp } from './app.js';
import { log } from './utils/logger.js';

const db = openDb();
const applied = migrate(db);
if (applied.length) log.info('migrações aplicadas', { applied });

const server = createApp(db).listen(config.port, () => log.info(`Fino rodando em http://localhost:${config.port}`));

const shutdown = (signal) => {
  log.info('encerrando', { signal });
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => log.error('promessa rejeitada sem tratamento', { err: String(err) }));
