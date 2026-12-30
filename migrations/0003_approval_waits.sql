-- What GitHub said about pull requests waiting for approval, as it said it. A fact is added, never replaced.
-- GitHub deletes commit statuses after a while, so a lost row cannot be read again. Times are in milliseconds.
CREATE TABLE pr_facts (
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  source TEXT NOT NULL,       -- 'status' (of the gate), 'review' (of the owner) or 'pull'
  github_id INTEGER NOT NULL, -- id of the status or of the review; the time itself for 'pull'
  sha TEXT,                   -- commit of the status or of the review
  kind TEXT NOT NULL,         -- waiting, checking, failure, success, approved, changes_requested, opened, merged, closed
  at INTEGER NOT NULL,
  PRIMARY KEY (repo_id, number, source, github_id)
) WITHOUT ROWID;
-- Statistics read the latest facts only: without an index, that reads all of them.
CREATE INDEX pr_facts_at ON pr_facts (at);
-- A status does not name its pull request: the commits of each, in GitHub's order, tell what a status is about.
-- One row per head ever seen. The row seen last holds the current commits, also after a push back to an old head.
CREATE TABLE pr_commits (
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  head TEXT NOT NULL,
  shas TEXT NOT NULL,         -- JSON array, the head last
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (repo_id, number, head)
);
-- Where the reading of each repository stands. The last three are only set while one is unfinished.
CREATE TABLE repo_syncs (
  repo_id INTEGER PRIMARY KEY,
  completed_at INTEGER,
  started_at INTEGER,
  next_number INTEGER NOT NULL DEFAULT 0,
  next_commit INTEGER NOT NULL DEFAULT 0
);
