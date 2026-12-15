import test from "node:test";
import assert from "node:assert/strict";
import {
  getServerGameEngine,
  listServerGameEngines,
} from "./server-engine-registry.ts";
import { LUDO_SERVER_ENGINE_VERSION, ludoServerEngine } from "./ludo-server-engine.ts";

test("server bootstrap registers Ludo by its exact engine and rules versions", async () => {
  await import("./server-engine-bootstrap.ts");
  assert.equal(
    getServerGameEngine("ludo", LUDO_SERVER_ENGINE_VERSION, ludoServerEngine.rulesVersion),
    ludoServerEngine,
  );
  assert.deepEqual(listServerGameEngines(), ["ludo@1.0.0#1.0"]);
});
