import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const policy = readFileSync(
  join(here, "../../migrations/202612140001_platform_room_capacity_policy.sql"),
  "utf8",
);
const enforcement = readFileSync(
  join(here, "../../migrations/202612150001_enforce_platform_room_capacity.sql"),
  "utf8",
);

test("room capacity policy is private by default and only admins can manage it", () => {
  assert.match(policy, /enable row level security/i);
  assert.match(policy, /revoke all on public\.platform_room_capacity_policy from anon, authenticated/i);
  assert.match(policy, /private\.is_platform_admin\(v_user\)/i);
  assert.match(policy, /revoke all on function public\.save_room_capacity_policy[\s\S]*?from public, anon/i);
  assert.match(policy, /grant execute on function public\.save_room_capacity_policy[\s\S]*?to authenticated/i);
});

test("capacity policy requires approved paired options and explicit safety ceilings", () => {
  assert.match(policy, /p_max_members_ceiling is null or p_max_active_players_ceiling is null/i);
  assert.match(policy, /approved capacity options must not contain duplicates/i);
  assert.match(policy, /default pair\) must also be an approved host option/i);
});

test("all seat-increasing membership changes serialize on the parent room row", () => {
  const trigger = enforcement.match(
    /create or replace function private\.enforce_game_room_member_capacity\([\s\S]*?\$function\$;/
  )?.[0];
  assert.ok(trigger, "membership capacity trigger function must exist");
  assert.match(trigger, /from public\.game_room_sessions[\s\S]*?for update/i);
  assert.match(trigger, /private\.require_valid_room_capacity_policy\(\)/i);
  assert.match(trigger, /from public\.game_room_members/i);
  assert.match(enforcement, /before insert or update of room_session_id, status, member_role[\s\S]*?on public\.game_room_members/i);
});

test("exits and watcher demotions remain possible when capacity policy is disabled", () => {
  const trigger = enforcement.match(
    /create or replace function private\.enforce_game_room_member_capacity\([\s\S]*?\$function\$;/
  )?.[0];
  assert.ok(trigger);
  assert.match(trigger, /if v_new_member <= v_old_member and v_new_player <= v_old_player then\s+return NEW/i);
});

test("room creation only accepts platform-approved capacity pairs", () => {
  const create = enforcement.match(
    /create or replace function private\.create_game_room_session_internal\([\s\S]*?\$function\$;/
  )?.[0];
  assert.ok(create);
  assert.match(create, /private\.require_valid_room_capacity_policy\(\)/i);
  assert.match(create, /jsonb_array_elements\(v_policy\.allowed_capacity_options\)/i);
  assert.match(create, /max_members, max_active_players/i);
});

test("policy updates cannot lower safety ceilings below existing room limits", () => {
  const guard = enforcement.match(
    /create or replace function private\.enforce_room_capacity_policy_ceiling\([\s\S]*?\$function\$;/
  )?.[0];
  assert.ok(guard, "existing-room ceiling guard must exist");
  assert.match(guard, /max\(max_members\)/i);
  assert.match(guard, /max\(max_active_players\)/i);
  assert.match(guard, /NEW\.max_members_ceiling < v_existing_max_members/i);
  assert.match(guard, /NEW\.max_active_players_ceiling < v_existing_max_players/i);
  assert.match(enforcement, /before update of is_active, max_members_ceiling, max_active_players_ceiling[\s\S]*?on public\.platform_room_capacity_policy/i);
});

test("all privileged capacity helpers pin search_path and restrict direct execution", () => {
  for (const name of [
    "private.require_valid_room_capacity_policy",
    "private.enforce_game_room_member_capacity",
    "private.create_game_room_session_internal",
    "private.enforce_room_capacity_policy_ceiling",
  ]) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(enforcement, new RegExp("create or replace function " + escaped + "[\\s\\S]*?security definer\\s+set search_path = ''", "i"));
  }
});
