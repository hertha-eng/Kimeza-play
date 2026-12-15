/**
 * Trusted server-side game engine contract.
 *
 * This contract is intentionally separate from the client registry. Adapters
 * receive submitted intent, resolve any server-controlled outcomes, and return
 * a canonical action. State transitions are deterministic from that action.
 * Adapters never persist data or decide score destinations.
 */

export type ServerJsonPrimitive = string | number | boolean | null;
export type ServerJsonValue =
  | ServerJsonPrimitive
  | ServerJsonValue[]
  | { [key: string]: ServerJsonValue };

export type ServerEnginePlayer = {
  userId: string;
  displayName: string;
};

export type ServerEngineContext<TSettings extends Record<string, unknown> = Record<string, unknown>> = {
  gameCode: string;
  engineVersion: string;
  rulesVersion: string;
  matchId: string;
  players: readonly ServerEnginePlayer[];
  settings: Readonly<TSettings>;
  /** Created by the trusted runtime and persisted with the match. */
  randomSeed: string;
};

export type ServerRandomSource = {
  /** Returns an integer in [0, maxExclusive). */
  nextInt(maxExclusive: number): Promise<number>;
};

export type ServerActionResolution<TAction> =
  | { accepted: true; action: TAction }
  | { accepted: false; code: string; message: string };

export type ServerEngineStatus = "in_progress" | "completed";

export type ServerEngineResult = {
  outcome: "win" | "draw" | "completed";
  winnerUserIds: string[];
  placements?: Array<{ userId: string; place: number }>;
  /** Game result values only; platform points are calculated separately. */
  playerScores?: Record<string, number>;
  endReason: string;
  details: ServerJsonValue;
};

export type ServerEngineViewer = {
  viewerUserId: string;
  viewerRole: "player" | "spectator";
};

export type ServerGameEngineAdapter<
  TState = unknown,
  TIntent = unknown,
  TAction = unknown,
  TResult extends ServerEngineResult = ServerEngineResult,
  TSettings extends Record<string, unknown> = Record<string, unknown>,
> = {
  gameCode: string;
  engineVersion: string;
  rulesVersion: string;
  createInitialState(context: ServerEngineContext<TSettings>): TState;
  /**
   * Validates an untrusted intent and returns the canonical action.
   * Random outcomes must be drawn from the injected trusted random source;
   * clients must never submit dice values, shuffled orders, or secret roles.
   */
  resolveAction(
    state: Readonly<TState>,
    intent: TIntent,
    actorUserId: string,
    random: ServerRandomSource,
  ): Promise<ServerActionResolution<TAction>>;
  /** Must be deterministic and side-effect free for a canonical action. */
  applyAction(state: Readonly<TState>, action: TAction, actorUserId: string): TState;
  getStatus(state: Readonly<TState>): ServerEngineStatus;
  getResult(state: Readonly<TState>): TResult | null;
  serialize(state: Readonly<TState>): ServerJsonValue;
  restore(serializedState: ServerJsonValue): TState;
  /** Must remove secrets that the viewer is not permitted to see. */
  getViewForPlayer(state: Readonly<TState>, viewer: ServerEngineViewer): ServerJsonValue;
};

export function isServerJsonValue(value: unknown): value is ServerJsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isServerJsonValue);
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    return Object.values(value as Record<string, unknown>).every(isServerJsonValue);
  }
  return false;
}

export function validateServerGameEngineAdapter(adapter: ServerGameEngineAdapter): string[] {
  const issues: string[] = [];
  for (const [field, value] of [
    ["gameCode", adapter?.gameCode],
    ["engineVersion", adapter?.engineVersion],
    ["rulesVersion", adapter?.rulesVersion],
  ] as const) {
    if (typeof value !== "string" || !value.trim()) issues.push(field + " must be a non-empty string.");
  }
  const methods = [
    "createInitialState", "resolveAction", "applyAction", "getStatus",
    "getResult", "serialize", "restore", "getViewForPlayer",
  ] as const;
  for (const method of methods) {
    if (typeof adapter?.[method] !== "function") {
      issues.push("The server engine must implement " + method + "().");
    }
  }
  return issues;
}
