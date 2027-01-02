import type { PastWait, WaitStats } from '../github/wait-rule';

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

/** All that is stored of a pull request: `others` are commits of its facts that were the head of another one. */
export type StoredPull = OpenPull & { heads: string[]; others: string[] };

/** A pull request whose waits must be computed again, as it was when read. */
export type StalePull = StoredPull & { version: number };

export type ComputedWaits = { repoId: number; number: number; version: number; waits: PastWait[] };

const VERSION = 'abs(random() % 1000000000000)';

/** The history shows 50 lines: no more waits than this can add one. */
const PAST_WAITS = 100;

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

    /** At most `limit` pull requests to compute again, with all that is stored of them. Four queries. */
    async readStale(limit: number): Promise<StalePull[]> {
      type Key = { repoId: number; number: number; version: number };
      const stale = 'SELECT repo_id AS repoId, number, version FROM pr_stale LIMIT ?';
      const found = (await db.prepare(stale).bind(limit).all<Key>()).results;
      if (!found.length) return [];
      const keys = JSON.stringify(found.map((pull) => [pull.repoId, pull.number]));
      const listed = '(repo_id, number) IN (SELECT value->>0, value->>1 FROM json_each(?))';
      const sql = `SELECT repo_id AS repoId, number, source, github_id AS githubId, sha, kind, at FROM pr_facts
        WHERE ${listed}`;
      const facts = (await db.prepare(sql).bind(keys).all<Fact>()).results;
      type Row = { repoId: number; number: number; head: string; shas: string };
      const columns = 'SELECT repo_id AS repoId, number, head, shas FROM pr_commits';
      const own = `${columns} WHERE ${listed} ORDER BY seen_at`;
      const rows = (await db.prepare(own).bind(keys).all<Row>()).results;
      const commits = JSON.stringify([...new Set(facts.flatMap((fact) => fact.sha ?? []))]);
      const all = `${columns} WHERE head IN (SELECT value FROM json_each(?))`;
      const heads = (await db.prepare(all).bind(commits).all<Row>()).results;

      const pulls = new Map<string, StalePull>(
        found.map((pull) => [`${pull.repoId} ${pull.number}`, { ...pull, facts: [], shas: [], heads: [], others: [] }]),
      );
      for (const fact of facts) pulls.get(`${fact.repoId} ${fact.number}`)?.facts.push(fact);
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

    /** Replaces the waits of these pull requests. One stored to again since it was read stays to compute. */
    async saveWaits(pulls: ComputedWaits[]) {
      if (!pulls.length) return;
      const keys = JSON.stringify(pulls.map((pull) => [pull.repoId, pull.number, pull.version]));
      const rows = pulls.flatMap(({ repoId, number, version, waits }) =>
        waits.map(({ since, until, approved }) => [repoId, number, since, until, approved, version]),
      );
      // Nothing is written for a pull request marked again since it was read: a slower reading would undo a newer one.
      const unchanged = `SELECT repo_id, number FROM pr_stale
        WHERE (repo_id, number, version) IN (SELECT value->>0, value->>1, value->>2 FROM json_each(?))`;
      await db.batch([
        db.prepare(`DELETE FROM pr_waits WHERE (repo_id, number) IN (${unchanged})`).bind(keys),
        ...insert(
          `INSERT OR REPLACE INTO pr_waits SELECT ${columns(5)} FROM json_each(?) WHERE EXISTS
            (SELECT 1 FROM pr_stale WHERE repo_id = value->>0 AND number = value->>1 AND version = value->>5)`,
          rows,
        ),
        db
          .prepare(
            `DELETE FROM pr_stale WHERE (repo_id, number, version) IN
              (SELECT value->>0, value->>1, value->>2 FROM json_each(?))`,
          )
          .bind(keys),
      ]);
    },

    /**
     * The waits of these repositories that the history can show, the latest first, and the statistics of those that
     * ended between `from` and `now`. The database does the sums: however much is stored, few rows come back. Two
     * queries.
     */
    async readPast(repoIds: number[], shown: number, from: number, now: number) {
      const repos = JSON.stringify(repoIds);
      const listed = 'repo_id IN (SELECT value FROM json_each(?1))';
      const latest = 'CASE WHEN approved AND until IS NOT NULL THEN until ELSE since END';
      const sql = `SELECT repo_id AS repoId, number, since, until, approved FROM pr_waits
        WHERE ${listed} AND ${latest} >= ?2 ORDER BY ${latest} DESC LIMIT ?3`;
      type Row = { repoId: number; number: number; since: number; until: number | null; approved: number };
      const rows = (await db.prepare(sql).bind(repos, shown, PAST_WAITS).all<Row>()).results;
      // The median is the middle length, or the mean of the two middle ones.
      const sums = `SELECT count(*) AS count, coalesce(avg(length) FILTER (WHERE place IN ((total + 1) / 2, total / 2 + 1)), 0)
          AS median, coalesce(max(length), 0) AS longest
        FROM (SELECT until - since AS length, row_number() OVER (ORDER BY until - since) AS place,
          count(*) OVER () AS total FROM pr_waits WHERE ${listed} AND until BETWEEN ?2 AND ?3)`;
      const stats = (await db.prepare(sums).bind(repos, from, now).all<WaitStats>()).results[0] as WaitStats;
      return { waits: rows.map((row) => ({ ...row, approved: !!row.approved })), stats };
    },

    /**
     * Saves at once what one call read: a mark of where to resume is never kept without what was read. Returns how
     * many facts were new.
     */
    async save({ facts, commits, syncs }: { facts: Fact[]; commits: Commits[]; syncs: RepoSync[] }) {
      const factRows = facts.map((f) => [f.repoId, f.number, f.source, f.githubId, f.sha, f.kind, f.at]);
      const commitRows = commits.map((c) => [c.repoId, c.number, c.shas.at(-1), c.shas, c.seenAt, c.closed]);
      // What must be computed again is marked before the rows are written, while what is new can still be told apart.
      const mark = (from: string, rows: unknown[][]) =>
        insert(
          // A version drawn at random does not come back, also once the row was deleted.
          `INSERT INTO pr_stale (repo_id, number, version) ${from}
            ON CONFLICT (repo_id, number) DO UPDATE SET version = excluded.version`,
          rows,
        );
      const newFacts = mark(
        `SELECT value->>0, value->>1, ${VERSION} FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM pr_facts
          WHERE repo_id = value->>0 AND number = value->>1 AND source = value->>2 AND github_id = value->>3)`,
        factRows,
      );
      const newCommits = mark(
        `SELECT value->>0, value->>1, ${VERSION} FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM pr_commits
          WHERE repo_id = value->>0 AND number = value->>1 AND head = value->>2 AND shas = value->>3)`,
        commitRows,
      );
      // A new head can be a commit that another pull request has statuses of.
      const newHeads = mark(
        `SELECT f.repo_id, f.number, ${VERSION} FROM pr_facts AS f, json_each(?) AS j
          WHERE f.repo_id = j.value->>0 AND f.sha = j.value->>2 AND f.number <> j.value->>1 AND NOT EXISTS (
            SELECT 1 FROM pr_commits WHERE repo_id = j.value->>0 AND number = j.value->>1 AND head = j.value->>2)`,
        commitRows,
      );
      const marks = [...newFacts, ...newCommits, ...newHeads];
      const statements = [
        ...marks,
        ...insert(`INSERT OR IGNORE INTO pr_facts SELECT ${columns(7)} FROM json_each(?)`, factRows),
        // The same head can be listed differently once the target branch moves: the latest list wins.
        ...insert(
          `INSERT INTO pr_commits (repo_id, number, head, shas, seen_at, closed)
            SELECT ${columns(6)} FROM json_each(?) WHERE true
            ON CONFLICT (repo_id, number, head)
            DO UPDATE SET shas = excluded.shas, seen_at = excluded.seen_at, closed = excluded.closed`,
          commitRows,
        ),
        ...insert(
          `INSERT OR REPLACE INTO repo_syncs SELECT ${columns(6)} FROM json_each(?)`,
          syncs.map((s) => [s.repoId, s.completedAt, s.startedAt, s.nextNumber, s.nextCommit, s.refusedAt]),
        ),
      ];
      if (!statements.length) return 0;
      const results = await db.batch(statements);
      // The facts come right after the marks, when there are any.
      return facts.length ? (results?.[marks.length]?.meta.changes ?? 0) : 0;
    },
  };
}
