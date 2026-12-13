/**
 * Universal game-engine contract for Kimeza Play.
 * Platform services own rooms, participants, invitations, readiness,
 * representation, persistence, timers, scoring and history. A game engine
 * owns only its rules and state transitions.
 * Engine methods must be deterministic and side-effect free.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type GameEnginePlayer = {
  userId: string;
  displayName: string;
};

export type GameEngineContext<TSettings extends Record<string, unknown> = Record<string, unknown>> = {
  gameCode: string;
  rulesVersion: string;
  matchId: string;
  players: readonly GameEnginePlayer[];
  settings: Readonly<TSettings>;
  randomSeed?: string;
};

export type GameEngineStatus = "waiting" | "in_progress" | "completed";

export type GameEngineActionValidation =
  | { valid: true }
  | { valid: false; code: string; message: string };

export type GamePlacement = {
  userId: string;
  /** One-based finishing position. Equal values represent a shared placement. */
  place: number;
};

export type GameEngineResult = {
  outcome: "win" | "draw" | "completed";
  winnerUserIds: string[];
  placements?: GamePlacement[];
  /** Game result values, not organisational leaderboard points. */
  playerScores?: Record<string, number>;
  endReason: string;
  /** Game-specific result details retained for history and replay. */
  details: JsonValue;
};

export type GameEngineViewContext = {
  viewerUserId: string;
  viewerRole: "player" | "spectator";
};

/**
 * Every game connected to Kimeza Play implements this contract.
 * getLegalActions is optional because some games use simultaneous input,
 * free-form responses, or actions that cannot be enumerated in advance.
 * getViewForPlayer is optional for games without private information.
 */
export type GameEngineAdapter<
  TState = unknown,
  TAction = unknown,
  TResult extends GameEngineResult = GameEngineResult,
  TSettings extends Record<string, unknown> = Record<string, unknown>,
> = {
  gameCode: string;
  engineVersion: string;
  createInitialState(context: GameEngineContext<TSettings>): TState;
  validateAction(state: Readonly<TState>, action: TAction, actorUserId: string): GameEngineActionValidation;
  /** Called only after validateAction has accepted the action. */
  applyAction(state: Readonly<TState>, action: TAction, actorUserId: string): TState;
  getStatus(state: Readonly<TState>): GameEngineStatus;
  /** Returns null until the game has completed. */
  getResult(state: Readonly<TState>): TResult | null;
  /** Must return JSON-compatible data suitable for durable match persistence. */
  serialize(state: Readonly<TState>): JsonValue;
  /** Restores a state previously produced by this engine's serialize method. */
  restore(serializedState: JsonValue): TState;
  getLegalActions?(state: Readonly<TState>, actorUserId: string): readonly TAction[];
  /** Use this to hide private information from players or spectators. */
  getViewForPlayer?(state: Readonly<TState>, context: GameEngineViewContext): JsonValue;
};

export function validateGameEngineAdapter(adapter: GameEngineAdapter): string[] {
  const issues: string[] = [];
  if (!adapter.gameCode.trim()) issues.push("A stable gameCode is required.");
  if (!adapter.engineVersion.trim()) issues.push("An engineVersion is required.");
  const methods = [
    "createInitialState", "validateAction", "applyAction", "getStatus",
    "getResult", "serialize", "restore",
  ] as const;
  for (const method of methods) {
    if (typeof adapter[method] !== "function") {
      issues.push("The engine must implement " + method + "().");
    }
  }
  if (adapter.getLegalActions !== undefined && typeof adapter.getLegalActions !== "function") {
    issues.push("getLegalActions must be a function when supplied.");
  }
  if (adapter.getViewForPlayer !== undefined && typeof adapter.getViewForPlayer !== "function") {
    issues.push("getViewForPlayer must be a function when supplied.");
  }
  return issues;
}
