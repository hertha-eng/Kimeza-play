/**
 * Game-neutral room capacity contracts.
 *
 * Total room occupancy, player seats, game rules and a match's locked roster
 * are separate limits. This module is deterministic client-side preflight;
 * the database must enforce the same rules transactionally.
 */

export type RoomCapacity = {
  /** Active members plus watchers; invited members do not occupy a seat yet. */
  maxMembers: number;
  /** Active members whose room role is player. Must not exceed maxMembers. */
  maxActivePlayers: number;
};

export type RoomOccupancy = {
  activePlayers: number;
  activeWatchers: number;
};

export type RoomCapacitySnapshot = {
  valid: boolean;
  activeMembers: number;
  remainingMemberSeats: number;
  remainingPlayerSeats: number;
  canAdmitWatcher: boolean;
  canAdmitPlayer: boolean;
  issues: string[];
};

const isPositiveInteger = (value: number): boolean =>
  Number.isInteger(value) && value > 0;

export function validateRoomCapacity(capacity: RoomCapacity): string[] {
  const issues: string[] = [];
  if (!isPositiveInteger(capacity.maxMembers)) {
    issues.push("Room member capacity must be a positive integer.");
  }
  if (!isPositiveInteger(capacity.maxActivePlayers)) {
    issues.push("Active-player capacity must be a positive integer.");
  }
  if (
    isPositiveInteger(capacity.maxMembers) &&
    isPositiveInteger(capacity.maxActivePlayers) &&
    capacity.maxActivePlayers > capacity.maxMembers
  ) {
    issues.push("Active-player capacity cannot exceed total room-member capacity.");
  }
  return issues;
}

export function getRoomCapacitySnapshot(
  capacity: RoomCapacity,
  occupancy: RoomOccupancy,
): RoomCapacitySnapshot {
  const issues = validateRoomCapacity(capacity);
  if (!Number.isInteger(occupancy.activePlayers) || occupancy.activePlayers < 0) {
    issues.push("Active player count must be a non-negative integer.");
  }
  if (!Number.isInteger(occupancy.activeWatchers) || occupancy.activeWatchers < 0) {
    issues.push("Active watcher count must be a non-negative integer.");
  }

  const safePlayers =
    Number.isInteger(occupancy.activePlayers) && occupancy.activePlayers >= 0
      ? occupancy.activePlayers
      : 0;
  const safeWatchers =
    Number.isInteger(occupancy.activeWatchers) && occupancy.activeWatchers >= 0
      ? occupancy.activeWatchers
      : 0;
  const activeMembers = safePlayers + safeWatchers;
  const valid = issues.length === 0;
  const remainingMemberSeats = valid
    ? Math.max(0, capacity.maxMembers - activeMembers)
    : 0;
  const remainingPlayerSeats = valid
    ? Math.max(0, Math.min(
        capacity.maxActivePlayers - safePlayers,
        capacity.maxMembers - activeMembers,
      ))
    : 0;

  return {
    valid,
    activeMembers,
    remainingMemberSeats,
    remainingPlayerSeats,
    canAdmitWatcher: valid && remainingMemberSeats > 0,
    canAdmitPlayer: valid && remainingMemberSeats > 0 && remainingPlayerSeats > 0,
    issues,
  };
}

/** Validate a proposed capacity change without evicting existing members. */
export function validateRoomCapacityChange(
  currentOccupancy: RoomOccupancy,
  proposedCapacity: RoomCapacity,
): string[] {
  const issues = validateRoomCapacity(proposedCapacity);
  if (!Number.isInteger(currentOccupancy.activePlayers) || currentOccupancy.activePlayers < 0) {
    issues.push("Active player count must be a non-negative integer.");
  }
  if (!Number.isInteger(currentOccupancy.activeWatchers) || currentOccupancy.activeWatchers < 0) {
    issues.push("Active watcher count must be a non-negative integer.");
  }
  const activePlayers =
    Number.isInteger(currentOccupancy.activePlayers) && currentOccupancy.activePlayers >= 0
      ? currentOccupancy.activePlayers
      : 0;
  const activeWatchers =
    Number.isInteger(currentOccupancy.activeWatchers) && currentOccupancy.activeWatchers >= 0
      ? currentOccupancy.activeWatchers
      : 0;

  if (issues.length === 0 && activePlayers + activeWatchers > proposedCapacity.maxMembers) {
    issues.push("Room member capacity cannot be reduced below current occupancy.");
  }
  if (issues.length === 0 && activePlayers > proposedCapacity.maxActivePlayers) {
    issues.push("Active-player capacity cannot be reduced below current player occupancy.");
  }
  return issues;
}

/** Watchers never consume player seats; promotion requires both kinds of seat. */
export function canPromoteWatcherToPlayer(
  capacity: RoomCapacity,
  occupancy: RoomOccupancy,
): boolean {
  const snapshot = getRoomCapacitySnapshot(capacity, occupancy);
  return snapshot.valid && snapshot.remainingPlayerSeats > 0;
}
