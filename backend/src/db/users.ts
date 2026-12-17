import { randomUUID } from 'node:crypto';
import { getDatabase } from './database.js';
import type { User } from './models.js';

export function hasUsers() {
  return Boolean(getDatabase().prepare('SELECT 1 FROM "User" LIMIT 1').get());
}

export function findUserByEmail(email: string) {
  return getDatabase().prepare<[string], User>('SELECT * FROM "User" WHERE email = ?').get(email);
}

export function findUserProfile(id: string) {
  return getDatabase().prepare<[string], Omit<User, 'passwordHash'>>(
    'SELECT id, email, name, role FROM "User" WHERE id = ?',
  ).get(id);
}

export function createFirstAdmin(input: Pick<User, 'name' | 'email' | 'passwordHash'>) {
  const db = getDatabase();
  return db.transaction(() => {
    if (hasUsers()) return undefined;
    const user = { ...input, id: randomUUID(), role: 'admin' as const };
    db.prepare(`
      INSERT INTO "User" (id, name, email, passwordHash, role, updatedAt)
      VALUES (@id, @name, @email, @passwordHash, @role, @updatedAt)
    `).run({ ...user, updatedAt: new Date().toISOString() });
    return user;
  }).immediate();
}
