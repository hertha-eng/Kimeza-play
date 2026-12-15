import test from "node:test";
import assert from "node:assert/strict";

import {
  validateRoomCapacity,
  getRoomCapacitySnapshot,
  validateRoomCapacityChange,
  canPromoteWatcherToPlayer,
} from "./room-capacity.ts";

const capacity = { maxMembers: 20, maxActivePlayers: 12 };

test("separates total room seats from active-player seats", () => {
  const snapshot = getRoomCapacitySnapshot(capacity, {
    activePlayers: 8,
    activeWatchers: 7,
  });
  assert.equal(snapshot.activeMembers, 15);
  assert.equal(snapshot.remainingMemberSeats, 5);
  assert.equal(snapshot.remainingPlayerSeats, 4);
  assert.equal(snapshot.canAdmitWatcher, true);
  assert.equal(snapshot.canAdmitPlayer, true);
});

test("watchers consume member seats but never player seats", () => {
  const snapshot = getRoomCapacitySnapshot(
    { maxMembers: 10, maxActivePlayers: 4 },
    { activePlayers: 4, activeWatchers: 3 },
  );
  assert.equal(snapshot.remainingMemberSeats, 3);
  assert.equal(snapshot.remainingPlayerSeats, 0);
  assert.equal(snapshot.canAdmitWatcher, true);
  assert.equal(snapshot.canAdmitPlayer, false);
});

test("a full room cannot admit either a player or a watcher", () => {
  const snapshot = getRoomCapacitySnapshot(
    { maxMembers: 5, maxActivePlayers: 4 },
    { activePlayers: 3, activeWatchers: 2 },
  );
  assert.equal(snapshot.canAdmitWatcher, false);
  assert.equal(snapshot.canAdmitPlayer, false);
});

test("rejects invalid capacities and player capacity above member capacity", () => {
  assert.ok(validateRoomCapacity({ maxMembers: 0, maxActivePlayers: 1 }).length > 0);
  assert.ok(validateRoomCapacity({ maxMembers: 5, maxActivePlayers: 6 }).some(
    (issue) => issue.includes("cannot exceed"),
  ));
});

test("rejects negative or fractional occupancy", () => {
  const negative = getRoomCapacitySnapshot(capacity, {
    activePlayers: -1,
    activeWatchers: 2,
  });
  const fractional = getRoomCapacitySnapshot(capacity, {
    activePlayers: 2.5,
    activeWatchers: 2,
  });
  assert.equal(negative.valid, false);
  assert.equal(fractional.valid, false);
});

test("watcher promotion requires an available player seat", () => {
  assert.equal(canPromoteWatcherToPlayer(capacity, {
    activePlayers: 11,
    activeWatchers: 2,
  }), true);
  assert.equal(canPromoteWatcherToPlayer(capacity, {
    activePlayers: 12,
    activeWatchers: 2,
  }), false);
});

test("capacity cannot be reduced below current member or player occupancy", () => {
  const memberOverflow = validateRoomCapacityChange(
    { activePlayers: 5, activeWatchers: 4 },
    { maxMembers: 8, maxActivePlayers: 6 },
  );
  const playerOverflow = validateRoomCapacityChange(
    { activePlayers: 5, activeWatchers: 1 },
    { maxMembers: 10, maxActivePlayers: 4 },
  );
  assert.ok(memberOverflow.some((issue) => issue.includes("current occupancy")));
  assert.ok(playerOverflow.some((issue) => issue.includes("player occupancy")));
});

test("allows safe capacity reductions when current occupancy still fits", () => {
  assert.deepEqual(
    validateRoomCapacityChange(
      { activePlayers: 4, activeWatchers: 3 },
      { maxMembers: 10, maxActivePlayers: 5 },
    ),
    [],
  );
});
