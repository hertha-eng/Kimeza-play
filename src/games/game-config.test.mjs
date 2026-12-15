import test from "node:test";
import assert from "node:assert/strict";
import { LUDO_CONFIGURATION, isGameConfigurationLaunchable } from "./game-config.ts";

test("Ludo is configured as a launchable two-to-four-player shared game", () => {
  assert.equal(isGameConfigurationLaunchable(LUDO_CONFIGURATION), true);
  assert.equal(LUDO_CONFIGURATION.players.minPlayers, 2);
  assert.equal(LUDO_CONFIGURATION.players.maxPlayers, 4);
  assert.deepEqual(LUDO_CONFIGURATION.players.supportedModes, ["head_to_head", "multiplayer"]);
});

test("Ludo does not advertise unconfigured team play", () => {
  assert.equal(LUDO_CONFIGURATION.teams.supported, false);
  assert.equal(LUDO_CONFIGURATION.players.supportedModes.includes("team_based"), false);
});

test("Ludo uses server-controlled untimed turns and a registered shared-match screen", async () => {
  assert.equal(LUDO_CONFIGURATION.timers.mode, "none");
  assert.equal(LUDO_CONFIGURATION.challenges.supported, true);
  const { getParticipantScreen } = await import("./participant-screen-registry.ts");
  assert.equal(getParticipantScreen("ludo")?.screenId, "ludo");
});

test("Ludo is available in the catalogue without changing Word Chain behaviour", async () => {
  const { GAME_CATALOG } = await import("./catalog.ts");
  const ludo = GAME_CATALOG.find((game) => game.id === "ludo");
  const wordChain = GAME_CATALOG.find((game) => game.id === "word-chain");
  assert.equal(ludo?.availability, "available");
  assert.equal(ludo?.route, "/games/server-match");
  assert.equal(wordChain?.availability, "available");
});
