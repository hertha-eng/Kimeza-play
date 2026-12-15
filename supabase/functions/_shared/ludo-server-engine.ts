import {
  LUDO_RULE_VERSION,
  applyLudoMove,
  createLudoState,
  getLudoPlacementPoints,
  legalLudoMoves,
  passLudoTurn,
  rollLudoDice,
  type LudoFinishMode,
  type LudoState,
} from "../../../src/games/ludo-engine.ts";
import type {
  ServerEngineContext,
  ServerEngineResult,
  ServerGameEngineAdapter,
  ServerJsonValue,
  ServerRandomSource,
} from "./server-engine-contract.ts";

export const LUDO_SERVER_ENGINE_VERSION = "1.0.0";

type LudoIntent =
  | { type: "roll" }
  | { type: "move"; tokenIndex: number }
  | { type: "pass" };

type LudoAction =
  | { type: "roll"; value: number }
  | { type: "move"; tokenIndex: number }
  | { type: "pass" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isLudoState(value: unknown): value is LudoState {
  if (!isRecord(value) || value.version !== LUDO_RULE_VERSION || !Array.isArray(value.players)) return false;
  if (value.players.length < 2 || value.players.length > 4) return false;
  const playerIds = value.players.map((player) =>
    isRecord(player) && typeof player.user_id === "string" ? player.user_id : null
  );
  if (playerIds.some((id) => id === null) || new Set(playerIds).size !== value.players.length) return false;
  const playerIdSet = new Set(playerIds);
  if (typeof value.current_player_index !== "number"
    || !Number.isInteger(value.current_player_index)
    || value.current_player_index < 0
    || value.current_player_index >= value.players.length
    || !Array.isArray(value.placements)
    || !value.placements.every((id) => typeof id === "string" && playerIdSet.has(id))
    || new Set(value.placements).size !== value.placements.length) return false;
  if (typeof value.dice_rolled !== "boolean"
    || typeof value.consecutive_sixes !== "number"
    || !Number.isInteger(value.consecutive_sixes)
    || value.consecutive_sixes < 0
    || value.consecutive_sixes > 2
    || (value.dice_rolled ? value.dice_value === null : value.dice_value !== null)) return false;
  if (value.dice_value !== null && (
    typeof value.dice_value !== "number"
    || !Number.isInteger(value.dice_value)
    || value.dice_value < 1
    || value.dice_value > 6
  )) return false;
  if (value.finish_mode !== "winner_ends" && value.finish_mode !== "continue_for_placements") return false;
  if (typeof value.game_over !== "boolean"
    || (value.winner_user_id !== null && typeof value.winner_user_id !== "string")
    || (value.last_action !== null && typeof value.last_action !== "string")) return false;
  if (value.players.some((player) => !isRecord(player)
    || typeof player.user_id !== "string"
    || typeof player.display_name !== "string"
    || !["red", "green", "yellow", "blue"].includes(String(player.color))
    || !Array.isArray(player.tokens)
    || player.tokens.length !== 4
    || !player.tokens.every((token) =>
      typeof token === "number"
      && Number.isInteger(token)
      && token >= -1
      && token <= 57
    ))) return false;
  const colors = value.players.map((player) => (player as Record<string, unknown>).color);
  if (new Set(colors).size !== value.players.length) return false;
  // A terminal match intentionally retains the last actor as current_player_index.
  // Only an active match must point at a player who has not already finished.
  if (!value.game_over && value.placements.includes(value.players[value.current_player_index].user_id)) return false;
  if (value.game_over) {
    if (typeof value.winner_user_id !== "string" || value.placements[0] !== value.winner_user_id) return false;
    if (value.finish_mode === "winner_ends" && value.placements.length !== 1) return false;
    if (value.finish_mode === "continue_for_placements" && value.placements.length !== value.players.length) return false;
  } else if (value.winner_user_id !== null || value.placements.length >= value.players.length) {
    return false;
  }
  return true;
}

function currentPlayer(state: LudoState): string | null {
  return state.players[state.current_player_index]?.user_id ?? null;
}

function finishMode(settings: Readonly<Record<string, unknown>>): LudoFinishMode {
  const value = settings.finish_mode ?? "winner_ends";
  if (value !== "winner_ends" && value !== "continue_for_placements") {
    throw new Error("The Ludo finish mode is invalid.");
  }
  return value;
}

function resultFor(state: LudoState): ServerEngineResult | null {
  if (!state.game_over) return null;
  const winner = state.winner_user_id;
  if (!winner) throw new Error("A completed Ludo match must have a winner.");
  const placements = state.placements.map((userId, index) => ({ userId, place: index + 1 }));
  const placeByUser = new Map(placements.map((item) => [item.userId, item.place]));
  const playerScores = Object.fromEntries(state.players.map((player) => [
    player.user_id,
    getLudoPlacementPoints(state.players.length, placeByUser.get(player.user_id) ?? null),
  ]));
  return {
    outcome: "win",
    winnerUserIds: [winner],
    placements,
    playerScores,
    endReason: state.finish_mode,
    details: {
      finishMode: state.finish_mode,
      placements,
      playerCount: state.players.length,
    },
  };
}

export const ludoServerEngine: ServerGameEngineAdapter<
  LudoState,
  LudoIntent,
  LudoAction
> = {
  gameCode: "ludo",
  engineVersion: LUDO_SERVER_ENGINE_VERSION,
  rulesVersion: LUDO_RULE_VERSION,

  createInitialState(context: ServerEngineContext): LudoState {
    if (context.players.length < 2 || context.players.length > 4) {
      throw new Error("Ludo requires 2, 3 or 4 participants.");
    }
    return createLudoState(
      context.players.map((player) => ({
        user_id: player.userId,
        display_name: player.displayName,
      })),
      0,
      finishMode(context.settings),
    );
  },

  async resolveAction(
    state: Readonly<LudoState>,
    intent: LudoIntent,
    actorUserId: string,
    random: ServerRandomSource,
  ) {
    if (!isLudoState(state)) return { accepted: false, code: "INVALID_STATE", message: "The stored Ludo state is invalid." };
    if (state.game_over) return { accepted: false, code: "MATCH_FINISHED", message: "This Ludo match has finished." };
    if (currentPlayer(state) !== actorUserId) {
      return { accepted: false, code: "NOT_YOUR_TURN", message: "It is not your turn." };
    }
    if (!isRecord(intent) || typeof intent.type !== "string") {
      return { accepted: false, code: "INVALID_INTENT", message: "Choose a valid Ludo action." };
    }

    if (intent.type === "roll" && Object.keys(intent).length === 1) {
      if (state.dice_rolled) return { accepted: false, code: "DICE_ALREADY_ROLLED", message: "Move or pass before rolling again." };
      const value = await random.nextInt(6) + 1;
      return { accepted: true, action: { type: "roll", value } };
    }
    if (intent.type === "move" && Object.keys(intent).length === 2
      && Number.isInteger(intent.tokenIndex) && intent.tokenIndex >= 0 && intent.tokenIndex <= 3) {
      if (!state.dice_rolled || state.dice_value === null || !legalLudoMoves(state as LudoState, state.dice_value).includes(intent.tokenIndex)) {
        return { accepted: false, code: "ILLEGAL_MOVE", message: "That token cannot make this move." };
      }
      return { accepted: true, action: { type: "move", tokenIndex: intent.tokenIndex } };
    }
    if (intent.type === "pass" && Object.keys(intent).length === 1) {
      if (!state.dice_rolled || state.dice_value === null || legalLudoMoves(state as LudoState, state.dice_value).length > 0) {
        return { accepted: false, code: "CANNOT_PASS", message: "You must make a legal move when one is available." };
      }
      return { accepted: true, action: { type: "pass" } };
    }
    return { accepted: false, code: "INVALID_INTENT", message: "That Ludo action is not supported." };
  },

  applyAction(state: Readonly<LudoState>, action: LudoAction, actorUserId: string): LudoState {
    if (!isLudoState(state) || currentPlayer(state) !== actorUserId) throw new Error("The Ludo action actor is not the current player.");
    if (action.type === "roll") {
      if (!Number.isInteger(action.value) || action.value < 1 || action.value > 6) throw new Error("The canonical dice result is invalid.");
      return rollLudoDice(state as LudoState, () => (action.value - 1) / 6);
    }
    if (action.type === "move") return applyLudoMove(state as LudoState, action.tokenIndex);
    if (action.type === "pass") return passLudoTurn(state as LudoState);
    throw new Error("The canonical Ludo action is unsupported.");
  },

  getStatus(state) {
    return state.game_over ? "completed" : "in_progress";
  },

  getResult: resultFor,

  serialize(state): ServerJsonValue {
    return JSON.parse(JSON.stringify(state)) as ServerJsonValue;
  },

  restore(serializedState): LudoState {
    if (!isLudoState(serializedState)) throw new Error("The stored Ludo state is invalid.");
    return JSON.parse(JSON.stringify(serializedState)) as LudoState;
  },

  getViewForPlayer(state, viewer): ServerJsonValue {
    if (!state.players.some((player) => player.user_id === viewer.viewerUserId)) {
      throw new Error("Only a Ludo participant can view this match.");
    }
    return this.serialize(state);
  },
};
