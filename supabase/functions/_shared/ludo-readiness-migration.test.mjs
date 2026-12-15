import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, "../../migrations/202612150003_enable_ludo_server_runtime.sql"),
  "utf8",
);

test("enables only the exact registered Ludo server engine version", () => {
  assert.match(migration, /where game_code = 'ludo'[\s\S]*?and engine_version = '1\.0\.0'/i);
  assert.match(migration, /engine_version = '1\.0\.0'/i);
  assert.match(migration, /implementation_status = 'ready'/i);
});

test("Ludo readiness supports only shared head-to-head and multiplayer play", () => {
  assert.match(migration, /supported_session_models = array\['shared_match'\]/i);
  assert.match(migration, /supported_play_modes = array\['head_to_head','multiplayer'\]/i);
  assert.match(migration, /min_players = 2/i);
  assert.match(migration, /max_players = 4/i);
  assert.match(migration, /challenges_supported = true/i);
  assert.doesNotMatch(migration, /team_based/);
});

test("Ludo exposes only the two implemented finish modes", () => {
  assert.match(migration, /'finish_mode'/i);
  assert.match(migration, /'winner_ends'/i);
  assert.match(migration, /'continue_for_placements'/i);
});

test("migration fails closed if the pinned Ludo engine is not present", () => {
  assert.match(migration, /if not exists \([\s\S]*?engine_version = '1\.0\.0'[\s\S]*?raise exception/i);
});
