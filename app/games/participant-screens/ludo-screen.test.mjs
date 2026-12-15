import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./ludo.tsx", import.meta.url), "utf8");

test("the Ludo participant screen keeps game rendering separate from server transport", () => {
  assert.match(source, /export function LudoParticipantScreen/);
  assert.match(source, /onAction/);
  assert.doesNotMatch(source, /supabase|submitServerGameAction|createServerGameRequestId/);
});

test("Ludo screen exposes only supported player intents", () => {
  assert.match(source, /onAction\(\{ type: "roll" \}\)/);
  assert.match(source, /onAction\(\{ type: "move", tokenIndex \}\)/);
  assert.match(source, /onAction\(\{ type: "pass" \}\)/);
});

test("the Ludo board track contains 52 unique in-bounds squares", () => {
  const match = source.match(/const TRACK_COORDS:[\\s\\S]*?= \\[([\\s\\S]*?)\\n\\];/);
  assert.ok(match, "track coordinates are defined");
  const coords = [...match[1].matchAll(/\\[(\\d+),\\s*(\\d+)\\]/g)]
    .map((item) => [Number(item[1]), Number(item[2])]);
  assert.equal(coords.length, 52);
  assert.equal(new Set(coords.map(([row, col]) => row + ":" + col)).size, 52);
  assert.ok(coords.every(([row, col]) => row >= 0 && row < 15 && col >= 0 && col < 15));
});
