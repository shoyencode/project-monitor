-- Whether the pull request was closed when this list was read: the row seen last says whether it is closed now.
ALTER TABLE pr_commits ADD COLUMN closed INTEGER NOT NULL DEFAULT 0;
-- When GitHub last refused to let a repository be read, so that it does not use up the calls that follow.
ALTER TABLE repo_syncs ADD COLUMN refused_at INTEGER;
