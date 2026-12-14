/**
 * Universal room/player capacity policy helpers.
 *
 * These functions provide deterministic client-side preflight and testable
 * policy calculations. They are not an authorization boundary: Supabase must
 * repeat all capacity checks transactionally in the room RPCs.
 */
import type { GameConfiguration } from "./game-config.ts";

export type RoomMemberCapacityState = {
  status: "invited" | "active" | "left" | "revoked";
  memberRole: "player" | "watcher";
};

export type RoomCapacityIssue = {
  path: string;
  message: string;
};

export type EffectiveActivityPlayerLimits = {
  minPlayers: number;
  maxPlayers: number;
  gameMaxPlayers: number | null;
  roomPlayerCapacity: number;
  gameOperationalMaxPlayers: number | null;
  canFitMinimum: boolean;
};

const isPositiveInteger = (value: number) =>
  Number.isSafeInteger(value) && value > 0;

/**
 * Validate a room's requested player capacity against the deployment policy.
 * The platform ceiling is deliberately supplied by policy; no universal
 * numeric ceiling is embedded in the application.
 */
export function validateRoomPlayerCapacity(
  requestedCapacity: number,
  platformMaxPlayerCapacity: number,
): RoomCapacityIssue[] {
  const issues: RoomCapacityIssue[] = [];

  if (!isPositiveInteger(requestedCapacity)) {
    issues.push({
      path: "playerCapacity",
      message: "Room player capacity must be a positive whole number.",
    });
  }
  if (!isPositiveInteger(platformMaxPlayerCapacity)) {
    issues.push({
      path: "platformMaxPlayerCapacity",
      message: "The platform player-capacity ceiling must be a positive whole number.",
    });
  } else if (
    isPositiveInteger(requestedCapacity) &&
    requestedCapacity > platformMaxPlayerCapacity
  ) {
    issues.push({
      path: "playerCapacity",
      message: `Room player capacity cannot exceed the platform limit of ${platformMaxPlayerCapacity}.`,
    });
  }

  return issues;
}

/** Count active players only; invited members, watchers and departed members do not consume player slots. */
export function countActiveRoomPlayers(
  members: readonly RoomMemberCapacityState[],
): number {
  return members.filter(
    (member) => member.status === "active" && member.memberRole === "player",
  ).length;
}

/**
 * Resolve the effective maximum for one activity. Game rules, room capacity
 * and a lower game-specific operational ceiling remain independent inputs.
 */
export function getEffectiveActivityPlayerLimits(
  config: GameConfiguration,
  roomPlayerCapacity: number,
  gameOperationalMaxPlayers: number | null = null,
): EffectiveActivityPlayerLimits {
  const safeRoomCapacity = isPositiveInteger(roomPlayerCapacity)
    ? roomPlayerCapacity
    : 0;
  const safeGameOperationalMax = gameOperationalMaxPlayers === null
    ? null
    : isPositiveInteger(gameOperationalMaxPlayers)
      ? gameOperationalMaxPlayers
      : 0;

  const upperBounds = [
    safeRoomCapacity,
    config.players.maxPlayers,
    safeGameOperationalMax,
  ].filter((value): value is number => value !== null);

  return {
    minPlayers: config.players.minPlayers,
    maxPlayers: upperBounds.length ? Math.min(...upperBounds) : 0,
    gameMaxPlayers: config.players.maxPlayers,
    roomPlayerCapacity: safeRoomCapacity,
    gameOperationalMaxPlayers: safeGameOperationalMax,
    canFitMinimum: safeRoomCapacity >= config.players.minPlayers &&
      (safeGameOperationalMax === null || safeGameOperationalMax >= config.players.minPlayers),
  };
}

/**
 * Preflight for promoting an active watcher to player. A player already
 * occupying a slot can retain that slot; a new player cannot exceed capacity.
 */
export function validateRoomPlayerRoleChange(
  member: RoomMemberCapacityState,
  nextRole: "player" | "watcher",
  activePlayerCount: number,
  roomPlayerCapacity: number,
): RoomCapacityIssue[] {
  if (member.status !== "active") {
    return [{
      path: "member.status",
      message: "Only an active room member can change between player and watcher.",
    }];
  }

  if (nextRole === "player" && member.memberRole !== "player") {
    if (!isPositiveInteger(roomPlayerCapacity)) {
      return [{
        path: "playerCapacity",
        message: "The room has no valid player capacity.",
      }];
    }
    if (!Number.isSafeInteger(activePlayerCount) || activePlayerCount < 0) {
      return [{
        path: "activePlayerCount",
        message: "The active player count is invalid.",
      }];
    }
    if (activePlayerCount >= roomPlayerCapacity) {
      return [{
        path: "playerCapacity",
        message: "The room is full of players. A player must leave or become a watcher before another member can join as a player.",
      }];
    }
  }

  return [];
}
