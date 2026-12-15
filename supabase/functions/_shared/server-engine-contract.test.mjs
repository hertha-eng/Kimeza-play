import test from "node:test";
import assert from "node:assert/strict";
import {
  isServerJsonValue,
  validateServerGameEngineAdapter,
} from "./server-engine-contract.ts";
import {
  clearServerGameEnginesForTests,
  getServerGameEngine,
  listServerGameEngines,
  registerServerGameEngine,
} from "./server-engine-registry.ts";

const adapter = (overrides = {}) => ({
  gameCode: "sample_game",
  engineVersion: "1.0.0",
  rulesVersion: "rules-1",
  createInitialState: () => ({ turn: 0 }),
  resolveAction: async (_state, intent) => ({ accepted: true, action: intent }),
  applyAction: (state) => ({ ...state, turn: state.turn + 1 }),
  getStatus: () => "in_progress",
  getResult: () => null,
  serialize: (state) => state,
  restore: (state) => state,
  getViewForPlayer: (state) => state,
  ...overrides,
});

test("requires all trusted server adapter methods and pinned versions", () => {
  assert.deepEqual(validateServerGameEngineAdapter(adapter()), []);
  assert.ok(validateServerGameEngineAdapter(adapter({ resolveAction: undefined })).some((x) => x.includes("resolveAction")));
  assert.ok(validateServerGameEngineAdapter(adapter({ rulesVersion: " " })).some((x) => x.includes("rulesVersion")));
});

test("accepts JSON-safe state and rejects non-finite or executable values", () => {
  assert.equal(isServerJsonValue({ list: [1, "two", null], ok: true }), true);
  assert.equal(isServerJsonValue({ value: Number.NaN }), false);
  assert.equal(isServerJsonValue(() => "not data"), false);
  assert.equal(isServerJsonValue(new Date()), false);
});

test("resolves only an exact game, engine and rules version", () => {
  clearServerGameEnginesForTests();
  const value = adapter();
  registerServerGameEngine(value);
  assert.equal(getServerGameEngine("sample_game", "1.0.0", "rules-1"), value);
  assert.equal(getServerGameEngine("sample_game", "1.0.0", "rules-2"), null);
  assert.equal(getServerGameEngine("sample_game", "2.0.0", "rules-1"), null);
  assert.deepEqual(listServerGameEngines(), ["sample_game@1.0.0#rules-1"]);
  assert.throws(() => registerServerGameEngine(value), /already registered/);
  clearServerGameEnginesForTests();
});
