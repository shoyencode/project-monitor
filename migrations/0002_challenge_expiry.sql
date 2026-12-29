-- Every new challenge first removes the expired ones: without an index, that reads all of them.
CREATE INDEX challenges_expires_at ON challenges (expires_at);
