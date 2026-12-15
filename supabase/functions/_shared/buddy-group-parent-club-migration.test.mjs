import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, "../../migrations/202612150002_buddy_groups_parent_club.sql"),
  "utf8",
);

test("Buddy Groups require a real parent Club and migration refuses unresolved rows", () => {
  assert.match(migration, /add column if not exists club_id uuid/i);
  assert.match(migration, /where club_id is null[\s\S]*?raise exception/i);
  assert.match(migration, /alter column club_id set not null/i);
  assert.match(migration, /foreign key \(club_id\) references public\.clubs\(id\)/i);
  assert.match(migration, /on delete restrict/i);
});

test("Buddy Group creator must be an active parent-Club member and parent cannot change", () => {
  assert.match(migration, /new\.club_id is distinct from old\.club_id[\s\S]*?cannot be moved/i);
  assert.match(migration, /cm\.club_id=new\.club_id[\s\S]*?cm\.user_id=new\.created_by[\s\S]*?status='active'/i);
  assert.match(migration, /before insert or update of club_id, created_by[\s\S]*?on public\.buddy_groups/i);
});

test("invited and active Buddy Group members must belong to the exact parent Club", () => {
  assert.match(migration, /new\.status in \('invited','active'\)[\s\S]*?cm\.club_id=v_parent_club_id[\s\S]*?cm\.user_id=new\.user_id/i);
  assert.match(migration, /before insert or update of buddy_group_id, user_id, status[\s\S]*?on public\.buddy_group_members/i);
});

test("leaving or transferring out of the parent Club ends Buddy Group membership", () => {
  assert.match(migration, /after update of club_id,status or delete[\s\S]*?on public\.club_memberships/i);
  assert.match(migration, /set status='left'[\s\S]*?bg\.club_id=v_club_id[\s\S]*?bgm\.user_id=v_user_id[\s\S]*?bgm\.status in \('invited','active'\)/i);
});

test("active Buddy Group RLS helper also verifies active parent-Club membership", () => {
  const helper = migration.match(/create or replace function private\.is_active_buddy_group_member[\s\S]*?\$function\$;/i)?.[0];
  assert.ok(helper);
  assert.match(helper, /join public\.club_memberships cm/i);
  assert.match(helper, /cm\.club_id=bg\.club_id/i);
  assert.match(helper, /cm\.status='active'/i);
  assert.match(helper, /bgm\.status='active'/i);
});

test("parent-Club membership checks lock membership rows against concurrent transfers", () => {
  assert.match(migration, /cm\.status='active'[\s\S]*?for share/i);
  assert.match(migration, /select cm\.id[\s\S]*?into v_active_membership_id[\s\S]*?for share/i);
  assert.doesNotMatch(migration, /from public\.buddy_groups bg[\s\S]*?for key share/i);
});

test("creator is automatically a member and group visibility requires active group membership", () => {
  assert.match(migration, /after insert on public\.buddy_groups[\s\S]*?execute function private\.add_buddy_group_creator_as_member/i);
  assert.match(migration, /insert into public\.buddy_group_members\([\s\S]*?new\.created_by[\s\S]*?'active'/i);
  assert.match(migration, /create policy "Members can view own buddy groups"[\s\S]*?private\.is_active_buddy_group_member\(id/i);
  assert.match(migration, /create policy "Members can view own buddy group memberships"[\s\S]*?user_id=\(select auth\.uid\(\)\)[\s\S]*?private\.is_active_buddy_group_member/i);
});
