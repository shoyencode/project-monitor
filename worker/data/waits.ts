/** What is kept to measure how long pull requests wait for approval. Times are in milliseconds. */
export type Fact = {
  repoId: number;
  number: number;
  source: 'status' | 'review' | 'closed';
  githubId: number;
  sha: string | null;
  kind: 'waiting' | 'checking' | 'failure' | 'success' | 'approved' | 'changes_requested' | 'merged' | 'closed';
  at: number;
};

export type RepoSync = {
  repoId: number;
  completedAt: number | null;
  startedAt: number | null;
  nextNumber: number;
  nextCommit: number;
};

export type WaitStore = ReturnType<typeof waitStore>;

export function waitStore(db: D1Database) {
  return {
    async saveFacts(facts: Fact[]) {
      if (!facts.length) return;
      const insert = db.prepare('INSERT OR IGNORE INTO pr_facts VALUES (?, ?, ?, ?, ?, ?, ?)');
      await db.batch(facts.map((f) => insert.bind(f.repoId, f.number, f.source, f.githubId, f.sha, f.kind, f.at)));
    },
    async readSyncs() {
      const sql = `SELECT repo_id AS repoId, completed_at AS completedAt, started_at AS startedAt,
        next_number AS nextNumber, next_commit AS nextCommit FROM repo_syncs`;
      return (await db.prepare(sql).all<RepoSync>()).results;
    },
    async saveSync({ repoId, completedAt, startedAt, nextNumber, nextCommit }: RepoSync) {
      const sql = 'INSERT OR REPLACE INTO repo_syncs VALUES (?, ?, ?, ?, ?)';
      await db.prepare(sql).bind(repoId, completedAt, startedAt, nextNumber, nextCommit).run();
    },
  };
}
