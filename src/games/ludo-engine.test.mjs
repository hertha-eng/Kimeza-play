import test from "node:test";
import assert from "node:assert/strict";

import {
  createLudoState,
  passLudoTurn,
  legalLudoMoves,
  rollLudoDice,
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
