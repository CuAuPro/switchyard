import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const databasePath = resolve('.switchyard', 'data', 'switchyard.db');
const migrationsPath = resolve('migrations');
let connection: Database.Database | undefined;

export function migrateDatabase(db: Database.Database, directory: string) {
  const files = readdirSync(directory).filter((file) => file.endsWith('.sql')).sort();
  if (files.length === 0) throw new Error(`No SQL migrations found in ${directory}`);
  const migrations = files.map((version) => {
    const sql = readFileSync(join(directory, version), 'utf8').replace(/\r\n/g, '\n');
    return { version, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  });
  const checksums = new Map(migrations.map(({ version, checksum }) => [version, checksum]));

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY NOT NULL,
        checksum TEXT NOT NULL,
        appliedAt TEXT NOT NULL
      )
    `);
    const applied = db.prepare<[], { version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations',
    ).all();
    for (const { version, checksum } of applied) {
      if (checksums.get(version) !== checksum) {
        throw new Error(`Applied migration ${version} is missing or changed. Restore the original file.`);
      }
    }
  }).immediate();

  for (const { version, sql, checksum } of migrations) {
    try {
      db.transaction(() => {
        const applied = db.prepare<[string], { checksum: string }>(
          'SELECT checksum FROM schema_migrations WHERE version = ?',
        ).get(version);
        if (applied) {
          if (applied.checksum !== checksum) throw new Error('Applied migration has changed.');
          return;
        }
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations (version, checksum, appliedAt) VALUES (?, ?, ?)')
          .run(version, checksum, new Date().toISOString());
      }).immediate();
    } catch (error) {
      throw new Error(`Failed to apply migration ${version}`, { cause: error });
    }
  }
}

export function initializeDatabase(filename = databasePath, directory = migrationsPath) {
  if (connection) return;
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new Database(filename);
  try {
    db.pragma('foreign_keys = ON');
    migrateDatabase(db, directory);
    connection = db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function getDatabase() {
  if (!connection) throw new Error('SQLite database has not been initialized.');
  return connection;
}

export function closeDatabase() {
  connection?.close();
  connection = undefined;
}
