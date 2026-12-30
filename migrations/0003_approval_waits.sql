-- What GitHub said about pull requests waiting for approval, as it said it: rows are added, never replaced.
-- GitHub deletes commit statuses after a while, so a lost row cannot be read again. Times are in milliseconds.
CREATE TABLE pr_facts (
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  source TEXT NOT NULL,       -- 'status' (of the gate), 'review' (of the owner) or 'closed'
  github_id INTEGER NOT NULL, -- id of the status or of the review; the time itself for 'closed'
  sha TEXT,                   -- commit of the status or of the review
  kind TEXT NOT NULL,         -- waiting, checking, failure, success, approved, changes_requested, merged, closed
  at INTEGER NOT NULL,
  PRIMARY KEY (repo_id, number, source, github_id)
) WITHOUT ROWID;
-- Statistics read the latest facts only: without an index, that reads all of them.
CREATE INDEX pr_facts_at ON pr_facts (at);
-- Where the reading of each repository stands. The last three are only set while one is unfinished.
CREATE TABLE repo_syncs (
  repo_id INTEGER PRIMARY KEY,
  completed_at INTEGER,
  started_at INTEGER,
  next_number INTEGER NOT NULL DEFAULT 0,
  next_commit INTEGER NOT NULL DEFAULT 0
);
