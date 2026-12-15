import test from "node:test";
import assert from "node:assert/strict";
import { createServerGameRequestId } from "./server-game-request.ts";

test("creates RFC 4122 version 4 UUIDs accepted by the server endpoint", () => {
  const ids = Array.from({ length: 100 }, () => createServerGameRequestId());
  for (const id of ids) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  }
  assert.equal(new Set(ids).size, ids.length);
});
