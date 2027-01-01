/** What is kept to measure later how long pull requests wait for approval. Times are in milliseconds. */
export type Fact = {
  repoId: number;
  number: number;
  source: 'status' | 'review' | 'pull';
  githubId: number;
  sha: string | null;
  kind:
    | 'waiting'
    | 'checking'
    | 'failure'
    | 'success'
    | 'approved'
    | 'changes_requested'
    | 'opened'
    | 'merged'
    | 'closed'
    | 'reopened'
    | 'force_pushed';
  at: number;
};

/** The commits of a pull request as GitHub listed them at `seenAt`, the head last. */
export type Commits = { repoId: number; number: number; shas: string[]; seenAt: number; closed: boolean };

export type RepoSync = {
  repoId: number;
  completedAt: number | null;
  startedAt: number | null;
  nextNumber: number;
  nextCommit: number;
  refusedAt: number | null;
};

/** An open pull request: its commits now, and what is stored about it. */
export type OpenPull = { repoId: number; number: number; shas: string[]; facts: Fact[] };

/** A pull request with something stored since a time: `others` are the commits that were the head of another one. */
export type StoredPull = OpenPull & { heads: string[]; others: string[] };

export type WaitStore = ReturnType<typeof waitStore>;

/**
 * The free plan of D1 allows 50 queries per request, each statement of a batch counting as one. So everything is
 * written and read by whole lists, passed as JSON: the number of queries does not grow with the number of rows.
 */
export function waitStore(db: D1Database) {
  const insert = (sql: string, rows: unknown[][]) => (rows.length ? [db.prepare(sql).bind(JSON.stringify(rows))] : []);
  const columns = (count: number) => Array.from({ length: count }, (_, i) => `value->>${i}`).join(', ');

  return {
    async readSyncs() {
      const sql = `SELECT repo_id AS repoId, completed_at AS completedAt, started_at AS startedAt,
        next_number AS nextNumber, next_commit AS nextCommit, refused_at AS refusedAt FROM repo_syncs`;
      return (await db.prepare(sql).all<RepoSync>()).results;
    },

    /** The pull requests that were open when last read, with what is stored about them. Two queries. */
    async readOpen(): Promise<OpenPull[]> {
      // With max(), the other columns come from the row seen last.
      const latest = `SELECT repo_id AS repoId, number, shas, closed, max(seen_at)
        FROM pr_commits GROUP BY repo_id, number HAVING closed = 0`;
      type Row = { repoId: number; number: number; shas: string };
      const rows = (await db.prepare(latest).all<Row>()).results;
      if (!rows.length) return [];
      const sql = `SELECT repo_id AS repoId, number, source, github_id AS githubId, sha, kind, at FROM pr_facts
        WHERE (repo_id, number) IN (SELECT value->>0, value->>1 FROM json_each(?))`;
      const keys = JSON.stringify(rows.map((row) => [row.repoId, row.number]));
      const facts = (await db.prepare(sql).bind(keys).all<Fact>()).results;
      const of = new Map<string, Fact[]>(rows.map((row) => [`${row.repoId} ${row.number}`, []]));
      for (const fact of facts) of.get(`${fact.repoId} ${fact.number}`)?.push(fact);
      return rows.map(({ repoId, number, shas }) => ({
        repoId,
        number,
        shas: JSON.parse(shas),
        facts: of.get(`${repoId} ${number}`) ?? [],
      }));
    },

    /** The pull requests with something stored since `since`, with all their facts. Three queries. */
    async readSince(since: number): Promise<StoredPull[]> {
      const sql = `SELECT repo_id AS repoId, number, source, github_id AS githubId, sha, kind, at FROM pr_facts
        WHERE (repo_id, number) IN (SELECT repo_id, number FROM pr_facts WHERE at >= ?)`;
      const facts = (await db.prepare(sql).bind(since).all<Fact>()).results;
      if (!facts.length) return [];
      type Row = { repoId: number; number: number; head: string; shas: string };
      const columns = 'SELECT repo_id AS repoId, number, head, shas FROM pr_commits';
      const keys = JSON.stringify(facts.map((fact) => [fact.repoId, fact.number]));
      const own = `${columns} WHERE (repo_id, number) IN (SELECT value->>0, value->>1 FROM json_each(?)) ORDER BY seen_at`;
      const rows = (await db.prepare(own).bind(keys).all<Row>()).results;
      const commits = JSON.stringify([...new Set(facts.flatMap((fact) => fact.sha ?? []))]);
      const all = `${columns} WHERE head IN (SELECT value FROM json_each(?))`;
      const heads = (await db.prepare(all).bind(commits).all<Row>()).results;

      const pulls = new Map<string, StoredPull>();
      for (const fact of facts) {
        const { repoId, number } = fact;
        const key = `${repoId} ${number}`;
        const pull = pulls.get(key) ?? { repoId, number, facts: [], shas: [], heads: [], others: [] };
        pulls.set(key, pull);
        pull.facts.push(fact);
      }
      for (const row of rows) {
        const pull = pulls.get(`${row.repoId} ${row.number}`);
        if (!pull) continue;
        // In the order seen: the last list is the current one.
        pull.shas = JSON.parse(row.shas);
        pull.heads.push(row.head);
      }
      for (const pull of pulls.values()) {
        const elsewhere = heads.filter((row) => row.repoId === pull.repoId && row.number !== pull.number);
        pull.others = elsewhere.map((row) => row.head);
      }
      return [...pulls.values()];
    },

    /**
     * Saves at once what one call read: a mark of where to resume is never kept without what was read. Returns how
     * many facts were new.
     */
    async save({ facts, commits, syncs }: { facts: Fact[]; commits: Commits[]; syncs: RepoSync[] }) {
      const statements = [
        ...insert(
          `INSERT OR IGNORE INTO pr_facts SELECT ${columns(7)} FROM json_each(?)`,
          facts.map((f) => [f.repoId, f.number, f.source, f.githubId, f.sha, f.kind, f.at]),
        ),
        // The same head can be listed differently once the target branch moves: the latest list wins.
        ...insert(
          `INSERT INTO pr_commits (repo_id, number, head, shas, seen_at, closed)
            SELECT ${columns(6)} FROM json_each(?) WHERE true
            ON CONFLICT (repo_id, number, head)
            DO UPDATE SET shas = excluded.shas, seen_at = excluded.seen_at, closed = excluded.closed`,
          commits.map((c) => [c.repoId, c.number, c.shas.at(-1), c.shas, c.seenAt, c.closed]),
        ),
        ...insert(
          `INSERT OR REPLACE INTO repo_syncs SELECT ${columns(6)} FROM json_each(?)`,
          syncs.map((s) => [s.repoId, s.completedAt, s.startedAt, s.nextNumber, s.nextCommit, s.refusedAt]),
        ),
      ];
      if (!statements.length) return 0;
      const results = await db.batch(statements);
      // The facts come first, when there are any.
      return facts.length ? (results?.[0]?.meta.changes ?? 0) : 0;
    },
  };
}
