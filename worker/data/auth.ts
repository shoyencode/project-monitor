/** What sign-in keeps in the database. Times are in milliseconds. */
export type Purpose = 'register' | 'sign-in';
export type Passkey = { id: string; publicKey: string; algorithm: number };

export type AuthStore = ReturnType<typeof authStore>;

export function authStore(db: D1Database) {
  return {
    async saveChallenge(value: string, purpose: Purpose, expiresAt: number) {
      await db.batch([
        db.prepare('DELETE FROM challenges WHERE expires_at <= ?').bind(Date.now()),
        db
          .prepare('INSERT INTO challenges (value, purpose, expires_at) VALUES (?, ?, ?)')
          .bind(value, purpose, expiresAt),
      ]);
    },
    /** Deletes the challenge in the same statement that reads it, so it can only be used once. */
    async takeChallenge(value: string, purpose: Purpose) {
      const sql = 'DELETE FROM challenges WHERE value = ? AND purpose = ? AND expires_at > ? RETURNING value';
      return (await db.prepare(sql).bind(value, purpose, Date.now()).first()) !== null;
    },
    async savePasskey({ id, publicKey, algorithm }: Passkey) {
      const sql = 'INSERT OR REPLACE INTO passkeys (id, public_key, algorithm, created_at) VALUES (?, ?, ?, ?)';
      await db.prepare(sql).bind(id, publicKey, algorithm, Date.now()).run();
    },
    findPasskey(id: string) {
      const sql = 'SELECT id, public_key AS publicKey, algorithm FROM passkeys WHERE id = ?';
      return db.prepare(sql).bind(id).first<Passkey>();
    },
    async saveSession(tokenHash: string, expiresAt: number) {
      await db.batch([
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()),
        db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').bind(tokenHash, expiresAt),
      ]);
    },
    async hasSession(tokenHash: string) {
      const sql = 'SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?';
      return (await db.prepare(sql).bind(tokenHash, Date.now()).first()) !== null;
    },
    async deleteSession(tokenHash: string) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    },
  };
}
