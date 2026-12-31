-- Bounded dimensions only. No per-visitor or per-thread records.
CREATE TABLE activity (
  hour INTEGER NOT NULL,
  event TEXT NOT NULL,
  detail TEXT NOT NULL,
  hits INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (hour, event, detail)
) WITHOUT ROWID;
CREATE TRIGGER activity_retention AFTER INSERT ON activity
BEGIN
  DELETE FROM activity WHERE hour < NEW.hour - 35 * 86400;
END;
