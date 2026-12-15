import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isServerJsonValue, type ServerJsonValue } from "../_shared/server-engine-contract.ts";
import "../_shared/server-engine-bootstrap.ts";
import { getServerGameEngine } from "../_shared/server-engine-registry.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reply(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Returns only a participant-specific projection; stored engine state never reaches the client. */
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return reply({ error: "Sign in is required.", code: "AUTH_REQUIRED" }, 401);
    }

    let body: unknown;
    try { body = await req.json(); } catch {
      return reply({ error: "Request body must be valid JSON.", code: "INVALID_JSON" }, 400);
    }
    if (!isRecord(body) || Object.keys(body).some((key) => key !== "matchId")
      || typeof body.matchId !== "string" || !UUID.test(body.matchId)) {
      return reply({ error: "Provide only a valid matchId.", code: "INVALID_REQUEST" }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceRoleKey) {
      console.error("Server game-state environment is missing required Supabase secrets.");
      return reply({ error: "Server game state is not configured." }, 503);
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    const actor = authData.user;
    if (authError || !actor) {
      return reply({ error: "Your session is not valid.", code: "INVALID_SESSION" }, 401);
    }

    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: match, error: matchError } = await admin.from("matches")
      .select("id,game_code,game_activity_id,status,engine_version,rule_version,game_state,state_revision,game_result")
      .eq("id", body.matchId).maybeSingle();
    if (matchError) throw matchError;
    if (!match) return reply({ error: "Match not found.", code: "MATCH_NOT_FOUND" }, 404);
    if (match.game_code === "word_chain" || !match.game_activity_id) {
      return reply({ error: "This match remains on its existing game runtime.", code: "LEGACY_RUNTIME" }, 409);
    }
    if (!match.engine_version || !match.rule_version) {
      return reply({ error: "This match has no pinned server engine and rules versions.", code: "ENGINE_VERSION_MISSING" }, 409);
    }
    if (!["open", "in_progress", "completed"].includes(match.status)) {
      return reply({ error: "This match is not available for viewing.", code: "MATCH_NOT_VIEWABLE" }, 409);
    }

    const { data: rosterRows, error: rosterError } = await admin.from("match_participants")
      .select("user_id,representation_locked_at").eq("match_id", match.id)
      .order("player_order", { ascending: true });
    if (rosterError) throw rosterError;
    const roster = rosterRows ?? [];
    if (!roster.length || roster.some((p) => !p.representation_locked_at)) {
      return reply({ error: "The match roster or representation lock is incomplete.", code: "ROSTER_NOT_READY" }, 409);
    }
    if (!roster.some((p) => p.user_id === actor.id)) {
      return reply({ error: "Only a locked match participant may view this match.", code: "NOT_A_PARTICIPANT" }, 403);
    }

    const { data: profiles, error: profilesError } = await admin.from("profiles")
      .select("id,display_name").in("id", roster.map((p) => p.user_id));
    if (profilesError) throw profilesError;
    const displayNames = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name]));

    const engine = getServerGameEngine(match.game_code, match.engine_version, match.rule_version);
    if (!engine) {
      return reply({ error: "No server adapter is registered for this exact game and pinned version.", code: "ENGINE_NOT_REGISTERED" }, 409);
    }

    const { data: activity, error: activityError } = await admin.from("game_activities")
      .select("id,status,settings").eq("id", match.game_activity_id).maybeSingle();
    if (activityError) throw activityError;
    if (!activity || (match.status !== "completed" && activity.status !== "in_progress")) {
      return reply({ error: "The linked game activity is not available.", code: "ACTIVITY_NOT_ACTIVE" }, 409);
    }

    const revision = Number(match.state_revision);
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new Error("The stored match revision is invalid.");
    }
    const players = roster.map((p) => ({
      userId: p.user_id,
      displayName: displayNames.get(p.user_id) || "Kimeza member",
    }));
    const settings = isRecord(activity.settings) ? activity.settings : {};
    const context = {
      gameCode: match.game_code,
      engineVersion: match.engine_version,
      rulesVersion: match.rule_version,
      matchId: match.id,
      players,
      settings,
      randomSeed: "",
    };

    let state: unknown;
    if (revision === 0 && match.status === "open") {
      state = engine.createInitialState(context);
    } else {
      if (!isServerJsonValue(match.game_state)) {
        throw new Error("Stored game state is not JSON-safe.");
      }
      state = engine.restore(match.game_state as ServerJsonValue);
    }
    const view = engine.getViewForPlayer(state, { viewerUserId: actor.id, viewerRole: "player" });
    if (!isServerJsonValue(view)) throw new Error("The engine returned an invalid player view.");
    const result = match.game_result ?? engine.getResult(state);
    if (result !== null && !isServerJsonValue(result)) throw new Error("The stored game result is not JSON-safe.");

    return reply({
      match: {
        id: match.id,
        gameCode: match.game_code,
        status: match.status,
        stateRevision: revision,
        state: view,
        result: result as ServerJsonValue | null,
      },
    });
  } catch (error) {
    console.error("Server game-state read failed:", error);
    return reply({ error: "The server could not load this game state." }, 500);
  }
});
