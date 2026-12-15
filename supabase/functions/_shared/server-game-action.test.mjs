import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "../server-game-action/index.ts"), "utf8");

test("authenticates the caller with Supabase Auth before runtime access", () => {
  assert.match(source, /userClient\.auth\.getUser\(\)/);
  assert.match(source, /Authorization: authorization/);
  assert.match(source, /if \(authError \|\| !actor\)/);
});

test("accepts only an action intent and rejects client-supplied authority fields", () => {
  assert.match(source, /\["matchId", "requestId", "expectedRevision", "intent"\]/);
  assert.match(source, /Do not send state, scores, results or actor identity/);
  assert.doesNotMatch(source, /body\.(userId|actorUserId|state|result|scores)\b/);
});

test("keeps legacy Word Chain on its existing trusted runtime", () => {
  assert.match(source, /match\.game_code === "word_chain"/);
  assert.match(source, /LEGACY_RUNTIME/);
});

test("requires locked match membership and exact pinned engine versions", () => {
  assert.match(source, /representation_locked_at/);
  assert.match(source, /p\.user_id === actor\.id/);
  assert.match(source, /getServerGameEngine\(match\.game_code, match\.engine_version, match\.rule_version\)/);
  assert.match(source, /ENGINE_NOT_REGISTERED/);
});

test("uses the private match seed and HMAC counter-mode random source", () => {
  assert.match(source, /get_server_game_random_seed/);
  assert.match(source, /name: "HMAC", hash: "SHA-256"/);
  assert.match(source, /crypto\.subtle\.sign\("HMAC"/);
  assert.match(source, /rejection sampling|const limit = Math\.floor\(range \/ maxExclusive\)/i);
  assert.doesNotMatch(source, /Math\.random/);
});

test("commits only server-resolved actions through the atomic service-role RPC", () => {
  assert.match(source, /engine\.resolveAction\(currentState, body\.intent, actor\.id, random\)/);
  assert.match(source, /admin\.rpc\("commit_server_game_action"/);
  assert.match(source, /p_actor_user_id: actor\.id/);
  assert.match(source, /p_canonical_action: resolution\.action/);
  assert.match(source, /p_next_state: serializedState/);
  assert.match(source, /p_score_awards: scoreAwards/);
  assert.doesNotMatch(source, /\.from\("matches"\)\s*\.update/);
});

test("requires one server-calculated integer score for every participant at completion", () => {
  assert.match(source, /The terminal result must award an integer score to every participant/);
  assert.match(source, /scoreAwards = roster\.map/);
  assert.match(source, /Object\.keys\(scores\)/);
});

test("returns a viewer-specific state projection, not the stored raw state", () => {
  assert.match(source, /engine\.getViewForPlayer\(latestState/);
  assert.match(source, /gameCode: match\.game_code/);
  assert.match(source, /state: view/);
});

test("checks committed request idempotency before rejecting a stale client revision", () => {
  const retryLookup = source.indexOf("get_server_game_action_response");
  const revisionCheck = source.indexOf("revision !== body.expectedRevision");
  assert.ok(retryLookup >= 0 && revisionCheck > retryLookup);
  assert.match(source, /idempotentRetry: true/);
});

test("derives a distinct deterministic random stream for each request id", () => {
  assert.match(source, /createSeededRandomSource\(seedHex: string, requestId: string\)/);
  assert.match(source, /kimeza-game-action:/);
  assert.match(source, /createSeededRandomSource\(seed, body\.requestId\)/);
});

test("returns committed retries even after the match and activity have completed", () => {
  const retryLookup = source.indexOf("get_server_game_action_response");
  const matchActiveGuard = source.indexOf('if (!["open", "in_progress"].includes(match.status))');
  const activityActiveGuard = source.indexOf('if (!activity || activity.status !== "in_progress")');
  assert.ok(retryLookup >= 0);
  assert.ok(matchActiveGuard > retryLookup);
  assert.ok(activityActiveGuard > retryLookup);
  assert.ok(source.indexOf("idempotentRetry: true") > retryLookup);
});


test("uses profile display names when constructing the trusted game context", () => {
  assert.match(source, /from\("profiles"\)/);
  assert.match(source, /select\("id,display_name"\)/);
  assert.match(source, /displayName: displayNames\.get\(p\.user_id\) \|\| "Kimeza member"/);
});


test("includes the authoritative game code in both normal and idempotent responses", () => {
  const responsePayloads = source.match(/match: \{\s*id: match\.id,\s*gameCode: match\.game_code/g) ?? [];
  assert.equal(responsePayloads.length, 2);
});

test("loads the locked roster in its persisted player order", () => {
  assert.match(source, /order\("player_order", \{ ascending: true \}\)/);
});
