-- Whether the pull request was closed when this list was read. The row seen last says whether it is closed now,
-- which the facts alone cannot: nothing records that a closed pull request was opened again.
ALTER TABLE pr_commits ADD COLUMN closed INTEGER NOT NULL DEFAULT 0;
