-- $5 including the card fee yields $4.55 in credit. SQLite requires a
-- table rebuild to relax this CHECK. Copy all historical amounts verbatim.
CREATE TABLE deposits_inclusive (
  id TEXT PRIMARY KEY,
  sponsor TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK(credits BETWEEN 455 AND 5000),
  total INTEGER NOT NULL CHECK (total >= credits),
  demo INTEGER NOT NULL,
  created INTEGER NOT NULL,
  checkout TEXT UNIQUE,
  paid INTEGER
);
INSERT INTO deposits_inclusive (id,sponsor,credits,total,demo,created,checkout,paid)
  SELECT id,sponsor,credits,total,demo,created,checkout,paid FROM deposits;
DROP TABLE deposits;
ALTER TABLE deposits_inclusive RENAME TO deposits;
CREATE INDEX purchases ON deposits(sponsor,demo,paid DESC);
