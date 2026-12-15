import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "server-game-client.ts"), "utf8");

test("client sends only the server action request contract", () => {
  assert.match(source, /matchId: string/);
  assert.match(source, /requestId: string/);
  assert.match(source, /expectedRevision: number/);
  assert.match(source, /intent: \{ \[key: string\]: ServerGameActionJson \}/);
  assert.match(source, /functions\.invoke<ServerGameActionResponse>/);
  assert.match(source, /"server-game-action"/);
  assert.doesNotMatch(source, /actorUserId|userId: string|scores:|gameState:/);
});

test("client requires a stable request ID and valid expected revision", () => {
  assert.match(source, /A match ID and stable request ID are required/);
  assert.match(source, /Number\.isSafeInteger\(request\.expectedRevision\)/);
  assert.match(source, /expectedRevision < 0/);
});

test("client propagates server errors and validates committed response shape", () => {
  assert.match(source, /if \(error\) throw error/);
  assert.match(source, /data\.committed !== true/);
  assert.match(source, /validateMatchView\(data\.match\)/);
  assert.match(source, /invalid game-action response/);
});

test("client response exposes server-projected state and terminal result only", () => {
  assert.match(source, /gameCode: string/);
  assert.match(source, /typeof match\.gameCode !== "string"/);
  assert.match(source, /state: ServerGameActionJson/);
  assert.match(source, /result: ServerGameActionJson \| null/);
  assert.match(source, /idempotentRetry\?: true/);
});

test("client loads state through the participant-only server endpoint", () => {
  assert.match(source, /loadServerGameState/);
  assert.match(source, /"server-game-state"/);
  assert.match(source, /body: \{ matchId \}/);
  assert.match(source, /invalid game-state response/);
});
