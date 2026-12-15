import test from "node:test";
import assert from "node:assert/strict";
import { getParticipantScreen, listParticipantScreenGameCodes } from "./participant-screen-registry.ts";

test("registers Ludo against its own participant screen", () => {
  assert.deepEqual(getParticipantScreen("ludo"), {
    gameCode: "ludo",
    screenId: "ludo",
    title: "Ludo",
  });
});

test("does not route unsupported games into the Ludo screen", () => {
  assert.equal(getParticipantScreen("chess"), null);
  assert.equal(getParticipantScreen("word_chain"), null);
  assert.deepEqual(listParticipantScreenGameCodes(), ["ludo"]);
});

test("unknown and empty game codes have no participant screen", () => {
  assert.equal(getParticipantScreen(""), null);
  assert.equal(getParticipantScreen("Ludo"), null);
});
