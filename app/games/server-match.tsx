import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { supabase } from "../../src/lib/supabase";
import {
  globalSquare,
  legalLudoMoves,
  SAFE_SQUARES,
  type LudoColor,
  type LudoState,
} from "../../src/games/ludo-engine";
import { createServerGameRequestId } from "../../src/games/server-game-request";
import { getParticipantScreen } from "../../src/games/participant-screen-registry";
import {
  loadServerGameState,
  submitServerGameAction,
  type ServerGameActionMatchView,
} from "../../src/games/server-game-client";

function readLudoState(value: unknown): LudoState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The server returned an invalid Ludo state.");
  }
  const state = value as Partial<LudoState>;
  if (state.version !== "1.0" || !Array.isArray(state.players) ||
      state.players.length < 2 || state.players.length > 4 ||
      !Number.isInteger(state.current_player_index) ||
      state.current_player_index! < 0 || state.current_player_index! >= state.players.length ||
      typeof state.dice_rolled !== "boolean" || typeof state.game_over !== "boolean") {
    throw new Error("The server returned an incomplete Ludo state.");
  }
  return value as LudoState;
}


const TRACK_COORDS: Array<[number, number]> = [
  [6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],
  [1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],
  [8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],
  [14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],
  [8,0],[7,0],[6,0],
];

const PLAYER_HEX: Record<LudoColor, string> = {
  red: "#D94B45",
  green: "#27966A",
  yellow: "#E5B43C",
  blue: "#397BC5",
};

const HOME_LANES: Array<Array<[number, number]>> = [
  [[7,1],[7,2],[7,3],[7,4],[7,5],[7,6]],
  [[1,7],[2,7],[3,7],[4,7],[5,7],[6,7]],
  [[7,13],[7,12],[7,11],[7,10],[7,9],[7,8]],
  [[13,7],[12,7],[11,7],[10,7],[9,7],[8,7]],
];

const BASE_SLOTS: Array<Array<[number, number]>> = [
  [[2,2],[2,4],[4,2],[4,4]],
  [[2,10],[2,12],[4,10],[4,12]],
  [[10,10],[10,12],[12,10],[12,12]],
  [[10,2],[10,4],[12,2],[12,4]],
];

const BASE_AREAS: Array<{ minRow: number; maxRow: number; minCol: number; maxCol: number; color: string }> = [
  { minRow: 0, maxRow: 5, minCol: 0, maxCol: 5, color: "#FBE8E6" },
  { minRow: 0, maxRow: 5, minCol: 9, maxCol: 14, color: "#E4F3EA" },
  { minRow: 9, maxRow: 14, minCol: 9, maxCol: 14, color: "#FBF2D9" },
  { minRow: 9, maxRow: 14, minCol: 0, maxCol: 5, color: "#E7EFFA" },
];

