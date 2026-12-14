import test from "node:test";
import assert from "node:assert/strict";

import {
  countActiveRoomPlayers,
  getEffectiveActivityPlayerLimits,
  validateRoomPlayerCapacity,
  validateRoomPlayerRoleChange,
} from "./room-capacity.ts";
import { WORD_CHAIN_CONFIGURATION } from "./game-config.ts";

test("accepts a room capacity above four when it is within the platform ceiling", () => {
  assert.deepEqual(validateRoomPlayerCapacity(64, 100), []);
});

test("rejects zero, fractional and over-ceiling room capacities", () => {
  assert.ok(validateRoomPlayerCapacity(0, 100).some(issue => issue.path === "playerCapacity"));
  assert.ok(validateRoomPlayerCapacity(8.5, 100).some(issue => issue.path === "playerCapacity"));
  assert.ok(validateRoomPlayerCapacity(101, 100).some(issue => issue.path === "playerCapacity"));
  assert.ok(validateRoomPlayerCapacity(8, 0).some(issue => issue.path === "platformMaxPlayerCapacity"));
});

test("counts active players but excludes watchers and non-active members", () => {
  const members = [
    { status: "active", memberRole: "player" },
    { status: "active", memberRole: "watcher" },
    { status: "invited", memberRole: "player" },
    { status: "left", memberRole: "player" },
    { status: "active", memberRole: "player" },
  ] as const;
  assert.equal(countActiveRoomPlayers(members), 2);
});

test("unbounded game maximum resolves to the room capacity", () => {
  const unbounded = {
    ...WORD_CHAIN_CONFIGURATION,
    players: { ...WORD_CHAIN_CONFIGURATION.players, maxPlayers: null },
  };
  assert.deepEqual(getEffectiveActivityPlayerLimits(unbounded, 64), {
    minPlayers: 2,
    maxPlayers: 64,
    gameMaxPlayers: null,
    roomPlayerCapacity: 64,
    gameOperationalMaxPlayers: null,
    canFitMinimum: true,
  });
});

test("finite game rules are not expanded by a larger room capacity", () => {
  const limits = getEffectiveActivityPlayerLimits(WORD_CHAIN_CONFIGURATION, 64);
  assert.equal(limits.maxPlayers, 2);
  assert.equal(limits.roomPlayerCapacity, 64);
});

test("a lower game operational ceiling further restricts the effective maximum", () => {
  const unbounded = {
    ...WORD_CHAIN_CONFIGURATION,
    players: { ...WORD_CHAIN_CONFIGURATION.players, maxPlayers: null },
  };
  const limits = getEffectiveActivityPlayerLimits(unbounded, 64, 18);
  assert.equal(limits.maxPlayers, 18);
  assert.equal(limits.gameOperationalMaxPlayers, 18);
});

test("invalid room capacity cannot fit any activity", () => {
  const limits = getEffectiveActivityPlayerLimits(WORD_CHAIN_CONFIGURATION, 0);
  assert.equal(limits.maxPlayers, 0);
  assert.equal(limits.canFitMinimum, false);
});

test("watcher promotion is allowed when a player slot is available", () => {
  assert.deepEqual(
    validateRoomPlayerRoleChange(
      { status: "active", memberRole: "watcher" },
      "player",
      7,
      8,
    ),
    [],
  );
});

test("watcher promotion is rejected when the room is at player capacity", () => {
  const issues = validateRoomPlayerRoleChange(
    { status: "active", memberRole: "watcher" },
    "player",
    8,
    8,
  );
  assert.ok(issues.some(issue => issue.path === "playerCapacity"));
});

test("demoting an active player does not require an available player slot", () => {
  assert.deepEqual(
    validateRoomPlayerRoleChange(
      { status: "active", memberRole: "player" },
      "watcher",
      8,
      8,
    ),
    [],
  );
});

test("non-active members cannot change roles", () => {
  const issues = validateRoomPlayerRoleChange(
    { status: "invited", memberRole: "watcher" },
    "player",
    2,
    8,
  );
  assert.ok(issues.some(issue => issue.path === "member.status"));
});
