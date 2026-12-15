import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../server-game-state/index.ts", import.meta.url), "utf8");

test("requires an authenticated user and a match ID only", () => {
  assert.match(source, /Authorization/);
  assert.match(source, /auth\.getUser\(\)/);
  assert.match(source, /Object\.keys\(body\).*key !== "matchId"/s);
  assert.match(source, /UUID\.test\(body\.matchId\)/);
});

test("keeps Word Chain on its existing runtime", () => {
  assert.match(source, /match\.game_code === "word_chain" \|\| !match\.game_activity_id/);
  assert.match(source, /code: "LEGACY_RUNTIME"/);
});

test("requires locked roster membership before exposing a match view", () => {
  assert.match(source, /representation_locked_at/);
  assert.match(source, /roster\.some\(\(p\) => p\.user_id === actor\.id\)/);
  assert.match(source, /code: "NOT_A_PARTICIPANT"/);
});

test("resolves only the exact pinned server engine", () => {
  assert.match(source, /getServerGameEngine\(match\.game_code, match\.engine_version, match\.rule_version\)/);
  assert.match(source, /code: "ENGINE_NOT_REGISTERED"/);
});

test("returns only the engine-projected participant view", () => {
  assert.match(source, /engine\.getViewForPlayer\(state, \{ viewerUserId: actor\.id, viewerRole: "player" \}\)/);
  assert.match(source, /gameCode: match\.game_code/);
  assert.match(source, /state: view/);
  assert.doesNotMatch(source, /state: match\.game_state/);
});

test("creates revision-zero initial state without accepting client state", () => {
  assert.match(source, /revision === 0 && match\.status === "open"/);
  assert.match(source, /engine\.createInitialState\(context\)/);
  assert.match(source, /engine\.restore\(match\.game_state as ServerJsonValue\)/);
});


test("resolves participant display names without exposing the raw roster", () => {
  assert.match(source, /from\("profiles"\)/);
  assert.match(source, /select\("id,display_name"\)/);
  assert.match(source, /displayName: displayNames\.get\(p\.user_id\) \|\| "Kimeza member"/);
  assert.match(source, /state: view/);
});

test("loads the locked roster in its persisted player order", () => {
  assert.match(source, /order\("player_order", \{ ascending: true \}\)/);
});
