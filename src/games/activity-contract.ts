/**
 * Game-neutral activity contracts for Kimeza Play.
 *
 * A room is a gathering space. An activity is one challenge or play session
 * created inside that room. These are deliberately separate concepts:
 * - shared_match: selected participants play in one shared game state.
 * - independent_solo: each selected participant receives a private child
 *   session; the parent activity collects and compares their results.
 *
 * These contracts are the application-side target for the additive backend
 * model. They do not replace or silently reinterpret the legacy Word Chain
 * RPCs. Server-side RPCs must independently validate every field here.
 */

import {
  validateGameConfiguration,
  type GameConfiguration,
  type GamePlayMode,
  type GameSessionModel,
} from "./game-config.ts";

export type ActivityStatus =
  | "pending" | "accepted" | "queued" | "launching" | "in_progress"
  | "awaiting_results" | "completed" | "declined" | "cancelled" | "expired" | "failed";
export type ActivityParticipantStatus =
  | "invited" | "accepted" | "declined" | "withdrawn" | "ready" | "playing" | "completed" | "disqualified";
export type ActivityParticipantRole = "player" | "captain";
export type ActivityTeam = { id: string; name: string; participantIds: string[] };
export type ActivityTeamPlan = { teams: ActivityTeam[]; assignment: "automatic" | "captain" | "host" | "player_choice" };
export type ActivityRepresentationScope = "none" | "buddy_group" | "club" | "zone" | "district";
export type ActivityRepresentationChoice = {
  scope: ActivityRepresentationScope;
  /** Resolved and verified by the server; never trusted from the client. */
  entityId: string | null;
  confirmed: boolean;
};
export type ActivityParticipantInput = { userId: string; representation: ActivityRepresentationChoice };
export type CreateGameActivityInput<TSettings extends Record<string, unknown> = Record<string, unknown>> = {
  roomSessionId: string; gameCode: string; sessionModel: GameSessionModel; playMode: GamePlayMode;
  participants: ActivityParticipantInput[]; settings: TSettings; teamPlan?: ActivityTeamPlan;
};
export type GameActivityParticipant = {
  id: string; activityId: string; userId: string; status: ActivityParticipantStatus;
  role: ActivityParticipantRole; teamId: string | null; representation: ActivityRepresentationChoice;
  invitedAt: string; respondedAt: string | null; readyAt: string | null; completedAt: string | null;
};
export type GameActivity<TSettings extends Record<string, unknown> = Record<string, unknown>> = {
  id: string; roomSessionId: string; gameCode: string; sessionModel: GameSessionModel; playMode: GamePlayMode;
  status: ActivityStatus; configurationVersion: string; rulesVersion: string; settings: TSettings;
  createdBy: string; queuePosition: number | null; createdAt: string; acceptedAt: string | null;
  launchedAt: string | null; completedAt: string | null; participants: GameActivityParticipant[]; teams: ActivityTeam[];
};
export type IndependentSoloSession<TGameState = Record<string, unknown>, TResult = Record<string, unknown>> = {
  id: string; parentActivityId: string; userId: string;
  status: "not_started" | "in_progress" | "completed" | "expired" | "disqualified";
  gameState: TGameState; result: TResult | null; startedAt: string | null; completedAt: string | null;
};
export type ActivityRoomLimits = { /** Operational room limit; not a game rule or player-count maximum. */ maxActiveMembers: number };
export type ActivityValidationIssue = { path: string; message: string };


/**
 * Effective participant limits for one activity.
 *
 * A game's maximum is a rules constraint; room capacity is an independent
 * operational constraint. A null game maximum means the room capacity is the
 * only upper bound. This helper is shared by UI preflight and tests; the
 * server must continue enforcing the same limits transactionally.
 */
export type ActivityParticipantLimits = {
  minPlayers: number;
  maxPlayers: number;
  gameMaxPlayers: number | null;
  roomCapacity: number;
  canFitMinimum: boolean;
};

/**
 * Selects a shared-room play mode from the game's declared capabilities and
 * actual roster size. Team play is intentionally excluded until the room UI
 * can collect and validate an explicit team plan.
 */
export function resolveSharedRoomPlayMode(
  supportedModes: GamePlayMode[],
  playerCount: number,
): GamePlayMode | null {
  if (!Number.isInteger(playerCount) || playerCount < 1) return null;
  if (playerCount === 1 && supportedModes.includes("solo")) return "solo";
  if (playerCount === 2 && supportedModes.includes("head_to_head")) return "head_to_head";
  if (playerCount >= 2 && supportedModes.includes("multiplayer")) return "multiplayer";
  if (playerCount === 2 && supportedModes.includes("multiplayer")) return "multiplayer";
  return null;
}


export function getActivityParticipantLimits(
  config: GameConfiguration,
  roomCapacity: number,
): ActivityParticipantLimits {
  const safeCapacity = Number.isInteger(roomCapacity) && roomCapacity > 0 ? roomCapacity : 0;
  const gameMaxPlayers = config.players.maxPlayers;
  const maxPlayers = gameMaxPlayers === null
    ? safeCapacity
    : Math.min(gameMaxPlayers, safeCapacity);

  return {
    minPlayers: config.players.minPlayers,
    maxPlayers,
    gameMaxPlayers,
    roomCapacity: safeCapacity,
    canFitMinimum: safeCapacity >= config.players.minPlayers,
  };
}

