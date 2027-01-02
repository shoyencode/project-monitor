-- The waits computed from the facts, so that the history does not work them all out again at each opening.
CREATE TABLE pr_waits (
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  since INTEGER NOT NULL,
  until INTEGER,               -- NULL while the wait is not over
  approved INTEGER NOT NULL,
  PRIMARY KEY (repo_id, number, since)
) WITHOUT ROWID;
-- The pull requests whose waits must be computed again. version, drawn at each marking, tells whether more was stored
-- during a computation.
CREATE TABLE pr_stale (
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (repo_id, number)
) WITHOUT ROWID;
-- What is already stored is computed by the next readings, a few pull requests at a time.
INSERT INTO pr_stale (repo_id, number) SELECT DISTINCT repo_id, number FROM pr_facts;