function LudoBoard({ state }: { state: LudoState }) {
  const tokensAt = new Map<string, Array<{ color: LudoColor; number: number }>>();
  const addToken = (row: number, col: number, color: LudoColor, number: number) => {
    const key = row + ":" + col;
    const current = tokensAt.get(key) ?? [];
    current.push({ color, number });
    tokensAt.set(key, current);
  };

  state.players.forEach((player, playerIndex) => {
    player.tokens.forEach((position, tokenIndex) => {
      if (position === -1) {
        const [row, col] = BASE_SLOTS[playerIndex][tokenIndex];
        addToken(row, col, player.color, tokenIndex + 1);
      } else if (position === 57) {
        addToken(7, 7, player.color, tokenIndex + 1);
      } else if (position >= 52) {
        const [row, col] = HOME_LANES[playerIndex][position - 52];
        addToken(row, col, player.color, tokenIndex + 1);
      } else {
        const square = globalSquare(playerIndex, position);
        if (square !== null) {
          const [row, col] = TRACK_COORDS[square];
          addToken(row, col, player.color, tokenIndex + 1);
        }
      }
    });
  });

  const rows = Array.from({ length: 15 }, (_, row) => row);
  const cols = Array.from({ length: 15 }, (_, col) => col);

  return <View style={s.board} accessibilityLabel="Ludo board showing all player token positions">
    {rows.map(row => <View key={row} style={s.boardRow}>
      {cols.map(col => {
        const key = row + ":" + col;
        const tokens = tokensAt.get(key) ?? [];
        const trackIndex = TRACK_COORDS.findIndex(([r, c]) => r === row && c === col);
        const laneOwner = HOME_LANES.findIndex(lane => lane.some(([r, c]) => r === row && c === col));
        const base = BASE_AREAS.find(area => row >= area.minRow && row <= area.maxRow && col >= area.minCol && col <= area.maxCol);
        const isCenter = row >= 6 && row <= 8 && col >= 6 && col <= 8;
        const isSafe = trackIndex >= 0 && SAFE_SQUARES.has(trackIndex);
        const backgroundColor = isCenter ? "#DCE9E1"
          : laneOwner >= 0 ? PLAYER_HEX[state.players[laneOwner]?.color ?? (["red","green","yellow","blue"] as LudoColor[])[laneOwner]]
          : trackIndex >= 0 ? (isSafe ? "#F5E7B8" : "#FFFFFF")
          : base?.color ?? "#F1F4F1";
        return <View key={key} style={[s.boardCell, { backgroundColor }]}>
          {tokens.map((token, index) => <View key={token.color + token.number} style={[s.boardToken, { backgroundColor: PLAYER_HEX[token.color], marginLeft: index ? -3 : 0 }]}>
            <Text style={s.boardTokenText}>{token.number}</Text>
          </View>)}
        </View>;
      })}
    </View>)}
  </View>;
}

