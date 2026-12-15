import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { supabase } from "../../src/lib/supabase";
import type { LudoState } from "../../src/games/ludo-engine";
import { createServerGameRequestId } from "../../src/games/server-game-request";
import { getParticipantScreen } from "../../src/games/participant-screen-registry";
import { getParticipantScreenComponent } from "./participant-screens/registry";
import type { LudoActionIntent } from "./participant-screens/ludo";
import {
  loadServerGameState, submitServerGameAction,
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

  const registration = getParticipantScreen(match?.gameCode ?? "");
  const state = useMemo(() => {
    if (registration?.screenId !== "ludo" || !match) return null;
    try { return readLudoState(match.state); }
    catch { return null; }
  }, [match, registration]);
  const ParticipantScreen = registration
    ? getParticipantScreenComponent(registration.screenId)
    : null;

  async function act(intent: LudoActionIntent) {
    if (!supabase || !match || !matchId || !userId || busy || !state) return;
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
      <Text style={s.title}>{registration?.title ?? "Game"}</Text>
      <Text style={s.subtitle}>Game state, turns and random outcomes are controlled by the match server.</Text>
      {loading && <Text style={s.muted}>Loading your match…</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}
      {!!notice && <Text style={s.notice}>{notice}</Text>}
      {!loading && !match && <Pressable onPress={() => void refresh()} style={s.button}><Text style={s.buttonText}>Retry loading</Text></Pressable>}
      {match && !registration && <Text style={s.error}>This game has no participant screen registered yet. The match remains protected by the server and no actions are available from this screen.</Text>}
      {match && registration && !ParticipantScreen && <Text style={s.error}>The participant screen is not available in this app version.</Text>}
      {match && registration?.screenId === "ludo" && !state && <Text style={s.error}>The match state is not a valid Ludo game. No actions are available.</Text>}
      {match && state && ParticipantScreen && <ParticipantScreen
        state={state}
        match={match}
        userId={userId}
        busy={busy}
        onAction={(intent) => void act(intent)}
      />}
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
  button: { backgroundColor: "#153B30", borderRadius: 11, padding: 14, alignItems: "center", marginTop: 10 },
  buttonText: { color: "#FFFFFF", fontWeight: "900" },
  error: { color: "#B42318", backgroundColor: "#FEF3F2", padding: 12, borderRadius: 10, marginBottom: 12 },
  notice: { color: "#176B45", backgroundColor: "#ECFDF3", padding: 12, borderRadius: 10, marginBottom: 12 },
});
