/**
 * Game configuration contracts for Kimeza Play.
 *
 * The catalogue identifies games. This module defines what each game supports.
 * Room services must consume validated configurations rather than infer rules
 * from engine IDs or hard-code a universal player/timer limit.
 */

export type GameSessionModel = "shared_match" | "independent_solo";

export type GamePlayMode =
  | "solo"
  | "head_to_head"
  | "multiplayer"
  | "team_based";

export type GameTimerMode =
  | "none"
  | "turn"
  | "match"
  | "turn_and_match"
  | "stage";

export type TimerStartTrigger =
  | "session_start"
  | "first_player_action"
  | "first_input"
  | "stage_start";

export type GameTimerConfiguration = {
  mode: GameTimerMode;
  required: boolean;
  startTrigger: TimerStartTrigger;
  turnDurationSeconds?: number;
  turnDurationOptionsSeconds?: number[];
  matchDurationSeconds?: number;
  matchDurationOptionsSeconds?: number[];
  stageDurationSeconds?: number;
  allowUntimedPractice?: boolean;
};

export type GamePlayerConfiguration = {
  minPlayers: number;
  /**
   * null means there is no fixed game-level maximum. Room capacity remains a
   * separate operational limit and must still be checked by room services.
   */
  maxPlayers: number | null;
  supportedModes: GamePlayMode[];
};

export type GameTeamConfiguration = {
  supported: boolean;
  minTeams: number | null;
  maxTeams: number | null;
  minPlayersPerTeam: number | null;
  maxPlayersPerTeam: number | null;
  assignment: "automatic" | "captain" | "host" | "player_choice" | "unconfigured";
  allowUnevenTeams: boolean;
  /** False until every team rule needed to start a match has been specified. */
  configured: boolean;
};

export type GameReadinessConfiguration = {
  allPlayersMustBeReady: boolean;
  startAuthority: "host" | "any_player" | "automatic";
  minimumReadyPlayers: number | null;
};

export type GameSpectatorConfiguration = {
  allowed: boolean;
  canReact: boolean;
  canChat: boolean;
  canSeePrivateGameInformation: boolean;
};

export type GameScoringConfiguration = {
  model:
    | "win_loss_draw"
    | "placement"
    | "points"
    | "completion"
    | "time"
    | "game_defined";
  personalHistory: boolean;
  organisationalScoring: boolean;
  tieHandling: "draw" | "shared_placement" | "game_defined";
  placementPoints?: number[];
};

export type GameCompletionConfiguration = {
  completion: "all_players_finish" | "winner_declared" | "host_ends" | "game_defined";
  returnPlayersToWatchers: boolean;
  retainResultDetails: boolean;
};

export type GameChallengeConfiguration = {
  supported: boolean;
  formats: Array<"shared_match" | "independent_solo">;
  compareAfterAllComplete: boolean;
  deadlineRequired: boolean;
};

export type GameConfiguration<TSettings extends Record<string, unknown> = Record<string, unknown>> = {
  gameCode: string;
  configurationVersion: string;
  rulesVersion: string;
  implementationStatus: "ready" | "incomplete";
  sessionModel: GameSessionModel;
  players: GamePlayerConfiguration;
  teams: GameTeamConfiguration;
  timers: GameTimerConfiguration;
  readiness: GameReadinessConfiguration;
  settings: TSettings;
  spectators: GameSpectatorConfiguration;
  scoring: GameScoringConfiguration;
  completion: GameCompletionConfiguration;
  challenges: GameChallengeConfiguration;
};

export type GameConfigurationIssue = {
  path: string;
  message: string;
};

const isPositiveInteger = (value: number) =>
  Number.isInteger(value) && value > 0;

/**
 * Runtime validation is deliberately strict: missing or contradictory
 * configuration must prevent a game from being launched through a room.
 */
