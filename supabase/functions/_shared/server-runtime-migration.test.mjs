import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, "../../migrations/20261214175551_server_authoritative_game_runtime.sql"),
  "utf8",
);

test("pins generic matches to an engine and monotonic state revision", () => {
  assert.match(migration, /add column if not exists state_revision bigint not null default 0/i);
  assert.match(migration, /add column if not exists engine_version text/i);
  assert.match(migration, /check \(state_revision >= 0\)/i);
});

test("stores append-only events with per-match revision and request uniqueness", () => {
  assert.match(migration, /unique \(match_id, state_revision\)/i);
  assert.match(migration, /unique \(match_id, request_id\)/i);
  assert.match(migration, /before update or delete on private\.game_action_events/i);
  assert.match(migration, /Game action events are append-only/i);
});

test("serializes actions, checks idempotency and rejects stale revisions", () => {
  const commitFunction = migration.match(
    /create or replace function public\.commit_server_game_action\([\s\S]*?\$function\$;/
  )?.[0];
  assert.ok(commitFunction, "commit RPC definition must exist");

  const lock = commitFunction.indexOf("where id = p_match_id\n   for update");
  const retry = commitFunction.indexOf("from private.game_action_events");
  const revision = commitFunction.indexOf("STALE_STATE_REVISION");
  assert.ok(lock >= 0 && retry > lock && revision > retry);
  assert.match(commitFunction, /request_id = p_request_id/i);
});

test("keeps Word Chain outside the generic runtime and requires a launched activity", () => {
  assert.match(migration, /v_match\.game_code = 'word_chain' or v_match\.game_activity_id is null/i);
  assert.match(migration, /ga\.status = 'in_progress'/i);
});

test("derives score type and destination from the locked match participant", () => {
  assert.match(migration, /case when v_match\.is_official then 'official_competition' else 'game' end/i);
  assert.match(migration, /v_participant\.representation/i);
  assert.match(migration, /v_participant\.represented_entity_id/i);
  assert.match(migration, /mp\.representation_locked_at is not null/i);
  assert.doesNotMatch(migration, /p_destination_scope|p_destination_entity_id/i);
});

test("restricts the atomic commit RPC to service_role", () => {
  assert.match(migration, /revoke all on function public\.commit_server_game_action\([\s\S]*?\) from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.commit_server_game_action\([\s\S]*?\) to service_role/i);
  assert.match(migration, /security definer\s+set search_path = ''/i);
});

test("pins engine versions at activity creation and match launch", () => {
  assert.match(migration, /alter table public\.game_activity_game_configs[\s\S]*?add column if not exists engine_version text/i);
  assert.match(migration, /private\.pin_game_activity_engine_version/i);
  assert.match(migration, /private\.pin_match_engine_version/i);
  assert.match(migration, /Pinned match engine and rules versions are immutable/i);
});

test("requires a complete score award for every player at match completion", () => {
  assert.match(migration, /v_award_count <> v_participant_count/i);
  assert.match(migration, /A terminal score award is required for every match participant/i);
  assert.match(migration, /jsonb_typeof\(v_award->'points'\) is distinct from 'number'/i);
});

test("keeps server randomness private and exposes seed retrieval only to service_role", () => {
  assert.match(migration, /create table if not exists private\.game_runtime_secrets/i);
  assert.match(migration, /after insert on public\.matches[\s\S]*?execute function private\.create_game_runtime_secret/i);
  assert.match(migration, /grant execute on function public\.get_server_game_random_seed\(uuid\) to service_role/i);
  assert.match(migration, /revoke all on function public\.get_server_game_random_seed\(uuid\) from public, anon, authenticated/i);
});

test("rejects terminal winners who are not match participants", () => {
  assert.match(migration, /A win result must identify at least one winner/i);
  assert.match(migration, /A winner may only appear once in the result/i);
  assert.match(migration, /A result winner must be a participant in this match/i);
  assert.match(migration, /jsonb_array_elements_text\(p_result->'winnerUserIds'\)/i);
});

test("uses separate insert and update triggers to pin activity engine versions", () => {
  assert.match(migration, /before insert on public\.game_activities/i);
  assert.match(migration, /before update of engine_version on public\.game_activities/i);
  assert.doesNotMatch(migration, /before insert or update of engine_version on public\.game_activities/i);
});

test("completes every activity participant when a generic match ends", () => {
  assert.match(migration, /update public\.game_activity_participants[\s\S]*?set status = 'completed'[\s\S]*?where activity_id = v_match\.game_activity_id/i);
  assert.match(migration, /update public\.game_activities[\s\S]*?set status = 'completed'/i);
});

test("provides a service-role-only lookup for committed request retries", () => {
  assert.match(migration, /create or replace function public\.get_server_game_action_response/i);
  assert.match(migration, /where e\.match_id = p_match_id[\s\S]*?and e\.request_id = p_request_id/i);
  assert.match(migration, /grant execute on function public\.get_server_game_action_response\(uuid, uuid, uuid\)[\s\S]*?to service_role/i);
  assert.match(migration, /revoke all on function public\.get_server_game_action_response\(uuid, uuid, uuid\)[\s\S]*?from public, anon, authenticated/i);
});


test("commits terminal scores, match completion and activity completion in one atomic RPC", () => {
  const commitStart = migration.indexOf("create or replace function public.commit_server_game_action(");
  const commitEnd = migration.indexOf("$function$;", commitStart);
  const commitFunction = commitStart >= 0 && commitEnd > commitStart
    ? migration.slice(commitStart, commitEnd + "$function$;".length)
    : null;
  assert.ok(commitFunction, "commit RPC definition must exist");

  const awards = commitFunction.indexOf("insert into public.score_ledger");
  const matchComplete = commitFunction.indexOf("update public.matches");
  const participantsComplete = commitFunction.indexOf("update public.game_activity_participants");
  const activityComplete = commitFunction.indexOf("update public.game_activities");
  assert.ok(awards >= 0);
  assert.ok(matchComplete > awards);
  assert.ok(participantsComplete > matchComplete);
  assert.ok(activityComplete > participantsComplete);
  assert.ok(commitFunction.includes("set game_state = p_next_state"));
  assert.ok(commitFunction.includes("status = v_new_status"));
  assert.ok(commitFunction.includes("set status = 'completed'"));
  assert.ok(commitFunction.includes("completed_at"));
  assert.match(commitFunction, /v_award_count <> v_participant_count/);
  assert.ok(commitFunction.includes("v_award_user = any(v_awarded_users)"));
});

test("persists a deterministic one-based player order for generic match rosters", () => {
  assert.match(migration, /add column if not exists player_order integer/i);
  assert.match(migration, /match_participants_match_player_order_unique/i);
  assert.match(migration, /player_order is null or player_order > 0/i);
});
