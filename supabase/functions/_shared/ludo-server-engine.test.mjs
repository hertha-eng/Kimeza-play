import test from "node:test";
import assert from "node:assert/strict";
import {
  LUDO_SERVER_ENGINE_VERSION,
  ludoServerEngine,
} from "./ludo-server-engine.ts";

const players = [
  { userId: "player-1", displayName: "Player One" },
  { userId: "player-2", displayName: "Player Two" },
];

function context(settings = {}) {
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

function random(value) {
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
    { type: "roll", value: 6 },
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


test("creates valid 3-player and 4-player states without imposing a four-player room-wide limit", () => {
  const three = ludoServerEngine.createInitialState({
    ...context(),
    players: [...players, { userId: "player-3", displayName: "Player Three" }],
  });
  const four = ludoServerEngine.createInitialState({
    ...context(),
    players: [...players,
      { userId: "player-3", displayName: "Player Three" },
      { userId: "player-4", displayName: "Player Four" }],
  });
  assert.equal(three.players.length, 3);
  assert.equal(four.players.length, 4);
  assert.deepEqual(four.players.map((player) => player.color), ["red", "green", "yellow", "blue"]);
});

test("maps placement points for every participant in 3-player and 4-player results", () => {
  const three = ludoServerEngine.createInitialState({
    ...context(),
    players: [...players, { userId: "player-3", displayName: "Player Three" }],
  });
  const four = ludoServerEngine.createInitialState({
    ...context(),
    players: [...players,
      { userId: "player-3", displayName: "Player Three" },
      { userId: "player-4", displayName: "Player Four" }],
  });
  const threeResult = ludoServerEngine.getResult({
    ...three, game_over: true, winner_user_id: "player-2",
    placements: ["player-2", "player-3", "player-1"],
  });
  const fourResult = ludoServerEngine.getResult({
    ...four, game_over: true, winner_user_id: "player-3",
    placements: ["player-3", "player-1", "player-2", "player-4"],
  });
  assert.deepEqual(threeResult.playerScores, { "player-1": 0, "player-2": 3, "player-3": 2 });
  assert.deepEqual(fourResult.playerScores, { "player-1": 2, "player-2": 1, "player-3": 4, "player-4": 0 });
});

test("the third consecutive six forfeits the turn through the trusted adapter", async () => {
  let state = ludoServerEngine.createInitialState(context());
  for (const tokenIndex of [0, 1]) {
    const roll = await ludoServerEngine.resolveAction(state, { type: "roll" }, "player-1", random(5));
    assert.equal(roll.accepted, true);
    state = ludoServerEngine.applyAction(state, roll.action, "player-1");

    const move = await ludoServerEngine.resolveAction(
      state, { type: "move", tokenIndex }, "player-1", random(0),
    );
    assert.equal(move.accepted, true);
    state = ludoServerEngine.applyAction(state, move.action, "player-1");
    assert.equal(state.current_player_index, 0);
    assert.equal(state.consecutive_sixes, tokenIndex + 1);
  }

  const thirdRoll = await ludoServerEngine.resolveAction(
    state, { type: "roll" }, "player-1", random(5),
  );
  assert.equal(thirdRoll.accepted, true);
  state = ludoServerEngine.applyAction(state, thirdRoll.action, "player-1");

  assert.equal(state.current_player_index, 1);
  assert.equal(state.dice_rolled, false);
  assert.equal(state.dice_value, null);
  assert.equal(state.consecutive_sixes, 0);
});

test("restore rejects corrupt rosters, placements and inconsistent dice state", () => {
  const initial = ludoServerEngine.serialize(ludoServerEngine.createInitialState(context()));
  assert.throws(() => ludoServerEngine.restore({
    ...initial,
    players: [initial.players[0], { ...initial.players[1], user_id: "player-1" }],
  }), /stored Ludo state is invalid/);
  assert.throws(() => ludoServerEngine.restore({
    ...initial,
    placements: ["not-a-participant"],
  }), /stored Ludo state is invalid/);
  assert.throws(() => ludoServerEngine.restore({
    ...initial,
    dice_rolled: true,
    dice_value: null,
  }), /stored Ludo state is invalid/);
});


test("completes a legal final move and produces the terminal result and full score map", async () => {
  const initial = ludoServerEngine.createInitialState(context());
  const nearFinish = {
    ...initial,
    players: initial.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [57, 57, 57, 54] : [-1, -1, -1, -1],
    })),
  };
  let state = ludoServerEngine.restore(ludoServerEngine.serialize(nearFinish));

  const roll = await ludoServerEngine.resolveAction(
    state, { type: "roll" }, "player-1", random(2),
  );
  assert.deepEqual(roll, { accepted: true, action: { type: "roll", value: 3 } });
  state = ludoServerEngine.applyAction(state, roll.action, "player-1");

  const move = await ludoServerEngine.resolveAction(
    state, { type: "move", tokenIndex: 3 }, "player-1", random(0),
  );
  assert.deepEqual(move, { accepted: true, action: { type: "move", tokenIndex: 3 } });
  state = ludoServerEngine.applyAction(state, move.action, "player-1");

  assert.equal(state.game_over, true);
  assert.equal(ludoServerEngine.getStatus(state), "completed");
  assert.deepEqual(state.placements, ["player-1"]);
  const result = ludoServerEngine.getResult(state);
  assert.ok(result);
  assert.equal(result.outcome, "win");
  assert.deepEqual(result.winnerUserIds, ["player-1"]);
  assert.deepEqual(result.playerScores, { "player-1": 2, "player-2": 0 });
  assert.equal(result.endReason, "winner_ends");
});

test("restores a terminal Winner Ends state after its winner remains the last actor", () => {
  const initial = ludoServerEngine.createInitialState(context());
  const terminal = {
    ...initial,
    players: initial.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [57, 57, 57, 57] : player.tokens,
    })),
    game_over: true,
    winner_user_id: "player-1",
    placements: ["player-1"],
  };
  const restored = ludoServerEngine.restore(ludoServerEngine.serialize(terminal));
  assert.equal(restored.game_over, true);
  assert.equal(restored.current_player_index, 0);
  assert.equal(restored.winner_user_id, "player-1");
});

test("restores a terminal Continue for Placements state after the final player is assigned", () => {
  const initial = ludoServerEngine.createInitialState({
    ...context(),
    players: [...players, { userId: "player-3", displayName: "Player Three" }],
    settings: { finish_mode: "continue_for_placements" },
  });
  const terminal = {
    ...initial,
    players: initial.players.map((player, index) => ({
      ...player,
      tokens: index === 2 ? [57, 57, 57, 57] : player.tokens,
    })),
    current_player_index: 2,
    game_over: true,
    winner_user_id: "player-1",
    placements: ["player-1", "player-2", "player-3"],
  };
  const restored = ludoServerEngine.restore(ludoServerEngine.serialize(terminal));
  assert.equal(restored.game_over, true);
  assert.deepEqual(restored.placements, ["player-1", "player-2", "player-3"]);
});
