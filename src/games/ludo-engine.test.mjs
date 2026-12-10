import test from "node:test";
import assert from "node:assert/strict";

import {
  createLudoState,
  passLudoTurn,
  legalLudoMoves,
  rollLudoDice,
  applyLudoMove,
} from "./ludo-engine.ts";

function makeState() {
  return createLudoState([
    { user_id: "player-1", display_name: "Player One" },
    { user_id: "player-2", display_name: "Player Two" },
  ]);
}

test("a non-six with no legal move passes to the next player", () => {
  const state = {
    ...makeState(),
    dice_value: 3,
    dice_rolled: true,
  };

  assert.deepEqual(legalLudoMoves(state, 3), []);

  const next = passLudoTurn(state);

  assert.equal(next.current_player_index, 1);
  assert.equal(next.dice_value, null);
  assert.equal(next.dice_rolled, false);
  assert.equal(next.consecutive_sixes, 0);
  assert.deepEqual(JSON.parse(next.last_action), {
    type: "no_legal_move",
    user_id: "player-1",
    roll: 3,
    extra_turn: false,
  });
});

test("a six with no legal move keeps the turn and records the six", () => {
  const base = makeState();
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [55, 56, 57, 57] : [...player.tokens],
    })),
    dice_value: 6,
    dice_rolled: true,
  };

  assert.deepEqual(legalLudoMoves(state, 6), []);

  const next = passLudoTurn(state);

  assert.equal(next.current_player_index, 0);
  assert.equal(next.dice_value, null);
  assert.equal(next.dice_rolled, false);
  assert.equal(next.consecutive_sixes, 1);
  assert.equal(JSON.parse(next.last_action).extra_turn, true);
});

test("passing is rejected when a legal move exists", () => {
  const state = {
    ...makeState(),
    dice_value: 6,
    dice_rolled: true,
  };

  assert.throws(() => passLudoTurn(state), /You still have a legal move/);
});

test("passing does not mutate the original game state", () => {
  const state = {
    ...makeState(),
    dice_value: 2,
    dice_rolled: true,
  };
  const original = structuredClone(state);

  passLudoTurn(state);

  assert.deepEqual(state, original);
});

test("the third consecutive six forfeits the turn", () => {
  const state = {
    ...makeState(),
    consecutive_sixes: 2,
  };

  const next = rollLudoDice(state, () => 0.99);

  assert.equal(next.current_player_index, 1);
  assert.equal(next.consecutive_sixes, 0);
  assert.equal(next.dice_value, null);
  assert.equal(next.dice_rolled, false);
  assert.equal(JSON.parse(next.last_action).type, "three_sixes");
});

test("a token captures an opponent on a non-safe square", () => {
  const base = makeState();
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [5, -1, -1, -1] : [46, -1, -1, -1],
    })),
    dice_value: 2,
    dice_rolled: true,
  };

  const next = applyLudoMove(state, 0);

  assert.equal(next.players[0].tokens[0], 7);
  assert.equal(next.players[1].tokens[0], -1);
  assert.deepEqual(JSON.parse(next.last_action).captured, ["player-2"]);
});

test("an opponent on a safe square cannot be captured", () => {
  const base = makeState();
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [6, -1, -1, -1] : [47, -1, -1, -1],
    })),
    dice_value: 2,
    dice_rolled: true,
  };

  const next = applyLudoMove(state, 0);

  assert.equal(next.players[0].tokens[0], 8);
  assert.equal(next.players[1].tokens[0], 47);
  assert.deepEqual(JSON.parse(next.last_action).captured, []);
});

test("a token needs an exact roll to finish", () => {
  const base = makeState();
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [56, 57, 57, 57] : [...player.tokens],
    })),
  };

  assert.deepEqual(legalLudoMoves(state, 2), []);
  assert.deepEqual(legalLudoMoves(state, 1), [0]);
});

