import test from "node:test";
import assert from "node:assert/strict";

import {
  registerGameEngine,
  getGameEngine,
  listRegisteredGameEngines,
} from "./engine-registry.ts";

function makeEngine(gameCode) {
  return {
    gameCode,
    engineVersion: "1.0",
    createInitialState: () => ({ turn: 0 }),
    validateAction: () => ({ valid: true }),
    applyAction: (state) => ({ ...state, turn: state.turn + 1 }),
    getStatus: () => "in_progress",
    getResult: () => null,
    serialize: (state) => state,
    restore: (state) => state,
  };
}

test("registers and resolves a game engine by its stable game code", () => {
  const engine = makeEngine("registry-test-word-game");
  registerGameEngine(engine);
  assert.equal(getGameEngine("registry-test-word-game"), engine);
  assert.equal(listRegisteredGameEngines().includes("registry-test-word-game"), true);
});

test("rejects duplicate engine registrations", () => {
  registerGameEngine(makeEngine("registry-test-duplicate"));
  assert.throws(() => registerGameEngine(makeEngine("registry-test-duplicate")), /already registered/);
});

test("rejects incomplete engine adapters", () => {
  assert.throws(
    () => registerGameEngine({ gameCode: "registry-test-invalid", engineVersion: "1.0" }),
    /Invalid game engine/,
  );
});

test("returns null when an engine has not been registered", () => {
  assert.equal(getGameEngine("registry-test-not-registered"), null);
});