const uniqueNonEmpty = (values: string[]) =>
  values.every((value) => typeof value === "string" && value.trim().length > 0) && new Set(values).size === values.length;

/** Client-side preflight only; the backend must repeat every check transactionally. */
export function validateCreateGameActivity(
  input: CreateGameActivityInput, config: GameConfiguration, limits: ActivityRoomLimits, activeRoomMemberIds: string[],
): ActivityValidationIssue[] {
  const issues: ActivityValidationIssue[] = [];
  if (input.gameCode !== config.gameCode) issues.push({ path: "gameCode", message: "The selected game does not match its configuration." });
  const configurationIssues = validateGameConfiguration(config);
  if (configurationIssues.length) issues.push({ path: "configuration", message: "The selected game's configuration is invalid: " + configurationIssues.map((issue) => issue.message).join(" ") });
  if (config.implementationStatus !== "ready") issues.push({ path: "gameCode", message: "This game is not ready to launch." });
  if (!config.challenges.supported) issues.push({ path: "gameCode", message: "This game does not support room challenges." });
  if (!config.challenges.formats.includes(input.sessionModel)) issues.push({ path: "sessionModel", message: "This activity format is not supported by the selected game." });
  if (!config.players.supportedModes.includes(input.playMode)) issues.push({ path: "playMode", message: "This play mode is not supported by the selected game." });
  const participantIds = input.participants.map((participant) => participant.userId);
  if (!uniqueNonEmpty(participantIds)) {
    issues.push({ path: "participants", message: "Participants must have non-empty unique user IDs." });
  } else {
    const count = participantIds.length;
    if (count < config.players.minPlayers) issues.push({ path: "participants", message: `This game requires at least ${config.players.minPlayers} players.` });
    if (config.players.maxPlayers !== null && count > config.players.maxPlayers) issues.push({ path: "participants", message: `This game supports at most ${config.players.maxPlayers} players.` });
    if (participantIds.some((id) => !activeRoomMemberIds.includes(id))) issues.push({ path: "participants", message: "Every selected participant must already be an active room member." });
  }
  if (!Number.isInteger(limits.maxActiveMembers) || limits.maxActiveMembers < 1 || activeRoomMemberIds.length > limits.maxActiveMembers) {
    issues.push({ path: "roomCapacity", message: "The room's active membership exceeds its operational capacity." });
  }
  input.participants.forEach((participant, index) => {
    const choice = participant.representation;
    if (!choice.confirmed) issues.push({ path: `participants[${index}].representation`, message: "Each participant must confirm their representation choice before launch." });
    if (choice.scope === "none" ? choice.entityId !== null : !choice.entityId) issues.push({ path: `participants[${index}].representation.entityId`, message: "Representation entity selection is inconsistent with its scope." });
  });
  if (input.playMode === "team_based") {
    const teamConfig = config.teams, plan = input.teamPlan;
    if (!teamConfig.supported || !teamConfig.configured || !plan) {
      issues.push({ path: "teamPlan", message: "Complete team rules and a team plan are required for team play." });
    } else {
      const teamCount = plan.teams.length;
      if (teamConfig.minTeams !== null && teamCount < teamConfig.minTeams) issues.push({ path: "teamPlan.teams", message: `At least ${teamConfig.minTeams} teams are required.` });
      if (teamConfig.maxTeams !== null && teamCount > teamConfig.maxTeams) issues.push({ path: "teamPlan.teams", message: `At most ${teamConfig.maxTeams} teams are allowed.` });
      const assignedIds = plan.teams.flatMap((team) => team.participantIds);
      if (!uniqueNonEmpty(plan.teams.map((team) => team.id)) || !uniqueNonEmpty(assignedIds) || assignedIds.length !== participantIds.length || participantIds.some((id) => !assignedIds.includes(id))) {
        issues.push({ path: "teamPlan.teams", message: "Every participant must belong to exactly one team." });
      }
      for (const [index, team] of plan.teams.entries()) {
        const size = team.participantIds.length;
        if (teamConfig.minPlayersPerTeam !== null && size < teamConfig.minPlayersPerTeam) issues.push({ path: `teamPlan.teams[${index}]`, message: "A team has fewer players than the configured minimum." });
        if (teamConfig.maxPlayersPerTeam !== null && size > teamConfig.maxPlayersPerTeam) issues.push({ path: `teamPlan.teams[${index}]`, message: "A team exceeds the configured maximum size." });
      }
      if (!teamConfig.allowUnevenTeams && plan.teams.length > 1) {
        const sizes = plan.teams.map((team) => team.participantIds.length);
        if (Math.max(...sizes) - Math.min(...sizes) > 0) issues.push({ path: "teamPlan.teams", message: "Teams must be equal in size for this game." });
      }
      if (plan.assignment !== teamConfig.assignment) issues.push({ path: "teamPlan.assignment", message: "The team assignment method does not match the game configuration." });
    }
  } else if (input.teamPlan) issues.push({ path: "teamPlan", message: "A team plan can only be supplied for team-based play." });
  return issues;
}

/** True only when an activity owns separate private child sessions. */
export function usesIndependentParticipantSessions(activity: Pick<GameActivity, "sessionModel">): boolean {
  return activity.sessionModel === "independent_solo";
}