test("an exact finishing move completes the player's game in Winner Ends mode", () => {
  const base = makeState();
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [56, 57, 57, 57] : [...player.tokens],
    })),
    dice_value: 1,
    dice_rolled: true,
  };

  const next = applyLudoMove(state, 0);

  assert.equal(next.players[0].tokens.every((position) => position === 57), true);
  assert.equal(next.winner_user_id, "player-1");
  assert.deepEqual(next.placements, ["player-1"]);
  assert.equal(next.game_over, true);
  assert.equal(next.current_player_index, 0);
});

test("Continue for Placements lets the remaining players keep playing", () => {
  const base = createLudoState([
    { user_id: "player-1", display_name: "Player One" },
    { user_id: "player-2", display_name: "Player Two" },
    { user_id: "player-3", display_name: "Player Three" },
  ], 0, "continue_for_placements");
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 0 ? [56, 57, 57, 57] : [...player.tokens],
    })),
    dice_value: 1,
    dice_rolled: true,
  };

  const next = applyLudoMove(state, 0);

  assert.deepEqual(next.placements, ["player-1"]);
  assert.equal(next.winner_user_id, null);
  assert.equal(next.game_over, false);
  assert.equal(next.current_player_index, 1);
  assert.deepEqual(legalLudoMoves(next, 6), [0, 1, 2, 3]);
});

test("Continue for Placements assigns the final player automatically", () => {
  const base = createLudoState([
    { user_id: "player-1", display_name: "Player One" },
    { user_id: "player-2", display_name: "Player Two" },
    { user_id: "player-3", display_name: "Player Three" },
  ], 0, "continue_for_placements");
  const state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      tokens: index === 1 ? [56, 57, 57, 57] : [...player.tokens],
    })),
    current_player_index: 1,
    placements: ["player-1"],
    dice_value: 1,
    dice_rolled: true,
  };

  const next = applyLudoMove(state, 0);

  assert.deepEqual(next.placements, ["player-1", "player-2", "player-3"]);
  assert.equal(next.winner_user_id, "player-1");
  assert.equal(next.game_over, true);
  assert.deepEqual(legalLudoMoves(next, 6), []);
});

test("a finished player is skipped when turns advance", () => {
  const base = createLudoState([
    { user_id: "player-1", display_name: "Player One" },
    { user_id: "player-2", display_name: "Player Two" },
    { user_id: "player-3", display_name: "Player Three" },
  ]);
  const state = {
    ...base,
    current_player_index: 0,
    placements: ["player-2"],
    dice_value: 2,
    dice_rolled: true,
  };

  const next = passLudoTurn(state);

  assert.equal(next.current_player_index, 2);
});

test("Ludo placement points match the agreed two-player schedule", async () => {
  const { getLudoPlacementPoints } = await import("./ludo-engine.ts");
  assert.deepEqual([1, 2].map((place) => getLudoPlacementPoints(2, place)), [2, 0]);
});

test("Ludo placement points match the agreed three-player schedule", async () => {
  const { getLudoPlacementPoints } = await import("./ludo-engine.ts");
  assert.deepEqual([1, 2, 3].map((place) => getLudoPlacementPoints(3, place)), [3, 2, 0]);
});

test("Ludo placement points match the agreed four-player schedule", async () => {
  const { getLudoPlacementPoints } = await import("./ludo-engine.ts");
  assert.deepEqual([1, 2, 3, 4].map((place) => getLudoPlacementPoints(4, place)), [4, 2, 1, 0]);
});

test("unplaced players receive zero points and invalid scoring inputs are rejected", async () => {
  const { getLudoPlacementPoints } = await import("./ludo-engine.ts");
  assert.equal(getLudoPlacementPoints(4, null), 0);
  assert.throws(() => getLudoPlacementPoints(1, 1), /2, 3 or 4 players/);
  assert.throws(() => getLudoPlacementPoints(4, 5), /placement is invalid/);
});
