CREATE TABLE IF NOT EXISTS scoreboards (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  columns_json TEXT NOT NULL,
  list_title TEXT NOT NULL,
  lists_enabled INTEGER NOT NULL DEFAULT 1,
  scores_public INTEGER NOT NULL DEFAULT 1,
  lists_public INTEGER NOT NULL DEFAULT 0,
  editor_salt TEXT,
  editor_hash TEXT,
  viewer_salt TEXT,
  viewer_hash TEXT,
  data TEXT NOT NULL DEFAULT '{"players":[],"lists":[]}',
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO scoreboards (
  id, title, columns_json, list_title, lists_enabled, scores_public, lists_public,
  data, revision, created_at, updated_at
)
SELECT
  'festival-dashboard', 'Festival scoreboard', '["Keepy-uppies","Shots on goal"]',
  'Waffles owed', 1, 1, 0,
  json_object(
    'players', json(COALESCE((
      SELECT json_group_array(json_object(
        'id', json_extract(player.value, '$.id'),
        'name', json_extract(player.value, '$.name'),
        'scores', json_array(
          COALESCE(json_extract(player.value, '$.keepyUppies'), 0),
          COALESCE(json_extract(player.value, '$.shotsOnGoal'), 0)
        )
      )) FROM json_each(d.data, '$.players') AS player
    ), '[]')),
    'lists', json(COALESCE((
      SELECT json_group_array(json_object(
        'id', json_extract(waffle.value, '$.id'),
        'text', trim(
          COALESCE(json_extract(waffle.value, '$.recipient'), '') || ' · ' ||
          COALESCE(json_extract(waffle.value, '$.from'), '') ||
          CASE WHEN COALESCE(json_extract(waffle.value, '$.note'), '') = '' THEN ''
            ELSE ' — ' || json_extract(waffle.value, '$.note') END
        ),
        'done', json(CASE WHEN COALESCE(json_extract(waffle.value, '$.fulfilled'), 0) <> 0 THEN 'true' ELSE 'false' END)
      )) FROM json_each(d.data, '$.waffles') AS waffle
    ), '[]'))
  ), d.revision, d.updated_at, d.updated_at
FROM dashboard_state AS d
WHERE d.id = 1;
