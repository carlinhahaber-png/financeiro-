import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Aplica migrações em ordem, cada uma numa transação, registrando o checksum. */
export function migrate(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  ) STRICT`);
  const done = new Map(db.prepare('SELECT name, checksum FROM schema_migrations').all().map((r) => [r.name, r.checksum]));
  const applied = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    if (done.has(file)) {
      if (done.get(file) !== checksum) throw new Error(`Migração ${file} foi alterada depois de aplicada. Crie uma nova migração.`);
      continue;
    }
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)').run(file, checksum);
    })();
    applied.push(file);
  }
  return applied;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { openDb } = await import('./index.js');
  const applied = migrate(openDb());
  console.log(applied.length ? `Migrações aplicadas: ${applied.join(', ')}` : 'Banco já está atualizado.');
}
