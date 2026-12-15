import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "../../app/games/rooms.tsx"), "utf8");

test("generic activity matches open through the server-authoritative match route", () => {
  assert.match(source, /result\.game_code === "word_chain" \? game\.route : "\/games\/server-match"/);
  assert.match(source, /router\.replace\(\{ pathname: matchRoute as never, params: \{ room: result\.match_id \} \}\)/);
});

test("legacy Word Chain activity keeps its established game route", () => {
  assert.match(source, /result\.game_code === "word_chain" \? game\.route/);
});

test("all challenge and activity launch paths share the same runtime route resolver", () => {
  assert.equal((source.match(/matchRouteForGame\(/g) ?? []).length, 4);
});
