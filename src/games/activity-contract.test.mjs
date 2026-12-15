import test from "node:test";
import assert from "node:assert/strict";

import {
  validateCreateGameActivity,
  getActivityParticipantLimits,
  resolveSharedRoomPlayMode,
} from "./activity-contract.ts";
import {
  WORD_CHAIN_CONFIGURATION,
  LUDO_CONFIGURATION,
} from "./game-config.ts";

const roomLimits = { maxActiveMembers: 12 };
const members = ["player-1", "player-2", "player-3"];

function makeInput(overrides = {}) {
  return {
    roomSessionId: "room-1",
    gameCode: "word_chain",
    sessionModel: "shared_match",
    playMode: "head_to_head",
    participants: [
      {
        userId: "player-1",
        representation: { scope: "none", entityId: null, confirmed: true },
      },
      {
        userId: "player-2",
        representation: { scope: "none", entityId: null, confirmed: true },
      },
    ],
    settings: { matchDurationSeconds: 300 },
    ...overrides,
  };
}

const validate = (input, config = WORD_CHAIN_CONFIGURATION, active = members, limits = roomLimits) =>
  validateCreateGameActivity(input, config, limits, active);

test("accepts a valid two-player Word Chain activity", () => {
  assert.deepEqual(validate(makeInput()), []);
});

test("rejects a game code that does not match the selected configuration", () => {
  const issues = validate(makeInput({ gameCode: "ludo" }));
  assert.ok(issues.some((issue) => issue.path === "gameCode"));
});