export default function ServerMatchScreen() {
  const { room: matchId } = useLocalSearchParams<{ room?: string }>();
  const [userId, setUserId] = useState("");
  const [match, setMatch] = useState<ServerGameActionMatchView | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    if (!supabase || !matchId) return;
    try {
      const latest = await loadServerGameState(supabase, matchId);
      setMatch(latest);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the match.");
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    let alive = true;
    void supabase?.auth.getUser().then(({ data }) => {
      if (alive) setUserId(data.user?.id ?? "");
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!matchId) {
      setError("A match ID is required.");
      setLoading(false);
      return;
    }
    void refresh();
    const interval = setInterval(() => void refresh(), 3000);
    return () => clearInterval(interval);
  }, [matchId, refresh]);

  const state = useMemo(() => {
    if (!match || getParticipantScreen(match.gameCode)?.screenId !== "ludo") return null;
    try { return readLudoState(match.state); }
    catch { return null; }
  }, [match]);

  const participantScreen = getParticipantScreen(match?.gameCode ?? "");
  const currentPlayer = state?.players[state.current_player_index] ?? null;
  const isMyTurn = !!currentPlayer && currentPlayer.user_id === userId && !state?.game_over;
  const legalMoves = useMemo(() => {
    if (!state?.dice_rolled || state.dice_value === null) return [];
    return legalLudoMoves(state, state.dice_value);
  }, [state]);

  async function act(intent: { type: "roll" } | { type: "move"; tokenIndex: number } | { type: "pass" }) {
    if (!supabase || !match || !matchId || !userId || busy || !state || !isMyTurn) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await submitServerGameAction(supabase, {
        matchId,
        requestId: createServerGameRequestId(),
        expectedRevision: match.stateRevision,
        intent,
      });
      setMatch(result.match);
      setNotice("Move accepted by the game server.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The move could not be submitted.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return <ScrollView contentContainerStyle={s.page}>
    <View style={s.shell}>
      <Link href="/games/rooms" style={s.back}>‹  Back to game rooms</Link>
      <Text style={s.eyebrow}>KIMEZA PLAY • SERVER-AUTHORITATIVE MATCH</Text>
      <Text style={s.title}>{participantScreen?.title ?? "Game"}</Text>
      <Text style={s.subtitle}>Game state, turns and dice results are controlled by the match server.</Text>

      {loading && <Text style={s.muted}>Loading your match…</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}
      {!!notice && <Text style={s.notice}>{notice}</Text>}
      {!loading && !match && <Pressable onPress={() => void refresh()} style={s.button}><Text style={s.buttonText}>Retry loading</Text></Pressable>}
      {match && !participantScreen && <Text style={s.error}>This game has no participant screen registered yet. The match remains protected by the server and no actions are available from this screen.</Text>}
      {match && participantScreen?.screenId === "ludo" && !state && <Text style={s.error}>The match state is not a valid Ludo game. No actions are available.</Text>}

      {state && <>
        <View style={s.statusCard}>
          <Text style={s.statusLabel}>{state.game_over ? "MATCH COMPLETED" : isMyTurn ? "YOUR TURN" : "WAITING FOR OPPONENT"}</Text>
          <Text style={s.statusTitle}>{state.game_over ? "Game finished" : currentPlayer ? currentPlayer.display_name + " to play" : "Waiting for player"}</Text>
          <Text style={s.muted}>Server revision {match?.stateRevision ?? 0} · Match {match?.status ?? "unknown"}</Text>
          {state.dice_value !== null && <Text style={s.dice}>Dice: {state.dice_value}</Text>}
        </View>

        <View style={s.card}>
          <Text style={s.sectionTitle}>Players</Text>
          {state.players.map((player, index) => {
            const finishedAt = state.placements.indexOf(player.user_id);
            const active = index === state.current_player_index && !state.game_over;
            return <View key={player.user_id} style={s.playerRow}>
              <View style={s.playerCopy}>
                <Text style={s.playerName}>{player.display_name}{player.user_id === userId ? " (You)" : ""}</Text>
                <Text style={s.muted}>{player.color.toUpperCase()} · {player.tokens.filter(token => token === 57).length}/4 home</Text>
              </View>
              <Text style={[s.playerStatus, active && s.activeStatus]}>
                {finishedAt >= 0 ? "PLACE " + (finishedAt + 1) : active ? "PLAYING" : "WAITING"}
              </Text>
            </View>;
          })}
        </View>

        <View style={s.card}>
          <Text style={s.sectionTitle}>Game board</Text>
          <Text style={s.muted}>The board reflects the latest state committed by the server. Token numbers match the move controls below.</Text>
          <LudoBoard state={state} />
          <View style={s.legend}>
            {state.players.map(player => <View key={player.user_id} style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: PLAYER_HEX[player.color] }]} />
              <Text style={s.legendText}>{player.display_name}</Text>
            </View>)}
          </View>
        </View>

        <View style={s.card}>
          <Text style={s.sectionTitle}>Your move</Text>
          {!isMyTurn && <Text style={s.muted}>The controls will become available when it is your turn.</Text>}
          {isMyTurn && !state.dice_rolled && <Pressable disabled={busy} onPress={() => void act({ type: "roll" })} style={[s.button, busy && s.disabled]}>
            <Text style={s.buttonText}>{busy ? "Sending…" : "Roll dice"}</Text>
          </Pressable>}
          {isMyTurn && state.dice_rolled && legalMoves.length > 0 && <>
            <Text style={s.muted}>Choose which token to move.</Text>
            <View style={s.moveGrid}>
              {legalMoves.map(tokenIndex => <Pressable key={tokenIndex} disabled={busy} onPress={() => void act({ type: "move", tokenIndex })}
                style={[s.moveButton, busy && s.disabled]}>
                <Text style={s.moveText}>Move token {tokenIndex + 1}</Text>
              </Pressable>)}
            </View>
          </>}
          {isMyTurn && state.dice_rolled && legalMoves.length === 0 && <Pressable disabled={busy} onPress={() => void act({ type: "pass" })} style={[s.button, busy && s.disabled]}>
            <Text style={s.buttonText}>No legal move — pass turn</Text>
          </Pressable>}
          {state.game_over && <Text style={s.result}>Winner: {state.players.find(player => player.user_id === state.winner_user_id)?.display_name ?? "Not available"}</Text>}
        </View>

        <View style={s.card}>
          <Text style={s.sectionTitle}>Token positions</Text>
          {state.players.map(player => <View key={player.user_id} style={s.tokenRow}>
            <Text style={s.playerName}>{player.display_name}</Text>
            <Text style={s.muted}>{player.tokens.map((position, index) => `T${index + 1}: ${position === -1 ? "Base" : position === 57 ? "Home" : position < 52 ? `Track ${position}` : `Home lane ${position - 51}`}`).join("  ·  ")}</Text>
          </View>)}
        </View>
      </>}
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { flexGrow: 1, backgroundColor: "#F4F7F3", padding: 18 },
  shell: { width: "100%", maxWidth: 760, alignSelf: "center", paddingVertical: 20 },
  back: { color: "#557168", fontWeight: "700", marginBottom: 24 },
  eyebrow: { color: "#B17B27", fontSize: 10, fontWeight: "900", letterSpacing: 2 },
  title: { color: "#102A24", fontSize: 31, fontWeight: "900", marginTop: 7 },
  subtitle: { color: "#66756D", lineHeight: 22, marginTop: 8, marginBottom: 18 },
  muted: { color: "#68776F", fontSize: 12, lineHeight: 19, marginTop: 5 },
  card: { backgroundColor: "#FFFFFF", borderRadius: 16, borderWidth: 1, borderColor: "#E2E9E3", padding: 18, marginBottom: 14 },
  statusCard: { backgroundColor: "#102A24", borderRadius: 16, padding: 20, marginBottom: 14 },
  statusLabel: { color: "#E2B55F", fontSize: 10, fontWeight: "900", letterSpacing: 1.5 },
  statusTitle: { color: "#FFFFFF", fontSize: 21, fontWeight: "900", marginTop: 7 },
  dice: { color: "#E2B55F", fontSize: 26, fontWeight: "900", marginTop: 12 },
  sectionTitle: { color: "#153B30", fontSize: 17, fontWeight: "900", marginBottom: 8 },
  playerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderTopWidth: 1, borderTopColor: "#EFF2EF", paddingVertical: 11 },
  playerCopy: { flex: 1 },
  playerName: { color: "#153B30", fontWeight: "900" },
  playerStatus: { color: "#87958D", fontSize: 9, fontWeight: "900", letterSpacing: 0.8 },
  activeStatus: { color: "#176B45" },
  button: { backgroundColor: "#153B30", borderRadius: 11, padding: 14, alignItems: "center", marginTop: 10 },
  buttonText: { color: "#FFFFFF", fontWeight: "900" },
  moveGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  moveButton: { backgroundColor: "#E7F0E9", borderRadius: 10, padding: 13, minWidth: 130, alignItems: "center" },
  moveText: { color: "#176B45", fontWeight: "900" },
  disabled: { opacity: 0.45 },
  error: { color: "#B42318", backgroundColor: "#FEF3F2", padding: 12, borderRadius: 10, marginBottom: 12 },
  notice: { color: "#176B45", backgroundColor: "#ECFDF3", padding: 12, borderRadius: 10, marginBottom: 12 },
  result: { color: "#176B45", fontWeight: "900", marginTop: 12 },
  tokenRow: { borderTopWidth: 1, borderTopColor: "#EFF2EF", paddingVertical: 10 },
  board: { width: "100%", aspectRatio: 1, borderWidth: 2, borderColor: "#D4DED6", borderRadius: 8, overflow: "hidden", backgroundColor: "#FFFFFF" },
  boardRow: { flex: 1, flexDirection: "row" },
  boardCell: { flex: 1, aspectRatio: 1, borderWidth: 0.35, borderColor: "#D7DED8", alignItems: "center", justifyContent: "center", flexDirection: "row", flexWrap: "wrap" },
  boardToken: { width: "42%", height: "42%", minWidth: 7, minHeight: 7, borderRadius: 99, alignItems: "center", justifyContent: "center", borderWidth: 0.7, borderColor: "#FFFFFF" },
  boardTokenText: { color: "#FFFFFF", fontSize: 6, fontWeight: "900" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 12 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 9, height: 9, borderRadius: 99 },
  legendText: { color: "#52645A", fontSize: 10, fontWeight: "700" },
});
