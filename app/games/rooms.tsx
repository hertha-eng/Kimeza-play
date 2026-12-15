import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../../src/lib/supabase";
import type { GameChallenge, GameChallengeResponse, GameRoomSession } from "../../src/games/room-types";
import { resolveSharedRoomPlayMode } from "../../src/games/activity-contract";
import { GAME_CATALOG } from "../../src/games/catalog";
import { INITIAL_GAME_CONFIGURATIONS, isGameConfigurationLaunchable } from "../../src/games/game-config";

type LaunchResult = { launched?: boolean; reason?: string; match_id?: string; room_code?: string };
type RoomCapacityOption = { max_members: number; max_active_players: number };
type RoomCapacityOptionsResponse = {
  available: boolean;
  message?: string;
  default?: RoomCapacityOption;
  options: RoomCapacityOption[];
};
type RoomActivity = {
  id: string; game_code: string; status: string; created_by: string; match_id?: string | null;
  participants: Array<{ id: string; user_id: string; display_name: string | null; status: string;
    representation: string; represented_entity_id: string | null; representation_confirmed: boolean; ready: boolean }>;
};
type RepresentationOption = {
  scope: "none" | "buddy_group" | "club" | "zone" | "district";
  entityId: string | null;
  label: string;
};

const ROOM_GAME_OPTIONS = GAME_CATALOG.flatMap((game) => {
  const config = Object.values(INITIAL_GAME_CONFIGURATIONS).find((item) =>
    item.gameCode.replace(/_/g, "-") === game.id ||
    (item.gameCode === "word_chain" && game.id === "word-chain")
  );
  if (!config || !game.route || !isGameConfigurationLaunchable(config)) return [];
  return [{ gameCode: config.gameCode, name: game.name, route: game.route, minPlayers: config.players.minPlayers, maxPlayers: config.players.maxPlayers, supportedModes: config.players.supportedModes }];
});

function roomGame(gameCode: string) {
  return ROOM_GAME_OPTIONS.find((game) => game.gameCode === gameCode) ?? null;
}

function matchRouteForGame(gameCode: string, legacyRoute?: string): string | null {
  return gameCode === "word_chain" ? legacyRoute ?? null : "/games/server-match";
}

