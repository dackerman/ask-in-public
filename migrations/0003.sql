-- Existing payments have no verified sponsor identity.
ALTER TABLE threads ADD COLUMN sponsor TEXT;
ALTER TABLE threads ADD COLUMN funding TEXT NOT NULL DEFAULT 'card' CHECK (funding IN ('card','credit'));
ALTER TABLE threads ADD COLUMN allocation TEXT;
CREATE UNIQUE INDEX allocation_once ON threads(sponsor,allocation) WHERE allocation IS NOT NULL;
CREATE INDEX sponsored ON threads(sponsor,demo,paid DESC);
CREATE TABLE deposits (
  id TEXT PRIMARY KEY,
  sponsor TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK(credits BETWEEN 500 AND 5000),
  total INTEGER NOT NULL CHECK (total >= credits),
  demo INTEGER NOT NULL,
  created INTEGER NOT NULL,
  checkout TEXT UNIQUE,
  paid INTEGER
);
CREATE INDEX purchases ON deposits(sponsor,demo,paid DESC);
