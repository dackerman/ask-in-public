CREATE TABLE threads (
 id TEXT PRIMARY KEY, prompt TEXT NOT NULL, handle TEXT NOT NULL, guest TEXT NOT NULL,
 budget INTEGER NOT NULL CHECK (budget BETWEEN 10 AND 2500), total INTEGER NOT NULL,
 model TEXT NOT NULL, demo INTEGER NOT NULL, created INTEGER NOT NULL,
 checkout TEXT UNIQUE, paid INTEGER, turns TEXT NOT NULL DEFAULT '[]',
 version INTEGER NOT NULL DEFAULT 0, spent INTEGER NOT NULL DEFAULT 0 CHECK(spent >= 0 AND spent <= budget * 10000),
 lease TEXT, deadline INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX invites ON threads(guest,paid DESC);
CREATE INDEX drafts ON threads(created) WHERE paid IS NULL;
CREATE TABLE logins (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, destination TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, handle TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX session_expiry ON sessions(expires);
