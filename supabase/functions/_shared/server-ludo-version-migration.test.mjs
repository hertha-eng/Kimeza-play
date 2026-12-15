import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, "../../migrations/202612150002_pin_ludo_server_engine_version.sql"),
  "utf8",
);

test("pins Ludo to the implemented server version without making it launchable", () => {
  assert.match(migration, /game_code = 'ludo'/i);
  assert.match(migration, /engine_version = '1\.0\.0'/i);
  assert.doesNotMatch(migration, /implementation_status\s*=\s*'ready'/i);
});