test("rejects duplicate, missing, and non-member participants", () => {
  const duplicate = makeInput({
    participants: [
      { userId: "player-1", representation: { scope: "none", entityId: null, confirmed: true } },
      { userId: "player-1", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
  });
  assert.ok(validate(duplicate).some((issue) => issue.path === "participants"));

  const outsider = makeInput({
    participants: [
      { userId: "player-1", representation: { scope: "none", entityId: null, confirmed: true } },
      { userId: "outsider", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
  });
  assert.ok(validate(outsider).some((issue) => issue.message.includes("active room member")));
});

test("requires explicit representation confirmation and consistent entity selection", () => {
  const unconfirmed = makeInput({
    participants: [
      { userId: "player-1", representation: { scope: "club", entityId: "club-1", confirmed: false } },
      { userId: "player-2", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
  });
  assert.ok(validate(unconfirmed).some((issue) => issue.message.includes("must confirm")));

  const inconsistent = makeInput({
    participants: [
      { userId: "player-1", representation: { scope: "none", entityId: "club-1", confirmed: true } },
      { userId: "player-2", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
  });
  assert.ok(validate(inconsistent).some((issue) => issue.path.endsWith("entityId")));
});

test("enforces game player limits independently of room capacity", () => {
  const onePlayer = makeInput({
    participants: [
      { userId: "player-1", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
  });
  assert.ok(validate(onePlayer).some((issue) => issue.message.includes("at least 2")));

  const threePlayers = makeInput({
    participants: [
      { userId: "player-1", representation: { scope: "none", entityId: null, confirmed: true } },
      { userId: "player-2", representation: { scope: "none", entityId: null, confirmed: true } },
      { userId: "player-3", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
  });
  assert.ok(validate(threePlayers).some((issue) => issue.message.includes("at most 2")));
});

test("rejects room membership above the operational capacity", () => {
  const issues = validate(makeInput(), WORD_CHAIN_CONFIGURATION, members, { maxActiveMembers: 2 });
  assert.ok(issues.some((issue) => issue.path === "roomCapacity"));
});

test("does not permit Ludo team play until team rules are configured", () => {
  const input = makeInput({
    gameCode: "ludo",
    playMode: "team_based",
    participants: [
      { userId: "player-1", representation: { scope: "none", entityId: null, confirmed: true } },
      { userId: "player-2", representation: { scope: "none", entityId: null, confirmed: true } },
    ],
    teamPlan: {
      assignment: "host",
      teams: [
        { id: "team-a", name: "Team A", participantIds: ["player-1"] },
        { id: "team-b", name: "Team B", participantIds: ["player-2"] },
      ],
    },
  });
  const issues = validate(input, LUDO_CONFIGURATION);
  assert.ok(issues.some((issue) => issue.path === "configuration"));
  assert.ok(issues.some((issue) => issue.path === "teamPlan"));
});

test("rejects independent-solo sessions for a game configured only for shared matches", () => {
  const input = makeInput({ sessionModel: "independent_solo" });
  assert.ok(validate(input).some((issue) => issue.path === "sessionModel"));
});


test("an unbounded game uses room capacity as its only maximum", async () => {
  const unbounded = {
    ...WORD_CHAIN_CONFIGURATION,
    players: { ...WORD_CHAIN_CONFIGURATION.players, maxPlayers: null },
  };
  assert.deepEqual(getActivityParticipantLimits(unbounded, 12), {
    minPlayers: 2,
    maxPlayers: 12,
    gameMaxPlayers: null,
    roomCapacity: 12,
    canFitMinimum: true,
  });
});

test("finite game limits are clamped by operational room capacity", async () => {
  const { getActivityParticipantLimits } = await import("./activity-contract.ts");
  const fourPlayerGame = {
    ...WORD_CHAIN_CONFIGURATION,
    players: { ...WORD_CHAIN_CONFIGURATION.players, minPlayers: 2, maxPlayers: 4 },
  };
  assert.equal(getActivityParticipantLimits(fourPlayerGame, 12).maxPlayers, 4);
  assert.equal(getActivityParticipantLimits(fourPlayerGame, 3).maxPlayers, 3);
  assert.equal(getActivityParticipantLimits(fourPlayerGame, 3).canFitMinimum, true);
  assert.equal(getActivityParticipantLimits(fourPlayerGame, 1).canFitMinimum, false);
});

test("invalid operational capacity safely permits no additional players", async () => {
  const { getActivityParticipantLimits } = await import("./activity-contract.ts");
  for (const capacity of [0, -1, 1.5, Number.NaN]) {
    const limits = getActivityParticipantLimits(WORD_CHAIN_CONFIGURATION, capacity);
    assert.equal(limits.roomCapacity, 0);
    assert.equal(limits.maxPlayers, 0);
    assert.equal(limits.canFitMinimum, false);
  }
});


test("activity validation accepts more than four players when a game has no fixed maximum", () => {
  const unbounded = {
    ...WORD_CHAIN_CONFIGURATION,
    players: { ...WORD_CHAIN_CONFIGURATION.players, maxPlayers: null, supportedModes: ["multiplayer"] },
  };
  const participants = Array.from({ length: 8 }, (_, index) => ({
    userId: `player-${index + 1}`,
    representation: { scope: "none", entityId: null, confirmed: true },
  }));
  const issues = validate(
    makeInput({ playMode: "multiplayer", participants }),
    unbounded,
    participants.map((participant) => participant.userId),
    { maxActiveMembers: 12 },
  );
  assert.deepEqual(issues, []);
});


test("selects head-to-head mode for a two-player game when supported", () => {
  assert.equal(resolveSharedRoomPlayMode(["head_to_head", "multiplayer"], 2), "head_to_head");
});

test("selects multiplayer mode for three or more players", () => {
  assert.equal(resolveSharedRoomPlayMode(["head_to_head", "multiplayer"], 3), "multiplayer");
  assert.equal(resolveSharedRoomPlayMode(["multiplayer"], 8), "multiplayer");
});

test("uses multiplayer when it is the only supported two-player shared mode", () => {
  assert.equal(resolveSharedRoomPlayMode(["multiplayer"], 2), "multiplayer");
});

test("does not silently assign team play or unsupported player counts", () => {
  assert.equal(resolveSharedRoomPlayMode(["team_based"], 4), null);
  assert.equal(resolveSharedRoomPlayMode(["head_to_head"], 3), null);
  assert.equal(resolveSharedRoomPlayMode(["solo"], 0), null);
});