export function validateGameConfiguration(
  config: GameConfiguration,
): GameConfigurationIssue[] {
  const issues: GameConfigurationIssue[] = [];

  if (!config.gameCode.trim()) {
    issues.push({ path: "gameCode", message: "A stable game code is required." });
  }
  if (!config.configurationVersion.trim() || !config.rulesVersion.trim()) {
    issues.push({ path: "version", message: "Configuration and rules versions are required." });
  }
  if (!isPositiveInteger(config.players.minPlayers)) {
    issues.push({ path: "players.minPlayers", message: "Minimum players must be a positive integer." });
  }
  if (
    config.players.maxPlayers !== null &&
    (!isPositiveInteger(config.players.maxPlayers) ||
      config.players.maxPlayers < config.players.minPlayers)
  ) {
    issues.push({ path: "players.maxPlayers", message: "Maximum players must be null or at least the minimum." });
  }
  if (!config.players.supportedModes.length) {
    issues.push({ path: "players.supportedModes", message: "At least one play mode is required." });
  }
  if (config.players.supportedModes.includes("team_based") && !config.teams.configured) {
    issues.push({ path: "teams", message: "Team rules must be fully configured before team play can launch." });
  }
  if (config.teams.supported && config.teams.configured) {
    if (!config.teams.minTeams || !config.teams.maxTeams ||
        config.teams.minTeams < 2 || config.teams.maxTeams < config.teams.minTeams) {
      issues.push({ path: "teams", message: "Configured team counts must define a valid range." });
    }
    if (!config.teams.minPlayersPerTeam ||
        (config.teams.maxPlayersPerTeam !== null &&
          config.teams.maxPlayersPerTeam < config.teams.minPlayersPerTeam)) {
      issues.push({ path: "teams", message: "Configured team sizes must define a valid range." });
    }
    if (config.teams.assignment === "unconfigured") {
      issues.push({ path: "teams.assignment", message: "A team assignment method is required." });
    }
  }
  if (config.timers.mode === "none") {
    if (config.timers.required || config.timers.turnDurationSeconds ||
        config.timers.turnDurationOptionsSeconds?.length ||
        config.timers.matchDurationSeconds || config.timers.matchDurationOptionsSeconds?.length ||
        config.timers.stageDurationSeconds) {
      issues.push({ path: "timers", message: "An untimed game cannot require or define an active countdown." });
    }
  } else if (config.timers.required) {
    const hasTurnDuration =
      !!(config.timers.turnDurationSeconds || config.timers.turnDurationOptionsSeconds?.length);
    const hasMatchDuration =
      !!(config.timers.matchDurationSeconds || config.timers.matchDurationOptionsSeconds?.length);
    const hasStageDuration = !!config.timers.stageDurationSeconds;
    const completeDuration =
      config.timers.mode === "turn" ? hasTurnDuration :
      config.timers.mode === "match" ? hasMatchDuration :
      config.timers.mode === "turn_and_match" ? hasTurnDuration && hasMatchDuration :
      config.timers.mode === "stage" ? hasStageDuration : false;
    if (!completeDuration) {
      issues.push({ path: "timers", message: "Every required timer component needs at least one valid duration." });
    }
  }
  for (const [path, values] of [
    ["turnDurationOptionsSeconds", config.timers.turnDurationOptionsSeconds],
    ["matchDurationOptionsSeconds", config.timers.matchDurationOptionsSeconds],
  ] as const) {
    if (values?.some((value) => !isPositiveInteger(value))) {
      issues.push({ path: `timers.${path}`, message: "Timer options must be positive integer seconds." });
    }
  }
  if (config.readiness.minimumReadyPlayers !== null &&
      (!isPositiveInteger(config.readiness.minimumReadyPlayers) ||
        config.readiness.minimumReadyPlayers < config.players.minPlayers)) {
    issues.push({ path: "readiness.minimumReadyPlayers", message: "Minimum ready players must be at least the game minimum." });
  }
  if (config.challenges.supported && !config.challenges.formats.length) {
    issues.push({ path: "challenges.formats", message: "A challenge must support at least one session format." });
  }
  if (config.implementationStatus !== "ready") {
    issues.push({ path: "implementationStatus", message: "This game's configuration or implementation is not ready for launch." });
  }

  return issues;
}

export function isGameConfigurationLaunchable(config: GameConfiguration): boolean {
  return validateGameConfiguration(config).length === 0;
}

