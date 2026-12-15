import test from "node:test";
import assert from "node:assert/strict";
import {
  LUDO_SERVER_ENGINE_VERSION,
  ludoServerEngine,
} from "./ludo-server-engine.ts";
import type { ServerEngineContext, ServerRandomSource } from "./server-engine-contract.ts";

const players = [
  { userId: "player-1", displayName: "Player One" },
  { userId: "player-2", displayName: "Player Two" },
];

function context(settings: Record<string, unknown> = {}): ServerEngineContext {
  return {
    gameCode: "ludo",
    engineVersion: LUDO_SERVER_ENGINE_VERSION,
    rulesVersion: "1.0",
    matchId: "match-1",
    players,
    settings,
    randomSeed: "private-seed",
  };
}

function random(value: number): ServerRandomSource {
  return { nextInt: async (max) => value % max };
}

test("creates a pinned 2-player Ludo state and validates finish mode", () => {
  const state = ludoServerEngine.createInitialState(context());
  assert.equal(state.players.length, 2);
  assert.equal(state.players[0].user_id, "player-1");
  assert.equal(state.finish_mode, "winner_ends");
  assert.equal(ludoServerEngine.engineVersion, "1.0.0");
  assert.equal(ludoServerEngine.rulesVersion, "1.0");
  assert.throws(
    () => ludoServerEngine.createInitialState(context({ finish_mode: "unsupported" })),
    /finish mode is invalid/,
  );
});

test("rejects actions from players who do not own the current turn", async () => {
  const state = ludoServerEngine.createInitialState(context());
  const resolution = await ludoServerEngine.resolveAction(state, { type: "roll" }, "player-2", random(0));
  assert.deepEqual(resolution, {
    accepted: false,
    code: "NOT_YOUR_TURN",
    message: "It is not your turn.",
  });
});

test("resolves dice rolls on the server and never accepts a client dice value", async () => {
  const state = ludoServerEngine.createInitialState(context());
  const resolution = await ludoServerEngine.resolveAction(state, { type: "roll" }, "player-1", random(5));
  assert.deepEqual(resolution, { accepted: true, action: { type: "roll", value: 6 } });
  const next = ludoServerEngine.applyAction(state, resolution.action, "player-1");
  assert.equal(next.dice_value, 6);
  assert.equal(next.dice_rolled, true);

  const forged = await ludoServerEngine.resolveAction(
    state,
    { type: "roll", value: 6 } as never,
    "player-1",
    random(0),
  );
  assert.equal(forged.accepted, false);
});

test("requires a legal move and verifies the actor before applying it", async () => {
  const initial = ludoServerEngine.createInitialState(context());
  const rolled = ludoServerEngine.applyAction(initial, { type: "roll", value: 6 }, "player-1");
  const resolution = await ludoServerEngine.resolveAction(
    rolled,
    { type: "move", tokenIndex: 0 },
    "player-1",
    random(0),
  );
  assert.deepEqual(resolution, { accepted: true, action: { type: "move", tokenIndex: 0 } });
  const moved = ludoServerEngine.applyAction(rolled, resolution.action, "player-1");
  assert.equal(moved.players[0].tokens[0], 0);
  assert.equal(moved.dice_rolled, false);
  assert.throws(
    () => ludoServerEngine.applyAction(rolled, resolution.action, "player-2"),
    /current player/,
  );
});

test("allows passing only when no legal token move exists", async () => {
  const initial = ludoServerEngine.createInitialState(context());
  const rolled = ludoServerEngine.applyAction(initial, { type: "roll", value: 3 }, "player-1");
  const resolution = await ludoServerEngine.resolveAction(
    rolled,
    { type: "pass" },
    "player-1",
    random(0),
  );
  assert.deepEqual(resolution, { accepted: true, action: { type: "pass" } });
  const next = ludoServerEngine.applyAction(rolled, resolution.action, "player-1");
  assert.equal(next.current_player_index, 1);
});

test("returns complete participant score mapping when the match ends", () => {
  const initial = ludoServerEngine.createInitialState(context());
  const terminal = {
    ...initial,
    game_over: true,
    winner_user_id: "player-1",
    placements: ["player-1", "player-2"],
  };
  const result = ludoServerEngine.getResult(terminal);
  assert.ok(result);
  assert.deepEqual(result.winnerUserIds, ["player-1"]);
  assert.deepEqual(result.playerScores, { "player-1": 2, "player-2": 0 });
  assert.equal(result.outcome, "win");
});

test("serializes, restores and returns only a participant view", () => {
  const initial = ludoServerEngine.createInitialState(context());
  const serialized = ludoServerEngine.serialize(initial);
  const restored = ludoServerEngine.restore(serialized);
  assert.deepEqual(restored, initial);
  assert.deepEqual(ludoServerEngine.getViewForPlayer(restored, {
    viewerUserId: "player-2",
    viewerRole: "player",
  }), serialized);
  assert.throws(
    () => ludoServerEngine.getViewForPlayer(restored, {
      viewerUserId: "outsider",
      viewerRole: "spectator",
    }),
    /Only a Ludo participant/,
  );
});
