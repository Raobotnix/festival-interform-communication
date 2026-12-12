CREATE TABLE IF NOT EXISTS dashboard_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO dashboard_state (id, data, updated_at)
VALUES (1, '{"waffles":[],"players":[]}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
