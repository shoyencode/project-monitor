import type { AuthStore, Passkey } from '../data/auth';

/** The database of sign-in, in memory: for the unit tests only. */
export function memoryStore(): AuthStore {
  const challenges = new Map<string, { purpose: string; expiresAt: number }>();
  const passkeys = new Map<string, Passkey>();
  const sessions = new Map<string, number>();
  return {
    async saveChallenge(value, purpose, expiresAt) {
      challenges.set(value, { purpose, expiresAt });
    },
    async takeChallenge(value, purpose) {
      const found = challenges.get(value);
      if (found?.purpose !== purpose || found.expiresAt <= Date.now()) return false;
      return challenges.delete(value);
    },
    async savePasskey(passkey) {
      passkeys.set(passkey.id, passkey);
    },
    async findPasskey(id) {
      return passkeys.get(id) ?? null;
    },
    async saveSession(tokenHash, expiresAt) {
      sessions.set(tokenHash, expiresAt);
    },
    async hasSession(tokenHash) {
      return (sessions.get(tokenHash) ?? 0) > Date.now();
    },
    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },
  };
}
