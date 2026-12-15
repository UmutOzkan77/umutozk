CREATE TABLE IF NOT EXISTS submissions (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  request_key TEXT NOT NULL UNIQUE,
  student TEXT NOT NULL,
  description TEXT NOT NULL,
  shot_count INTEGER NOT NULL CHECK (shot_count BETWEEN 1 AND 10),
  shared INTEGER NOT NULL CHECK (shared IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS public_feed ON submissions(shared,seq DESC);
CREATE TABLE IF NOT EXISTS screenshots (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 9),
  mime TEXT NOT NULL CHECK(mime IN ('image/webp','image/jpeg')),
  data TEXT NOT NULL CHECK(length(data) <= 218456),
  PRIMARY KEY (submission_id,position)
);
CREATE TABLE IF NOT EXISTS rate_windows (
  scope TEXT NOT NULL,
  minute INTEGER NOT NULL,
  client_key TEXT NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (scope,minute,client_key)
);
CREATE INDEX IF NOT EXISTS rate_windows_expiry ON rate_windows(minute);