export default function GameRoomsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ room?: string }>();
  const [session, setSession] = useState<GameRoomSession | null>(null);
  const [challenges, setChallenges] = useState<GameChallenge[]>([]);
  const [activities, setActivities] = useState<RoomActivity[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [title, setTitle] = useState("Kimeza Game Room");
  const [joinCode, setJoinCode] = useState("");
  const [capacityOptions, setCapacityOptions] = useState<RoomCapacityOption[]>([]);
  const [selectedCapacity, setSelectedCapacity] = useState<RoomCapacityOption | null>(null);
  const [capacityLoading, setCapacityLoading] = useState(false);
  const [capacityPolicyMessage, setCapacityPolicyMessage] = useState("");
  const [selectedGameCode, setSelectedGameCode] = useState(
    ROOM_GAME_OPTIONS[0]?.gameCode ?? ""
  );
  const [selectedOpponentIds, setSelectedOpponentIds] = useState<string[]>([]);
  const [representationOptions, setRepresentationOptions] = useState<RepresentationOption[]>([
    { scope: "none", entityId: null, label: "Casual / unrepresented" },
  ]);
  const [representationLoading, setRepresentationLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [launchBusyId, setLaunchBusyId] = useState("");
  const knownStatuses = useRef<Record<string, string>>({});
  const redirectedMatch = useRef("");

  const loadRoom = useCallback(async (id: string) => {
    if (!supabase) return;
    const [roomResult, challengeResult, activityResult] = await Promise.all([
      supabase.rpc("get_game_room_session", { p_room_session_id: id }),
      supabase.rpc("get_game_room_challenges", { p_room_session_id: id }),
      supabase.rpc("list_my_game_room_activities", { p_room_session_id: id }),
    ]);
    if (roomResult.error) {
      setError(roomResult.error.message);
      return;
    }
    setSession(roomResult.data as unknown as GameRoomSession);
    if (challengeResult.error) {
      setError(challengeResult.error.message);
      return;
    }
    const next = (challengeResult.data || []) as unknown as GameChallenge[];
    if (!activityResult.error) setActivities((activityResult.data || []) as unknown as RoomActivity[]);
    setChallenges(next);
    for (const challenge of next) {
      const previousStatus = knownStatuses.current[challenge.id];
      if (challenge.status === "launched" && previousStatus === "accepted" &&
          challenge.launched_match_id &&
          (challenge.challenger_id === currentUserId || challenge.challenged_id === currentUserId) &&
          redirectedMatch.current !== challenge.launched_match_id) {
        redirectedMatch.current = challenge.launched_match_id;
        const game = roomGame(challenge.game_code);
        const route = matchRouteForGame(challenge.game_code, game?.route);
        if (route) router.replace({ pathname: route as never, params: { room: challenge.launched_match_id } });
      }
      knownStatuses.current[challenge.id] = challenge.status;
    }
    setError("");
  }, [currentUserId, router]);

  useEffect(() => {
    let alive = true;
    void supabase?.auth.getUser().then(({ data }) => {
      if (alive) setCurrentUserId(data.user?.id || "");
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client || !currentUserId) return;
    let alive = true;
    setCapacityLoading(true);
    void client.rpc("get_available_room_capacity_options").then(({ data, error: rpcError }) => {
      if (!alive) return;
      if (rpcError) {
        setCapacityOptions([]);
        setSelectedCapacity(null);
        setCapacityPolicyMessage(rpcError.message);
        return;
      }
      const response = data as unknown as RoomCapacityOptionsResponse;
      const validOptions = Array.isArray(response?.options)
        ? response.options.filter(option =>
            Number.isInteger(option?.max_members) &&
            Number.isInteger(option?.max_active_players) &&
            option.max_members > 0 &&
            option.max_active_players > 0 &&
            option.max_active_players <= option.max_members
          )
        : [];
      setCapacityOptions(validOptions);
      const preferred = response?.default && validOptions.find(option =>
        option.max_members === response.default?.max_members &&
        option.max_active_players === response.default?.max_active_players
      );
      setSelectedCapacity(preferred ?? validOptions[0] ?? null);
      setCapacityPolicyMessage(response?.available
        ? ""
        : response?.message || "Room creation is awaiting platform administrator configuration.");
    }).then(() => {
      if (alive) setCapacityLoading(false);
    }, (cause: unknown) => {
      if (alive) {
        setCapacityOptions([]);
        setSelectedCapacity(null);
        setCapacityPolicyMessage(cause instanceof Error
          ? cause.message
          : "Could not load the platform room-capacity policy.");
        setCapacityLoading(false);
      }
    });
    return () => { alive = false; };
  }, [currentUserId]);

  useEffect(() => {
    const client = supabase;
    if (!client || !currentUserId) return;
    let alive = true;
    const loadOptions = async () => {
      setRepresentationLoading(true);
      try {
        const [membershipResult, buddyMembershipResult] = await Promise.all([
          client.from("club_memberships").select("club_id").eq("user_id", currentUserId).eq("status", "active"),
          client.from("buddy_group_members").select("buddy_group_id").eq("user_id", currentUserId).eq("status", "active"),
        ]);
        if (membershipResult.error) throw membershipResult.error;
        if (buddyMembershipResult.error) throw buddyMembershipResult.error;

        const clubIds = [...new Set((membershipResult.data ?? []).map(row => row.club_id))];
        const buddyGroupIds = [...new Set((buddyMembershipResult.data ?? []).map(row => row.buddy_group_id))];
        const options: RepresentationOption[] = [
          { scope: "none", entityId: null, label: "Casual / unrepresented" },
        ];

        if (buddyGroupIds.length) {
          const { data, error: groupError } = await client.from("buddy_groups")
            .select("id,name").in("id", buddyGroupIds).order("name");
          if (groupError) throw groupError;
          for (const group of (data ?? []) as Array<{ id: string; name: string }>) {
            options.push({ scope: "buddy_group", entityId: group.id, label: `Buddy Group · ${group.name}` });
          }
        }

        if (clubIds.length) {
          const { data, error: clubError } = await client.from("clubs")
            .select("id,name,zone_id").in("id", clubIds).eq("status", "approved").order("name");
          if (clubError) throw clubError;
          const clubs = (data ?? []) as Array<{ id: string; name: string; zone_id: string }>;
          for (const club of clubs) options.push({ scope: "club", entityId: club.id, label: `Club · ${club.name}` });

          const zoneIds = [...new Set(clubs.map(club => club.zone_id))];
          if (zoneIds.length) {
            const { data: zoneData, error: zoneError } = await client.from("zones")
              .select("id,name,district_id").in("id", zoneIds).eq("status", "approved").order("name");
            if (zoneError) throw zoneError;
            const zones = (zoneData ?? []) as Array<{ id: string; name: string; district_id: string }>;
            for (const zone of zones) options.push({ scope: "zone", entityId: zone.id, label: `Zone · ${zone.name}` });

            const districtIds = [...new Set(zones.map(zone => zone.district_id))];
            if (districtIds.length) {
              const { data: districtData, error: districtError } = await client.from("districts")
                .select("id,name").in("id", districtIds).eq("status", "approved").order("name");
              if (districtError) throw districtError;
              for (const district of (districtData ?? []) as Array<{ id: string; name: string }>) {
                options.push({ scope: "district", entityId: district.id, label: `District · ${district.name}` });
              }
            }
          }
        }
        if (alive) setRepresentationOptions(options);
      } catch (e: any) {
        if (alive) setError(e?.message || "Could not load your eligible representation options.");
      } finally {
        if (alive) setRepresentationLoading(false);
      }
    };
    void loadOptions();
    return () => { alive = false; };
  }, [currentUserId]);

  useEffect(() => {
    if (!params.room) return;
    void loadRoom(params.room);
    const poll = setInterval(() => void loadRoom(params.room!), 2500);
    return () => clearInterval(poll);
  }, [params.room, loadRoom]);

  async function createRoom() {
    if (!supabase || busy || !selectedCapacity || capacityLoading || capacityPolicyMessage) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { data, error: e } = await supabase.rpc("create_game_room_session_with_capacity", {
        p_title: title,
        p_expires_minutes: 120,
        p_max_members: selectedCapacity.max_members,
        p_max_active_players: selectedCapacity.max_active_players,
      });
      if (e) throw e;
      const result = data as unknown as { id: string; room_code: string };
      router.replace({ pathname: "/games/rooms", params: { room: result.id } });
      setJoinCode(result.room_code);
      setNotice("Your room is ready. Share its code with fellow active club members.");
    } catch (e: any) {
      setError(e?.message || "Could not create the room.");
    } finally { setBusy(false); }
  }

  async function joinRoom() {
    if (!supabase || busy || joinCode.trim().length !== 6) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { data, error: e } = await supabase.rpc("join_game_room_session", {
        p_room_code: joinCode.trim().toUpperCase(),
      });
      if (e) throw e;
      const result = data as unknown as { room_session_id: string };
      router.replace({ pathname: "/games/rooms", params: { room: result.room_session_id } });
      setNotice("You joined the room as a watcher.");
    } catch (e: any) {
      setError(e?.message || "Could not join the room.");
    } finally { setBusy(false); }
  }

  async function createActivityInvitation() {
    const game = roomGame(selectedGameCode);
    if (!supabase || !session || busy || !game) return;
    const participantIds = [currentUserId, ...selectedOpponentIds];
    if (participantIds.length < game.minPlayers ||
        (game.maxPlayers !== null && participantIds.length > game.maxPlayers)) {
      setError(`Select between ${Math.max(0, game.minPlayers - 1)} and ${game.maxPlayers === null ? "the available" : Math.max(0, game.maxPlayers - 1)} other player(s) for this game.`);
      return;
    }
    const playMode = resolveSharedRoomPlayMode(game.supportedModes, participantIds.length);
    if (!playMode) {
      setError("This player count does not match a supported shared play mode. Team-based games require their team setup before invitations can be created.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.rpc("create_game_activity", {
        p_room_session_id: session.id,
        p_game_code: selectedGameCode,
        p_session_model: "shared_match",
        p_play_mode: playMode,
        p_participant_ids: participantIds,
        p_settings: selectedGameCode === "word_chain" ? { match_duration_seconds: 300 } : {},
      });
      if (e) throw e;
      setSelectedOpponentIds([]);
      setNotice("Activity invitation created. Every invited player must accept, confirm representation and mark ready before the match can launch.");
      await loadRoom(session.id);
    } catch (e: any) { setError(e?.message || "Could not create the activity invitation. The generic activity migration must be deployed first."); }
    finally { setBusy(false); }
  }

  async function respondToActivity(activityId: string, accept: boolean) {
    if (!supabase || !session || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.rpc("respond_game_activity_invitation", { p_activity_id: activityId, p_accept: accept });
      if (e) throw e;
      setNotice(accept ? "Invitation accepted. Please choose and confirm your representation before marking ready." : "Invitation declined.");
      await loadRoom(session.id);
    } catch (e: any) { setError(e?.message || "Could not respond to the activity invitation."); }
    finally { setBusy(false); }
  }

  async function confirmActivityRepresentation(activityId: string, option: RepresentationOption) {
    if (!supabase || !session || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.rpc("confirm_game_activity_representation", {
        p_activity_id: activityId,
        p_scope: option.scope,
        p_entity_id: option.entityId,
      });
      if (e) throw e;
      setNotice(`Representation confirmed: ${option.label}. This choice will be locked when the match launches.`);
      await loadRoom(session.id);
    } catch (e: any) { setError(e?.message || "Could not confirm representation. The server checks your active membership."); }
    finally { setBusy(false); }
  }

  async function setActivityReady(activityId: string, ready: boolean) {
    if (!supabase || !session || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.rpc("set_game_activity_ready", { p_activity_id: activityId, p_ready: ready });
      if (e) throw e;
      setNotice(ready ? "You are marked ready." : "Your readiness was withdrawn.");
      await loadRoom(session.id);
    } catch (e: any) { setError(e?.message || "Could not update readiness."); }
    finally { setBusy(false); }
  }

  async function launchActivity(activityId: string) {
    if (!supabase || !session || busy || launchBusyId) return;
    setLaunchBusyId(activityId); setError(""); setNotice("");
    try {
      const { data, error: e } = await supabase.rpc("launch_game_activity", { p_activity_id: activityId });
      if (e) throw e;
      const result = data as unknown as { launched: boolean; match_id: string; game_code: string };
      if (!result?.launched || !result.match_id) throw new Error("The server did not return a launched match.");
      const game = roomGame(result.game_code);
      if (!game) throw new Error("This game's play screen is not configured yet.");
      const matchRoute = matchRouteForGame(result.game_code, game.route);
      if (!matchRoute) throw new Error("This game's match screen is not configured yet.");
      setNotice("Match launched. Opening the game…");
      router.replace({ pathname: matchRoute as never, params: { room: result.match_id } });
    } catch (e: any) {
      setError(e?.message || "Could not launch the activity.");
      await loadRoom(session.id);
    } finally { setLaunchBusyId(""); }
  }

  async function cancelActivity(activityId: string) {
    if (!supabase || !session || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.rpc("cancel_game_activity", { p_activity_id: activityId });
      if (e) throw e;
      setNotice("Activity invitation cancelled.");
      await loadRoom(session.id);
    } catch (e: any) { setError(e?.message || "Could not cancel the activity."); }
    finally { setBusy(false); }
  }

  async function challengeMember(userId: string) {
    if (!supabase || !session || busy || !roomGame(selectedGameCode)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await supabase.rpc("create_game_challenge", {
        p_room_session_id: session.id,
        p_game_code: selectedGameCode,
        p_challenged_id: userId,
      });
      if (e) throw e;
      setNotice("Challenge sent. The other member must accept before it enters the queue.");
      await loadRoom(session.id);
    } catch (e: any) {
      setError(e?.message || "Could not send the challenge.");
    } finally { setBusy(false); }
  }

  async function respond(challengeId: string, accept: boolean) {
    if (!supabase || !session || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { data, error: e } = await supabase.rpc("respond_game_challenge", {
        p_challenge_id: challengeId, p_accept: accept,
      });
      if (e) throw e;
      const result = data as unknown as GameChallengeResponse;
      const launch = result.launch as LaunchResult | undefined;
      if (accept && launch?.launched && launch.match_id) {
        const game = roomGame(result.game_code);
        const route = matchRouteForGame(result.game_code, game?.route);
        if (route) {
          router.replace({ pathname: route as never, params: { room: launch.match_id } });
          return;
        }
        setNotice("The match was created, but its game route is not configured yet.");
        return;
      }
      setNotice(accept
        ? launch?.reason === "room_has_active_match"
          ? `Challenge accepted and added to queue at position ${result.queue_position}. It will launch when the current match ends.`
          : "Challenge accepted and added to the room queue."
        : "Challenge declined.");
      await loadRoom(session.id);
    } catch (e: any) {
      setError(e?.message || "Could not respond to the challenge.");
    } finally { setBusy(false); }
  }

  async function leaveRoom() {
    if (!supabase || !session || busy) return;
    setBusy(true); setError("");
    try {
      const { error: e } = await supabase.rpc("leave_game_room_session", {
        p_room_session_id: session.id,
      });
      if (e) throw e;
      setSession(null); setChallenges([]); knownStatuses.current = {};
      router.replace("/games/rooms");
    } catch (e: any) { setError(e?.message || "Could not leave the room."); }
    finally { setBusy(false); }
  }

  async function closeRoom() {
    if (!supabase || !session || busy) return;
    setBusy(true); setError("");
    try {
      const { error: e } = await supabase.rpc("close_game_room_session", {
        p_room_session_id: session.id,
      });
      if (e) throw e;
      setNotice("Room closed. Its history has been retained.");
      await loadRoom(session.id);
    } catch (e: any) { setError(e?.message || "Could not close the room."); }
    finally { setBusy(false); }
  }

  const pendingForMe = challenges.filter(c => c.status === "pending" && c.challenged_id === currentUserId);
  const queued = challenges.filter(c => c.status === "accepted" || c.status === "launched");
  const members = session?.members || [];

  return <ScrollView contentContainerStyle={s.page}>
    <View style={s.shell}>
      <Link href="/games" style={s.back}>‹  Back to games library</Link>
      <Text style={s.eyebrow}>KIMEZA PLAY • UNIVERSAL GAME ROOMS</Text>
      <Text style={s.title}>Game Rooms</Text>
      <Text style={s.subtitle}>A shared space for Rotary and Rotaract members to meet, challenge one another, play and watch. Members can move between player and watcher roles as each match ends.</Text>

      {!!error && <Text style={s.error}>{error}</Text>}
      {!!notice && <Text style={s.notice}>{notice}</Text>}

      {!session ? <>
        <View style={s.card}>
          <Text style={s.heading}>Create a room</Text>
          <Text style={s.muted}>Start a room and invite other active club members using its six-character code. The room remains open for up to two hours.</Text>
          <TextInput value={title} onChangeText={setTitle} style={s.input} placeholder="Room name" maxLength={60} />
          <Text style={s.fieldLabel}>ROOM CAPACITY · PLATFORM-APPROVED OPTIONS</Text>
          {capacityLoading ? <Text style={s.muted}>Loading approved room capacities…</Text> :
            capacityOptions.length > 0 ? <View style={s.gameOptions}>
              {capacityOptions.map(option => {
                const selected = selectedCapacity?.max_members === option.max_members &&
                  selectedCapacity?.max_active_players === option.max_active_players;
                return <Pressable key={`${option.max_members}:${option.max_active_players}`}
                  disabled={busy} onPress={() => setSelectedCapacity(option)}
                  style={[s.gameOption, selected && s.gameOptionSelected]}>
                  <Text style={[s.gameOptionText, selected && s.gameOptionTextSelected]}>
                    {option.max_members} total · {option.max_active_players} players
                  </Text>
                  <Text style={s.gameOptionMeta}>{selected ? "SELECTED" : "CHOOSE CAPACITY"}</Text>
                </Pressable>;
              })}
            </View> : <Text style={s.error}>{capacityPolicyMessage || "No approved room capacities are available."}</Text>}
          <Pressable disabled={busy || capacityLoading || !selectedCapacity || !!capacityPolicyMessage}
            onPress={() => void createRoom()}
            style={[s.primary,(busy || capacityLoading || !selectedCapacity || !!capacityPolicyMessage)&&s.disabled]}>
            <Text style={s.primaryText}>{busy ? "Please wait…" : "Create game room"}</Text>
          </Pressable>
        </View>
        <View style={s.card}>
          <Text style={s.heading}>Join a room</Text>
          <Text style={s.muted}>Enter a room code shared by another member.</Text>
          <TextInput value={joinCode} onChangeText={v=>setJoinCode(v.toUpperCase().replace(/[^A-Z0-9]/g,""))}
            style={s.input} placeholder="SIX-CHARACTER CODE" autoCapitalize="characters" maxLength={6} />
          <Pressable disabled={busy||joinCode.length!==6} onPress={()=>void joinRoom()} style={[s.secondary,(busy||joinCode.length!==6)&&s.disabled]}>
            <Text style={s.secondaryText}>Join room</Text>
          </Pressable>
        </View>
      </> : <>
        <View style={s.hero}>
          <Text style={s.heroLabel}>ROOM CODE</Text>
          <Text selectable style={s.roomCode}>{session.room_code || "—"}</Text>
          <Text style={s.heroTitle}>{session.title}</Text>
          <Text style={s.heroMeta}>{session.status.toUpperCase()} · {members.length} members present</Text>
          <Text style={s.heroMeta}>Capacity: {session.max_members} total members · {session.max_active_players} active players</Text>
        </View>

        <View style={s.card}>
          <Text style={s.heading}>Members in this room</Text>
          <Text style={s.muted}>Choose an available game, then challenge another active room member. Only games with a complete configuration and working launch route can be selected.</Text>
          <Text style={s.fieldLabel}>GAME</Text>
          {ROOM_GAME_OPTIONS.length === 0 ? (
            <Text style={s.muted}>No games are currently configured for room challenges.</Text>
          ) : (
            <View style={s.gameOptions}>
              {ROOM_GAME_OPTIONS.map(game => (
                <Pressable key={game.gameCode} disabled={busy || session.status !== "open"}
                  onPress={() => { setSelectedGameCode(game.gameCode); setSelectedOpponentIds([]); }}
                  style={[s.gameOption, selectedGameCode === game.gameCode && s.gameOptionSelected]}>
                  <Text style={[s.gameOptionText, selectedGameCode === game.gameCode && s.gameOptionTextSelected]}>{game.name}</Text>
                  <Text style={s.gameOptionMeta}>{selectedGameCode === game.gameCode ? "SELECTED" : "AVAILABLE"}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {members.map(member => {
            const selected = selectedOpponentIds.includes(member.user_id);
            const game = roomGame(selectedGameCode);
            const activePlayer = member.status === "active" && member.member_role === "player";
            const activePlayerCount = members.filter(item => item.status === "active" && item.member_role === "player").length;
            const maximumOtherPlayers = game
              ? Math.max(0, Math.min(game.maxPlayers ?? activePlayerCount, activePlayerCount) - 1)
              : 0;
            const selectionFull = selectedOpponentIds.length >= maximumOtherPlayers;
            return <View key={member.user_id} style={s.memberRow}>
              <View style={s.memberInfo}>
                <Text style={s.memberName}>{member.display_name || "Kimeza member"}{member.user_id===currentUserId?" (You)":""}</Text>
                <Text style={s.muted}>{member.member_role==="player"?"Player":"Watcher"} · {member.status}</Text>
              </View>
              {member.user_id!==currentUserId && activePlayer && <Pressable
                disabled={busy || session.status!=="open" || (!selected && selectionFull)}
                onPress={() => setSelectedOpponentIds(ids => selected
                  ? ids.filter(id => id !== member.user_id)
                  : [...ids, member.user_id])}
                style={[s.smallButton, selected && s.gameOptionSelected, (busy || session.status!=="open" || (!selected && selectionFull)) && s.disabled]}>
                <Text style={s.smallButtonText}>{selected ? "Selected" : "Select player"}</Text>
              </Pressable>}
            </View>;
          })}
          {(() => {
            const game = roomGame(selectedGameCode);
            const totalPlayers = selectedOpponentIds.length + 1;
            const minimumMet = !!game && totalPlayers >= game.minPlayers;
            const maximumMet = !!game && (game.maxPlayers === null || totalPlayers <= game.maxPlayers);
            return <Pressable disabled={busy || session.status !== "open" || !minimumMet || !maximumMet}
              onPress={() => void createActivityInvitation()}
              style={[s.primary, (busy || session.status !== "open" || !minimumMet || !maximumMet) && s.disabled]}>
              <Text style={s.primaryText}>Invite selected players ({totalPlayers})</Text>
            </Pressable>;
          })()}
        </View>

        {activities.length>0 && <View style={s.card}>
          <Text style={s.heading}>New activity invitations</Text>
          <Text style={s.muted}>Accept the invitation, confirm your representation and mark yourself ready. The activity creator can launch once every player is ready.</Text>
          {activities.map(activity => {
            const mine = activity.participants.find(p => p.user_id === currentUserId);
            const invited = mine?.status === "invited";
            const accepted = mine?.status === "accepted" || mine?.status === "ready";
            const allAccepted = activity.participants.every(p => ["accepted","ready"].includes(p.status));
            const allConfirmed = activity.participants.every(p => p.representation_confirmed);
            const allReady = activity.participants.every(p => p.ready && ["ready","accepted"].includes(p.status));
            const launchable = activity.status === "accepted" && allAccepted && allConfirmed && allReady;
            return <View key={activity.id} style={s.challengeRow}>
              <Text style={s.memberName}>{roomGame(activity.game_code)?.name ?? activity.game_code} · {activity.status.toUpperCase()}</Text>
              <Text style={s.muted}>{activity.participants.map(p => p.display_name || "Kimeza member").join(" vs ")}</Text>
              <Text style={s.muted}>Your representation: {mine?.representation_confirmed ? "Confirmed — " + mine.representation : "Not confirmed"} · Readiness: {mine?.ready ? "Ready" : "Not ready"}</Text>
              {invited && <View style={s.actions}>
                <Pressable disabled={busy} onPress={()=>void respondToActivity(activity.id,true)} style={s.primarySmall}><Text style={s.primaryText}>Accept</Text></Pressable>
                <Pressable disabled={busy} onPress={()=>void respondToActivity(activity.id,false)} style={s.secondarySmall}><Text style={s.secondaryText}>Decline</Text></Pressable>
              </View>}
              {accepted && !mine?.representation_confirmed && <View style={s.representationPanel}>
                <Text style={s.fieldLabel}>CHOOSE YOUR REPRESENTATION</Text>
                <Text style={s.muted}>This choice belongs to your account. Select one option; the server will verify your membership. Casual play earns no organisational leaderboard points.</Text>
                {representationLoading ? <Text style={s.muted}>Loading your eligible groups and organisations…</Text> :
                  <View style={s.gameOptions}>
                    {representationOptions.map(option => <Pressable key={`${option.scope}:${option.entityId ?? "none"}`}
                      disabled={busy} onPress={()=>void confirmActivityRepresentation(activity.id,option)}
                      style={[s.gameOption,busy&&s.disabled]}>
                      <Text style={s.gameOptionText}>{option.label}</Text>
                      <Text style={s.gameOptionMeta}>CONFIRM THIS CHOICE</Text>
                    </Pressable>)}
                  </View>}
              </View>}
              {accepted && mine?.representation_confirmed && <Pressable disabled={busy||!allAccepted||!allConfirmed} onPress={()=>void setActivityReady(activity.id,!mine?.ready)} style={[s.secondary,(busy||!allAccepted||!allConfirmed)&&s.disabled]}>
                <Text style={s.secondaryText}>{!allConfirmed ? "Waiting for representation confirmations" : mine?.ready ? "Not ready" : "I am ready"}</Text>
              </Pressable>}
              {activity.created_by===currentUserId && launchable &&
                <Pressable disabled={busy||launchBusyId===activity.id} onPress={()=>void launchActivity(activity.id)} style={[s.primary, (busy||launchBusyId===activity.id)&&s.disabled]}>
                  <Text style={s.primaryText}>{launchBusyId===activity.id ? "Launching…" : "Launch match"}</Text>
                </Pressable>}
              {activity.status==="in_progress" && activity.match_id &&
                <Pressable onPress={()=>{
                  const game=roomGame(activity.game_code);
                  if(game) router.push({pathname:game.route as never,params:{room:activity.match_id!}});
                }} style={s.secondary}><Text style={s.secondaryText}>Open launched match</Text></Pressable>}
              {activity.created_by===currentUserId && ["pending","accepted"].includes(activity.status) &&
                <Pressable disabled={busy} onPress={()=>void cancelActivity(activity.id)} style={s.closeButton}><Text style={s.closeText}>Cancel invitation</Text></Pressable>}
            </View>;
          })}
        </View>}

        {pendingForMe.length>0 && <View style={s.card}>
          <Text style={s.heading}>Challenges for you</Text>
          {pendingForMe.map(challenge=><View key={challenge.id} style={s.challengeRow}>
            <Text style={s.memberName}>{challenge.challenger_name} challenged you to Word Chain</Text>
            <View style={s.actions}>
              <Pressable disabled={busy} onPress={()=>void respond(challenge.id,true)} style={s.primarySmall}><Text style={s.primaryText}>Accept</Text></Pressable>
              <Pressable disabled={busy} onPress={()=>void respond(challenge.id,false)} style={s.secondarySmall}><Text style={s.secondaryText}>Decline</Text></Pressable>
            </View>
          </View>)}
        </View>}

        <View style={s.card}>
          <Text style={s.heading}>Challenge queue</Text>
          {queued.length===0 ? <Text style={s.muted}>No accepted challenges are waiting. Accepted challenges will appear here in order.</Text> :
            queued.map(challenge=><View key={challenge.id} style={s.challengeRow}>
              <View style={s.queueTop}>
                <Text style={s.memberName}>{challenge.challenger_name} vs {challenge.challenged_name}</Text>
                <Text style={s.queueStatus}>{challenge.status==="launched"?"MATCH READY":"QUEUED"}</Text>
              </View>
              <Text style={s.muted}>{roomGame(challenge.game_code)?.name ?? challenge.game_code} · {challenge.status==="launched"?"Match created":`Queue position ${challenge.queue_position}`}</Text>
              {challenge.status==="launched" && challenge.launched_match_id &&
                <Pressable disabled={launchBusyId===challenge.id} onPress={()=>{
                  setLaunchBusyId(challenge.id);
                  const isPlayer = challenge.challenger_id===currentUserId||challenge.challenged_id===currentUserId;
                  const game = roomGame(challenge.game_code);
                  if (isPlayer && game) {
                    router.push({pathname:game.route as never,params:{room:challenge.launched_match_id!}});
                  } else if (!isPlayer) {
                    router.push({pathname:"/gallery",params:{match:challenge.launched_match_id!}});
                  }
                }} style={s.secondary}><Text style={s.secondaryText}>
                  {challenge.challenger_id===currentUserId||challenge.challenged_id===currentUserId?"Open match":"Watch match"}
                </Text></Pressable>}
            </View>)}
        </View>

        <View style={s.roomActions}>
          <Pressable disabled={busy} onPress={()=>void leaveRoom()} style={s.secondary}><Text style={s.secondaryText}>Leave room</Text></Pressable>
          {session.created_by===currentUserId && session.status==="open" &&
            <Pressable disabled={busy} onPress={()=>void closeRoom()} style={s.closeButton}><Text style={s.closeText}>Close room</Text></Pressable>}
        </View>
      </>}
    </View>
  </ScrollView>;
}

const s=StyleSheet.create({
  page:{flexGrow:1,backgroundColor:"#F4F7F3",padding:18},
  shell:{width:"100%",maxWidth:780,alignSelf:"center",paddingVertical:20},
  back:{color:"#557168",fontWeight:"700",marginBottom:24},
  eyebrow:{color:"#B17B27",fontSize:10,fontWeight:"900",letterSpacing:2},
  title:{color:"#102A24",fontSize:30,fontWeight:"900",marginTop:7},
  subtitle:{color:"#66756D",lineHeight:22,marginTop:8,marginBottom:18},
  card:{backgroundColor:"#fff",borderRadius:16,borderWidth:1,borderColor:"#E2E9E3",padding:18,marginBottom:14},
  heading:{color:"#153B30",fontSize:18,fontWeight:"900"},
  muted:{color:"#68776F",fontSize:12,lineHeight:19,marginTop:5},
  input:{backgroundColor:"#F8FAF8",borderWidth:1,borderColor:"#DCE5DE",borderRadius:11,padding:14,color:"#18352C",marginTop:14,marginBottom:12},
  primary:{backgroundColor:"#153B30",borderRadius:11,padding:13,alignItems:"center",marginTop:6},
  primaryText:{color:"#fff",fontWeight:"900"},
  secondary:{backgroundColor:"#E7F0E9",borderRadius:11,padding:13,alignItems:"center",marginTop:8},
  secondaryText:{color:"#176B45",fontWeight:"900"},
  disabled:{opacity:.45},
  error:{color:"#B42318",backgroundColor:"#FEF3F2",padding:12,borderRadius:10,marginBottom:12},
  notice:{color:"#176B45",backgroundColor:"#ECFDF3",padding:12,borderRadius:10,marginBottom:12},
  hero:{backgroundColor:"#102A24",borderRadius:16,padding:20,marginBottom:14},
  heroLabel:{color:"#C2D3C8",fontSize:10,fontWeight:"900",letterSpacing:1.5},
  roomCode:{color:"#E2B55F",fontSize:30,fontWeight:"900",letterSpacing:5,marginTop:4},
  heroTitle:{color:"#fff",fontSize:20,fontWeight:"900",marginTop:12},
  heroMeta:{color:"#C2D3C8",fontSize:11,marginTop:6},
  memberRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12,borderTopWidth:1,borderTopColor:"#EFF2EF",paddingVertical:11,marginTop:8},
  memberInfo:{flex:1},
  representationPanel:{backgroundColor:"#F8FAF8",borderWidth:1,borderColor:"#DCE5DE",borderRadius:11,padding:12,marginTop:10},
  memberName:{color:"#153B30",fontWeight:"900"},
  fieldLabel:{color:"#68776F",fontSize:10,fontWeight:"900",letterSpacing:1.2,marginTop:16},
  gameOptions:{flexDirection:"row",flexWrap:"wrap",gap:8,marginTop:9},
  gameOption:{borderWidth:1,borderColor:"#DCE5DE",borderRadius:10,paddingVertical:10,paddingHorizontal:13,backgroundColor:"#F8FAF8"},
  gameOptionSelected:{borderColor:"#176B45",backgroundColor:"#E7F0E9"},
  gameOptionText:{color:"#36564A",fontWeight:"800",fontSize:12},
  gameOptionTextSelected:{color:"#176B45"},
  gameOptionMeta:{color:"#87958D",fontSize:8,fontWeight:"900",letterSpacing:.8,marginTop:4},
  smallButton:{backgroundColor:"#E7F0E9",borderRadius:9,paddingVertical:9,paddingHorizontal:12},
  smallButtonText:{color:"#176B45",fontSize:11,fontWeight:"900"},
  challengeRow:{borderTopWidth:1,borderTopColor:"#EFF2EF",paddingVertical:12,marginTop:8},
  actions:{flexDirection:"row",gap:8,marginTop:10},
  primarySmall:{backgroundColor:"#153B30",borderRadius:9,paddingVertical:9,paddingHorizontal:16},
  secondarySmall:{backgroundColor:"#E7F0E9",borderRadius:9,paddingVertical:9,paddingHorizontal:16},
  queueTop:{flexDirection:"row",justifyContent:"space-between",alignItems:"center",gap:10},
  queueStatus:{color:"#B17B27",fontSize:9,fontWeight:"900",letterSpacing:.8},
  roomActions:{gap:8,marginBottom:30},
  closeButton:{backgroundColor:"#FCEBE9",borderWidth:1,borderColor:"#F2C5C0",borderRadius:11,padding:13,alignItems:"center"},
  closeText:{color:"#B42318",fontWeight:"900"},
});