/**
 * Word Chain is the only currently launchable game. Its existing two-player
 * rules and timer choices are captured here without changing its live route.
 */
export const WORD_CHAIN_CONFIGURATION: GameConfiguration<{
  turnTimerStartsOn: "first_input";
  dictionaryValidation: true;
}> = {
  gameCode: "word_chain",
  configurationVersion: "1.0",
  rulesVersion: "1.0",
  implementationStatus: "ready",
  sessionModel: "shared_match",
  players: {
    minPlayers: 2,
    maxPlayers: 2,
    supportedModes: ["head_to_head"],
  },
  teams: {
    supported: false,
    minTeams: null,
    maxTeams: null,
    minPlayersPerTeam: null,
    maxPlayersPerTeam: null,
    assignment: "unconfigured",
    allowUnevenTeams: false,
    configured: true,
  },
  timers: {
    mode: "turn_and_match",
    required: true,
    startTrigger: "first_input",
    turnDurationSeconds: 30,
    matchDurationOptionsSeconds: [120, 180, 300, 600, 900],
  },
  readiness: {
    allPlayersMustBeReady: true,
    startAuthority: "automatic",
    minimumReadyPlayers: 2,
  },
  settings: {
    turnTimerStartsOn: "first_input",
    dictionaryValidation: true,
  },
  spectators: {
    allowed: true,
    canReact: true,
    canChat: true,
    canSeePrivateGameInformation: false,
  },
  scoring: {
    model: "points",
    personalHistory: true,
    organisationalScoring: true,
    tieHandling: "draw",
  },
  completion: {
    completion: "game_defined",
    returnPlayersToWatchers: true,
    retainResultDetails: true,
  },
  challenges: {
    supported: true,
    formats: ["shared_match"],
    compareAfterAllComplete: false,
    deadlineRequired: false,
  },
};

/**
 * Ludo's documented 2–4 player range and untimed mode are recorded now.
 * Team play remains explicitly unconfigured, and the game remains unavailable
 * until its room lifecycle, scoring and tests are complete.
 */
export const LUDO_CONFIGURATION: GameConfiguration<{
  finishModes: ["winner_ends", "continue_for_placements"];
}> = {
  gameCode: "ludo",
  configurationVersion: "1.0",
  rulesVersion: "1.0",
  implementationStatus: "incomplete",
  sessionModel: "shared_match",
  players: {
    minPlayers: 2,
    maxPlayers: 4,
    supportedModes: ["head_to_head", "multiplayer", "team_based"],
  },
  teams: {
    supported: true,
    minTeams: null,
    maxTeams: null,
    minPlayersPerTeam: null,
    maxPlayersPerTeam: null,
    assignment: "unconfigured",
    allowUnevenTeams: false,
    configured: false,
  },
  timers: {
    mode: "none",
    required: false,
    startTrigger: "session_start",
  },
  readiness: {
    allPlayersMustBeReady: true,
    startAuthority: "host",
    minimumReadyPlayers: 2,
  },
  settings: {
    finishModes: ["winner_ends", "continue_for_placements"],
  },
  spectators: {
    allowed: true,
    canReact: true,
    canChat: true,
    canSeePrivateGameInformation: false,
  },
  scoring: {
    model: "placement",
    personalHistory: true,
    organisationalScoring: true,
    tieHandling: "shared_placement",
    placementPoints: [4, 2, 1, 0],
  },
  completion: {
    completion: "game_defined",
    returnPlayersToWatchers: true,
    retainResultDetails: true,
  },
  challenges: {
    supported: true,
    formats: ["shared_match"],
    compareAfterAllComplete: false,
    deadlineRequired: false,
  },
};

export const INITIAL_GAME_CONFIGURATIONS: Record<string, GameConfiguration> = {
  word_chain: WORD_CHAIN_CONFIGURATION,
  ludo: LUDO_CONFIGURATION,
};

export function getGameConfiguration(gameCode: string): GameConfiguration | null {
  return INITIAL_GAME_CONFIGURATIONS[gameCode] ?? null;
}
