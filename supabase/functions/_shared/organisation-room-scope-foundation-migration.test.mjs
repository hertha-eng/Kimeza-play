import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, "../../migrations/202612150005_organisation_room_scope_and_visits_foundation.sql"),
  "utf8",
);

test("new room scope fields preserve unscoped legacy rooms without inferred ownership", () => {
  assert.match(migration, /add column if not exists host_scope text/i);
  assert.match(migration, /host_entity_id uuid/i);
  assert.match(migration, /parent_club_id uuid references public\.clubs/i);
  assert.match(migration, /host_scope is null[\s\S]*?host_entity_id is null[\s\S]*?visitor_access_policy is null/i);
  assert.match(migration, /host_scope in \('buddy_group','club','zone','district'\)/i);
  assert.doesNotMatch(migration, /update public\.game_room_sessions[\s\S]*?set host_scope/i);
});

test("Buddy Group room scope requires a parent Club and other scopes cannot claim one", () => {
  assert.match(migration, /host_scope='buddy_group' and parent_club_id is not null/i);
  assert.match(migration, /host_scope<>'buddy_group' and parent_club_id is null/i);
  assert.match(migration, /parent_club_name_snapshot is not null/i);
});

test("visitor access requests are separate from active room membership", () => {
  assert.match(migration, /create table if not exists public\.game_room_access_requests/i);
  assert.match(migration, /status in \('pending','approved','rejected','cancelled'\)/i);
  assert.match(migration, /game_room_access_requests_one_pending_idx/i);
  assert.match(migration, /alter table public\.game_room_access_requests enable row level security/i);
  assert.match(migration, /revoke all on public\.game_room_access_requests from anon,authenticated/i);
});

test("visitor history stores immutable host and home organisation snapshots", () => {
  const visits = migration.match(/create table if not exists public\.game_room_visits[\s\S]*?\);/i)?.[0];
  assert.ok(visits);
  for (const field of [
    "visitor_user_id", "host_scope", "host_entity_id", "host_name_snapshot",
    "home_club_id", "home_club_name_snapshot", "home_zone_id",
    "home_zone_name_snapshot", "home_district_id", "home_district_name_snapshot",
    "admission_method", "approved_by", "started_at", "ended_at",
  ]) assert.match(visits, new RegExp("\\b" + field + "\\b", "i"));
  assert.match(migration, /alter table public\.game_room_visits enable row level security/i);
  assert.match(migration, /revoke all on public\.game_room_visits from anon,authenticated/i);
});

test("visitor points are attributed to canonical score rows rather than a second ledger", () => {
  assert.match(migration, /alter table public\.score_ledger[\s\S]*?add column if not exists visit_id uuid/i);
  assert.match(migration, /score_ledger_visit_idx/i);
  assert.match(migration, /does not create a second point balance/i);
});

test("each hierarchy level has its own approved capacity defaults and options", () => {
  assert.match(migration, /create table if not exists public\.platform_room_scope_capacity_policy/i);
  for (const scope of ["buddy_group", "club", "zone", "district"]) {
    assert.match(migration, new RegExp("\\('" + scope + "',"));
  }
  assert.match(migration, /'club',100,80,200,160/i);
  assert.match(migration, /'district',1000,800,2000,1600/i);
  assert.match(migration, /alter table public\.platform_room_scope_capacity_policy enable row level security/i);
  assert.match(migration, /revoke all on public\.platform_room_scope_capacity_policy from anon,authenticated/i);
});
