import Database from 'better-sqlite3';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { migrateDatabase } from '../db/database.js';

const execFileAsync = promisify(execFile);
const initialSchema = readFileSync(resolve('migrations', '001_initial.sql'), 'utf8');

describe('SQLite migrations', () => {
  let directory: string;
  let db: Database.Database;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'switchyard-migrations-'));
    db = new Database(join(directory, 'test.db'));
    writeFileSync(join(directory, '001_initial.sql'), initialSchema);
  });

  afterEach(() => {
    db.close();
    for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
    rmdirSync(directory);
  });

  it('applies the schema once and preserves data when reopening the database', () => {
    migrateDatabase(db, directory);
    db.prepare(`INSERT INTO "User" (id, name, email, passwordHash, updatedAt) VALUES ('1', 'A', 'a@example.test', 'hash', '')`).run();
    db.close();
    db = new Database(join(directory, 'test.db'));
    migrateDatabase(db, directory);
    expect(db.prepare('SELECT version FROM schema_migrations').all()).toEqual([{ version: '001_initial.sql' }]);
    expect(db.prepare('SELECT id FROM "User"').get()).toEqual({ id: '1' });
  });

  it('adds app hostnames without deleting existing app records', () => {
    migrateDatabase(db, directory);
    db.prepare(`INSERT INTO "Service" (id, name, updatedAt) VALUES ('old', 'existing', '')`).run();
    writeFileSync(join(directory, '002_app_hostname.sql'), readFileSync(resolve('migrations', '002_app_hostname.sql')));
    migrateDatabase(db, directory);
    writeFileSync(join(directory, '003_app_display_name.sql'), readFileSync(resolve('migrations', '003_app_display_name.sql')));
    migrateDatabase(db, directory);
    expect(db.prepare('SELECT id, name, hostname, displayName FROM "Service"').get()).toEqual({ id: 'old', name: 'existing', hostname: null, displayName: 'existing' });
  });

  it('rolls back a broken migration and applies the corrected file on retry', () => {
    const second = join(directory, '002_add_table.sql');
    writeFileSync(second, 'CREATE TABLE example (id INTEGER); INVALID SQL;');
    expect(() => migrateDatabase(db, directory)).toThrow('002_add_table.sql');
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'example'").get()).toBeUndefined();
    expect(db.prepare('SELECT version FROM schema_migrations').all()).toEqual([{ version: '001_initial.sql' }]);

    writeFileSync(second, 'CREATE TABLE example (id INTEGER);');
    migrateDatabase(db, directory);
    expect(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all())
      .toEqual([{ version: '001_initial.sql' }, { version: '002_add_table.sql' }]);
  });

  it('rejects a changed or removed applied migration', () => {
    migrateDatabase(db, directory);
    const initial = join(directory, '001_initial.sql');
    writeFileSync(initial, initialSchema + '\n-- changed');
    expect(() => migrateDatabase(db, directory)).toThrow('001_initial.sql is missing or changed');
    unlinkSync(initial);
    writeFileSync(join(directory, '002_empty.sql'), 'SELECT 1;');
    expect(() => migrateDatabase(db, directory)).toThrow('001_initial.sql is missing or changed');
  });

  it('serializes migrations from two processes opening the same database', async () => {
    const script = `
      const { initializeDatabase, closeDatabase } = require('./src/db/database.ts');
      initializeDatabase(process.argv[1], process.argv[2]);
      closeDatabase();
    `;
    const args = ['--import', 'tsx', '-e', script, join(directory, 'test.db'), directory];
    await Promise.all([execFileAsync(process.execPath, args), execFileAsync(process.execPath, args)]);
    expect(db.prepare('SELECT version FROM schema_migrations').all()).toEqual([{ version: '001_initial.sql' }]);
  }, 15000);
});
