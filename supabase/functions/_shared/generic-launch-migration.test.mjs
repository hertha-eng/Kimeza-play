import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, "../../migrations/202612110005_launch_ready_game_activities.sql"),
  "utf8",
);

test("persists the locked roster as a safe match capacity when a game has no fixed maximum", () => {
  assert.match(migration, /coalesce\(v_config\.max_players,v_count\),v_config\.min_players/i);
});

test("generic launch stores a neutral state for the server engine to initialize", () => {
  assert.match(migration, /v_activity\.rules_version,\s*'\{\}'::jsonb/i);
  assert.doesNotMatch(migration, /'current_turn_user_id'|'words'|'turn_number'|'started'/i);
  assert.doesNotMatch(migration, /v_first_player/i);
});

test("generic launch does not assign legacy match timer defaults as game rules", () => {
  const insert = migration.match(/insert into public\.matches\(([\s\S]*?)\)\s*values\(([\s\S]*?)\)\s*returning \* into v_match/i);
  assert.ok(insert, "generic match insert must exist");
  assert.doesNotMatch(insert[1], /turn_duration_seconds|match_duration_seconds/i);
  assert.doesNotMatch(insert[2], /turn_duration_seconds|match_duration_seconds/i);
  assert.match(migration, /Timer behaviour belongs to the versioned activity settings/i);
});

test("generic launch persists a deterministic one-based participant order", () => {
  assert.match(migration, /player_order/i);
  assert.match(migration, /row_number\(\) over \(order by p\.invited_at,p\.id\)/i);
});
