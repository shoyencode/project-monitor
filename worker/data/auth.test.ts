import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { expect, test } from 'vitest';
import { authStore } from './auth';

const migrations = new URL('../../migrations/', import.meta.url);

/** The real tables in SQLite, behind the few D1 methods that sign-in uses. */
function database() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  const prepare = (sql: string) => {
    let values: SQLInputValue[] = [];
    const statement = {
      bind(...given: SQLInputValue[]) {
        values = given;
        return statement;
      },
      run: async () => sqlite.prepare(sql).run(...values),
      first: async () => sqlite.prepare(sql).get(...values) ?? null,
    };
    return statement;
  };
  const batch = async (statements: ReturnType<typeof prepare>[]) => {
    for (const statement of statements) await statement.run();
  };
  return { sqlite, db: { prepare, batch } as unknown as D1Database };
}

test('sign-in still works once a later version has added a column to its tables', async () => {
  const { sqlite, db } = database();
  for (const table of ['challenges', 'passkeys', 'sessions']) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN later TEXT`);
  const store = authStore(db);
  const soon = Date.now() + 60_000;
  const passkey = { id: 'device-1', publicKey: 'key', algorithm: -7 };

  await store.saveChallenge('challenge', 'sign-in', soon);
  await store.savePasskey(passkey);
  await store.saveSession('hash', soon);

  expect(await store.takeChallenge('challenge', 'sign-in')).toBe(true);
  expect(await store.findPasskey('device-1')).toMatchObject(passkey);
  expect(await store.hasSession('hash')).toBe(true);
});

test('a device registered by an earlier version is still found', async () => {
  const { sqlite, db } = database();
  sqlite.exec("INSERT INTO passkeys VALUES ('device-1', 'key', -7, 0)");
  expect(await authStore(db).findPasskey('device-1')).toMatchObject({ publicKey: 'key', algorithm: -7 });
});
