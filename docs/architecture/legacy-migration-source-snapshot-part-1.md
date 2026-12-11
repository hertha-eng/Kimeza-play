# Archived pre-reconciliation migration sources

These files were present in the feature branch before the migration history was reconciled against Supabase. They are retained here for reference; they are not active Supabase CLI migrations. The original pre-archive copies are also available in Git history before the migration reconciliation commit.

## 202611030001_initial_schema.sql

````sql
-- Kimeza Play initial relational foundation
-- Sensitive writes are reserved for trusted server-side workflows.

create extension if not exists pgcrypto;
create schema if not exists private;

create type public.platform_role as enum ('member', 'platform_admin');
create type public.club_type as enum ('rotary', 'rotaract');
create type public.org_status as enum ('pending', 'approved', 'rejected', 'suspended');
create type public.membership_status as enum ('pending', 'active', 'transferred', 'dismissed', 'rejected');
create type public.match_status as enum ('draft', 'open', 'in_progress', 'completed', 'cancelled');
create type public.representation_scope as enum ('none', 'individual', 'buddy_group', 'club', 'zone', 'district');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  avatar_url text,
  platform_role public.platform_role not null default 'member',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.districts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  country_code text,
  status public.org_status not null default 'pending',
  created_at timestamptz not null default now()
);

create table public.zones (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id),
  name text not null,
  status public.org_status not null default 'pending',
  created_at timestamptz not null default now(),
  unique (district_id, name)
);

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.zones(id),
  name text not null,
  club_type public.club_type not null,
  status public.org_status not null default 'pending',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (zone_id, name)
);

-- Invitation hashes are isolated from the club directory and are not readable
-- by ordinary authenticated clients. Trusted functions will validate them.
create table public.club_invitation_codes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  code_hash text not null unique,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.club_memberships (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  user_id uuid not null references public.profiles(id),
  status public.membership_status not null default 'pending',
  joined_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  check (ended_at is null or joined_at is null or ended_at >= joined_at)
);
create unique index one_active_membership_per_user
  on public.club_memberships(user_id) where status = 'active';

create table public.membership_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  old_club_id uuid references public.clubs(id),
  new_club_id uuid references public.clubs(id),
  action text not null check (action in ('joined', 'transfer_requested', 'transferred', 'dismissed', 'membership_rejected')),
  initiated_by uuid references public.profiles(id),
  approved_by uuid references public.profiles(id),
  notes text,
  occurred_at timestamptz not null default now()
);

create table public.buddy_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references public.profiles(id),
  is_private boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.buddy_group_members (
  id uuid primary key default gen_random_uuid(),
  buddy_group_id uuid not null references public.buddy_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  status text not null default 'invited' check (status in ('invited', 'active', 'declined', 'left')),
  joined_at timestamptz,
  unique (buddy_group_id, user_id)
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  game_code text not null,
  status public.match_status not null default 'open',
  is_official boolean not null default false,
  created_by uuid not null references public.profiles(id),
  starts_at timestamptz,
  ended_at timestamptz,
  rule_version text not null default '1',
  created_at timestamptz not null default now()
);

create table public.match_participants (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  buddy_group_id uuid references public.buddy_groups(id),
  representation public.representation_scope not null default 'none',
  represented_entity_id uuid,
  representation_locked_at timestamptz,
  joined_at timestamptz not null default now(),
  unique (match_id, user_id)
);

create table public.score_ledger (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id),
  participant_id uuid references public.match_participants(id),
  player_id uuid not null references public.profiles(id),
  points integer not null,
  score_type text not null check (score_type in ('game', 'official_competition')),
  destination_scope public.representation_scope not null default 'none',
  destination_entity_id uuid,
  rule_version text not null,
  reverses_entry_id uuid references public.score_ledger(id),
  idempotency_key text not null unique,
  recorded_at timestamptz not null default now(),
  check (
    (destination_scope = 'none' and destination_entity_id is null)
    or (destination_scope <> 'none' and destination_entity_id is not null)
  )
);

create index memberships_user_status_idx on public.club_memberships(user_id, status);
create index memberships_club_status_idx on public.club_memberships(club_id, status);
create index matches_status_created_idx on public.matches(status, created_at desc);
create index score_ledger_player_idx on public.score_ledger(player_id, recorded_at desc);
create index score_ledger_destination_idx on public.score_ledger(destination_scope, destination_entity_id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Helper functions avoid recursive RLS policy evaluation between group tables.
create or replace function private.is_active_buddy_group_member(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.buddy_group_members bgm
    where bgm.buddy_group_id = p_group_id
      and bgm.user_id = p_user_id
      and bgm.status = 'active'
  );
$$;

create or replace function private.is_buddy_group_creator(p_group_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.buddy_groups bg
    where bg.id = p_group_id and bg.created_by = p_user_id
  );
$$;

revoke all on function private.is_active_buddy_group_member(uuid, uuid) from public;
revoke all on function private.is_buddy_group_creator(uuid, uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_active_buddy_group_member(uuid, uuid) to authenticated;
grant execute on function private.is_buddy_group_creator(uuid, uuid) to authenticated;

-- Enable RLS on every application table.
alter table public.profiles enable row level security;
alter table public.districts enable row level security;
alter table public.zones enable row level security;
alter table public.clubs enable row level security;
alter table public.club_invitation_codes enable row level security;
alter table public.club_memberships enable row level security;
alter table public.membership_history enable row level security;
alter table public.buddy_groups enable row level security;
alter table public.buddy_group_members enable row level security;
alter table public.matches enable row level security;
alter table public.match_participants enable row level security;
alter table public.score_ledger enable row level security;

create policy "Members can view own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

-- Remove broad table-level UPDATE, then allow only ordinary profile columns.
revoke update on table public.profiles from authenticated;
grant update (display_name, avatar_url, updated_at) on table public.profiles to authenticated;
create policy "Members can update own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Members can view approved districts"
  on public.districts for select to authenticated using (status = 'approved');
create policy "Members can view approved zones"
  on public.zones for select to authenticated using (status = 'approved');
create policy "Members can view approved clubs"
  on public.clubs for select to authenticated using (status = 'approved');

create policy "Members can view own memberships"
  on public.club_memberships for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members can view own membership history"
  on public.membership_history for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Members can view own buddy groups"
  on public.buddy_groups for select to authenticated
  using (
    created_by = (select auth.uid())
    or private.is_active_buddy_group_member(id, (select auth.uid()))
  );

create policy "Members can view own buddy group memberships"
  on public.buddy_group_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_buddy_group_creator(buddy_group_id, (select auth.uid()))
  );

create policy "Members can view open or joined matches"
  on public.matches for select to authenticated
  using (
    status = 'open'
    or created_by = (select auth.uid())
    or exists (
      select 1 from public.match_participants mp
      where mp.match_id = matches.id and mp.user_id = (select auth.uid())
    )
  );

create policy "Members can view own match participation"
  on public.match_participants for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Members can view own score ledger"
  on public.score_ledger for select to authenticated
  using (player_id = (select auth.uid()));

-- No client write policies are granted for invitations, organisation hierarchy,
-- membership history, match state, participants, or score records. Trusted,
-- audited server-side functions will implement those workflows.

````

## 202611240001_club_membership_onboarding_and_admins.sql

````sql
-- Club membership onboarding and scoped club administration.
create table public.club_admins (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  granted_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (club_id, user_id)
);
create index club_admins_user_club_idx on public.club_admins(user_id, club_id);
alter table public.club_admins enable row level security;

create or replace function private.is_platform_admin(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.platform_role = 'platform_admin');
$$;

create or replace function private.is_club_admin(p_club_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_platform_admin(p_user_id)
    or exists (select 1 from public.club_admins ca where ca.club_id = p_club_id and ca.user_id = p_user_id);
$$;

revoke all on function private.is_platform_admin(uuid) from public, anon;
revoke all on function private.is_club_admin(uuid, uuid) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_platform_admin(uuid) to authenticated;
grant execute on function private.is_club_admin(uuid, uuid) to authenticated;

create policy "Club admins can view their admin assignments"
on public.club_admins for select to authenticated
using (user_id = (select auth.uid()) or private.is_platform_admin((select auth.uid())));

create policy "Club admins can view club membership requests"
on public.club_memberships for select to authenticated
using (user_id = (select auth.uid()) or private.is_club_admin(club_id, (select auth.uid())));

create policy "Members can request approved club membership"
on public.club_memberships for insert to authenticated
with check (
  user_id = (select auth.uid()) and status = 'pending'
  and exists (select 1 from public.clubs c where c.id = club_id and c.status = 'approved')
  and not exists (
    select 1 from public.club_memberships existing
    where existing.user_id = (select auth.uid()) and existing.status in ('pending', 'active')
  )
);

create or replace function private.review_club_membership(p_membership_id uuid, p_approve boolean)
returns public.membership_status language plpgsql security definer set search_path = ''
as $$
declare v_membership public.club_memberships%rowtype; v_status public.membership_status;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_membership from public.club_memberships where id = p_membership_id for update;
  if not found then raise exception 'Membership request not found'; end if;
  if not private.is_club_admin(v_membership.club_id, auth.uid()) then
    raise exception 'You are not authorised to review requests for this club';
  end if;
  if v_membership.status <> 'pending' then raise exception 'Only pending requests can be reviewed'; end if;
  if p_approve and exists (
    select 1 from public.club_memberships other
    where other.user_id = v_membership.user_id and other.status = 'active' and other.id <> v_membership.id
  ) then raise exception 'This member already has an active club membership'; end if;
  v_status := case when p_approve then 'active'::public.membership_status else 'rejected'::public.membership_status end;
  update public.club_memberships set status = v_status,
    joined_at = case when p_approve then now() else null end, ended_at = null
  where id = p_membership_id;
  insert into public.membership_history(user_id, old_club_id, new_club_id, action, initiated_by, approved_by, notes)
  values (v_membership.user_id, null, v_membership.club_id,
    case when p_approve then 'joined' else 'membership_rejected' end,
    v_membership.user_id, auth.uid(),
    case when p_approve then 'Membership request approved' else 'Membership request rejected' end);
  return v_status;
end;
$$;
revoke all on function private.review_club_membership(uuid, boolean) from public, anon;
grant execute on function private.review_club_membership(uuid, boolean) to authenticated;

create or replace function public.review_club_membership(p_membership_id uuid, p_approve boolean)
returns public.membership_status language sql security invoker set search_path = ''
as $$ select private.review_club_membership(p_membership_id, p_approve); $$;
revoke all on function public.review_club_membership(uuid, boolean) from public, anon;
grant execute on function public.review_club_membership(uuid, boolean) to authenticated;

create or replace function private.grant_club_admin(p_club_id uuid, p_user_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not private.is_platform_admin(auth.uid()) then
    raise exception 'Only a platform administrator can appoint club administrators';
  end if;
  if not exists (select 1 from public.clubs c where c.id = p_club_id) then raise exception 'Club not found'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then raise exception 'User profile not found'; end if;
  insert into public.club_admins(club_id, user_id, granted_by)
  values (p_club_id, p_user_id, auth.uid())
  on conflict (club_id, user_id) do update set granted_by = excluded.granted_by
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.grant_club_admin(uuid, uuid) from public, anon;
grant execute on function private.grant_club_admin(uuid, uuid) to authenticated;

create or replace function public.appoint_club_admin(p_club_id uuid, p_user_id uuid)
returns uuid language sql security invoker set search_path = ''
as $$ select private.grant_club_admin(p_club_id, p_user_id); $$;
revoke all on function public.appoint_club_admin(uuid, uuid) from public, anon;
grant execute on function public.appoint_club_admin(uuid, uuid) to authenticated;

````

## 202611240002_secure_club_invitation_codes.sql

````sql
-- Secure club invitation code issuance and redemption.
create unique index if not exists one_pending_membership_per_user
  on public.club_memberships(user_id) where status = 'pending';

create or replace function private.create_club_invitation_code(p_club_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_code text;
begin
  if auth.uid() is null or not private.is_club_admin(p_club_id, auth.uid()) then
    raise exception 'Only an administrator of this club can create invitation codes';
  end if;
  if not exists (select 1 from public.clubs c where c.id = p_club_id and c.status = 'approved') then
    raise exception 'Only approved clubs can issue invitation codes';
  end if;
  v_code := upper(encode(gen_random_bytes(8), 'hex'));
  insert into public.club_invitation_codes(club_id, code_hash, created_by)
  values (p_club_id, encode(digest(v_code, 'sha256'), 'hex'), auth.uid());
  return v_code;
end;
$$;
revoke all on function private.create_club_invitation_code(uuid) from public, anon;
grant execute on function private.create_club_invitation_code(uuid) to authenticated;

create or replace function public.create_club_invitation_code(p_club_id uuid)
returns text language sql security invoker set search_path = ''
as $$ select private.create_club_invitation_code(p_club_id); $$;
revoke all on function public.create_club_invitation_code(uuid) from public, anon;
grant execute on function public.create_club_invitation_code(uuid) to authenticated;

create or replace function private.redeem_club_invitation_code(p_code text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_user_id uuid; v_club_id uuid; v_membership_id uuid; v_normalized text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then raise exception 'Sign in before redeeming an invitation'; end if;
  v_normalized := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', '', 'g'));
  if length(v_normalized) < 8 or length(v_normalized) > 64 then raise exception 'Enter a valid invitation code'; end if;
  select cic.club_id into v_club_id
  from public.club_invitation_codes cic
  join public.clubs c on c.id = cic.club_id
  where cic.code_hash = encode(digest(v_normalized, 'sha256'), 'hex')
    and cic.is_active = true and c.status = 'approved' limit 1;
  if v_club_id is null then raise exception 'Invitation code is invalid or inactive'; end if;
  if exists (select 1 from public.club_memberships m where m.user_id = v_user_id and m.status in ('pending','active')) then
    raise exception 'You already have a pending request or active club membership';
  end if;
  insert into public.club_memberships(club_id, user_id, status, joined_at)
  values (v_club_id, v_user_id, 'active', now()) returning id into v_membership_id;
  insert into public.membership_history(user_id, old_club_id, new_club_id, action, initiated_by, approved_by, notes)
  values (v_user_id, null, v_club_id, 'joined', v_user_id, null, 'Joined using a club invitation code');
  return v_membership_id;
end;
$$;
revoke all on function private.redeem_club_invitation_code(text) from public, anon;
grant execute on function private.redeem_club_invitation_code(text) to authenticated;

create or replace function public.redeem_club_invitation_code(p_code text)
returns uuid language sql security invoker set search_path = ''
as $$ select private.redeem_club_invitation_code(p_code); $$;
revoke all on function public.redeem_club_invitation_code(text) from public, anon;
grant execute on function public.redeem_club_invitation_code(text) to authenticated;

-- Restrict direct table operations to the minimum required by the client.
revoke all on table public.club_admins from anon, authenticated;
grant select on table public.club_admins to authenticated;
revoke insert, update, delete on table public.club_memberships from anon, authenticated;
grant select, insert on table public.club_memberships to authenticated;
revoke insert, update, delete on table public.clubs from anon, authenticated;
grant select on table public.clubs to authenticated;

````

## 202611240003_platform_admin_organization_approvals.sql

````sql
-- Platform administration: secure approval workflow and admin read access.
create policy "Platform admins can view all districts"
on public.districts for select to authenticated
using (private.is_platform_admin((select auth.uid())));

create policy "Platform admins can view all zones"
on public.zones for select to authenticated
using (private.is_platform_admin((select auth.uid())));

create policy "Platform admins can view all clubs"
on public.clubs for select to authenticated
using (private.is_platform_admin((select auth.uid())));

create policy "Platform admins can view member profiles"
on public.profiles for select to authenticated
using (id = (select auth.uid()) or private.is_platform_admin((select auth.uid())));

create or replace function private.review_organization(
  p_entity_type text, p_entity_id uuid, p_approve boolean
)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_status text; v_parent_status text;
begin
  if auth.uid() is null or not private.is_platform_admin(auth.uid()) then
    raise exception 'Only platform administrators can review organisations';
  end if;
  if p_entity_type = 'district' then
    update public.districts set status = case when p_approve then 'approved'::public.org_status else 'rejected'::public.org_status end
    where id = p_entity_id and status = 'pending' returning status::text into v_status;
  elsif p_entity_type = 'zone' then
    if p_approve then
      select d.status::text into v_parent_status from public.zones z join public.districts d on d.id=z.district_id where z.id=p_entity_id;
      if v_parent_status is distinct from 'approved' then raise exception 'Approve the parent district before approving this zone'; end if;
    end if;
    update public.zones set status = case when p_approve then 'approved'::public.org_status else 'rejected'::public.org_status end
    where id = p_entity_id and status = 'pending' returning status::text into v_status;
  elsif p_entity_type = 'club' then
    if p_approve then
      select z.status::text into v_parent_status from public.clubs c join public.zones z on z.id=c.zone_id where c.id=p_entity_id;
      if v_parent_status is distinct from 'approved' then raise exception 'Approve the parent zone before approving this club'; end if;
    end if;
    update public.clubs set status = case when p_approve then 'approved'::public.org_status else 'rejected'::public.org_status end
    where id = p_entity_id and status = 'pending' returning status::text into v_status;
  else
    raise exception 'Unsupported organisation type';
  end if;
  if v_status is null then raise exception 'Pending organisation not found'; end if;
  return v_status;
end;
$$;
revoke all on function private.review_organization(text, uuid, boolean) from public, anon;
grant execute on function private.review_organization(text, uuid, boolean) to authenticated;

create or replace function public.review_organization(
  p_entity_type text, p_entity_id uuid, p_approve boolean
)
returns text language sql security invoker set search_path = ''
as $$ select private.review_organization(p_entity_type, p_entity_id, p_approve); $$;
revoke all on function public.review_organization(text, uuid, boolean) from public, anon;
grant execute on function public.review_organization(text, uuid, boolean) to authenticated;

````

## 20261124100000_fix_club_membership_policy_recursion.sql

````sql
-- Avoid recursive RLS evaluation when checking whether a member already
-- has a pending or active club membership.
create or replace function private.user_has_open_club_membership(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.club_memberships cm
    where cm.user_id = p_user_id
      and cm.status in ('pending'::public.membership_status, 'active'::public.membership_status)
  );
$function$;

revoke all on function private.user_has_open_club_membership(uuid) from public, anon;
grant execute on function private.user_has_open_club_membership(uuid) to authenticated;

drop policy if exists "Members can request approved club membership" on public.club_memberships;

create policy "Members can request approved club membership"
on public.club_memberships
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and status = 'pending'::public.membership_status
  and exists (
    select 1
    from public.clubs c
    where c.id = club_memberships.club_id
      and c.status = 'approved'::public.org_status
  )
  and not private.user_has_open_club_membership((select auth.uid()))
);

````

## 20261124120000_word_chain_rooms_and_turns.sql

````sql
-- Word Chain room and turn engine
alter table public.matches
  add column if not exists room_code text,
  add column if not exists game_state jsonb not null default '{}'::jsonb,
  add column if not exists max_players integer not null default 2,
  add column if not exists turn_duration_seconds integer not null default 30;

create unique index if not exists matches_room_code_unique on public.matches(room_code) where room_code is not null;

create or replace function private.word_chain_room_payload(p_match_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('id',m.id,'title',m.title,'game_code',m.game_code,'status',m.status,
    'room_code',m.room_code,'max_players',m.max_players,'turn_duration_seconds',m.turn_duration_seconds,
    'game_state',m.game_state,'players',coalesce((select jsonb_agg(jsonb_build_object(
      'user_id',mp.user_id,'display_name',p.display_name,'joined_at',mp.joined_at) order by mp.joined_at)
      from public.match_participants mp join public.profiles p on p.id=mp.user_id where mp.match_id=m.id),'[]'::jsonb))
  from public.matches m where m.id=p_match_id and exists(
    select 1 from public.match_participants mine where mine.match_id=m.id and mine.user_id=auth.uid())
$$;

create or replace function public.create_word_chain_room(p_title text default 'Word Chain',p_turn_seconds integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid:=auth.uid(); v_match public.matches%rowtype; v_code text;
begin
 if v_user is null then raise exception 'Please sign in to create a room.'; end if;
 if not exists(select 1 from public.club_memberships cm where cm.user_id=v_user and cm.status='active') then raise exception 'An active club membership is required to play Kimeza games.'; end if;
 if p_turn_seconds not between 10 and 120 then raise exception 'Turn timer must be between 10 and 120 seconds.'; end if;
 loop v_code:=upper(substr(encode(gen_random_bytes(6),'hex'),1,6)); exit when not exists(select 1 from public.matches where room_code=v_code); end loop;
 insert into public.matches(title,game_code,status,is_official,created_by,room_code,max_players,turn_duration_seconds,game_state)
 values(left(coalesce(nullif(trim(p_title),''),'Word Chain'),60),'word_chain','open',false,v_user,v_code,2,p_turn_seconds,
 jsonb_build_object('words','[]'::jsonb,'current_turn_user_id',v_user,'turn_number',1,'started',false)) returning * into v_match;
 insert into public.match_participants(match_id,user_id,representation) values(v_match.id,v_user,'none');
 return private.word_chain_room_payload(v_match.id);
end $$;

create or replace function public.join_word_chain_room(p_room_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid:=auth.uid(); v_match public.matches%rowtype;
begin
 if v_user is null then raise exception 'Please sign in to join a room.'; end if;
 if not exists(select 1 from public.club_memberships cm where cm.user_id=v_user and cm.status='active') then raise exception 'An active club membership is required to play Kimeza games.'; end if;
 select * into v_match from public.matches where room_code=upper(trim(p_room_code)) and game_code='word_chain' for update;
 if not found then raise exception 'That room code was not found.'; end if;
 if v_match.status not in ('open','in_progress') then raise exception 'This room is no longer accepting players.'; end if;
 if exists(select 1 from public.match_participants where match_id=v_match.id and user_id=v_user) then return private.word_chain_room_payload(v_match.id); end if;
 if (select count(*) from public.match_participants where match_id=v_match.id)>=v_match.max_players then raise exception 'This room is full.'; end if;
 insert into public.match_participants(match_id,user_id,representation) values(v_match.id,v_user,'none');
 return private.word_chain_room_payload(v_match.id);
end $$;

create or replace function public.start_word_chain_room(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_first uuid;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Room not found.'; end if;
 if v_match.created_by<>auth.uid() then raise exception 'Only the room creator can start this game.'; end if;
 if v_match.status<>'open' then raise exception 'This game has already started.'; end if;
 if (select count(*) from public.match_participants where match_id=p_match_id)<>2 then raise exception 'Two players must join before the game can start.'; end if;
 select user_id into v_first from public.match_participants where match_id=p_match_id order by joined_at limit 1;
 update public.matches set status='in_progress',starts_at=now(),
 game_state=game_state||jsonb_build_object('started',true,'current_turn_user_id',v_first,'turn_deadline',now()+make_interval(secs=>turn_duration_seconds)) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.submit_word_chain_word(p_match_id uuid,p_word text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_word text; v_words jsonb; v_last text; v_next uuid; v_players uuid[];
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then raise exception 'It is not your turn yet.'; end if;
 if (v_match.game_state->>'turn_deadline')::timestamptz<now() then raise exception 'Your turn time has expired.'; end if;
 v_word:=lower(trim(coalesce(p_word,'')));
 if v_word !~ '^[a-z]{2,24}$' then raise exception 'Enter one word using 2 to 24 letters.'; end if;
 if exists(select 1 from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'word'=v_word) then raise exception 'That word has already been used.'; end if;
 v_words:=coalesce(v_match.game_state->'words','[]'::jsonb);
 if jsonb_array_length(v_words)>0 then
 select e->>'word' into v_last from jsonb_array_elements(v_words) e order by (e->>'turn')::integer desc limit 1;
 if right(v_last,1)<>left(v_word,1) then raise exception 'Your word must start with the last letter of %.',v_last; end if; end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=auth.uid() then v_players[2] else v_players[1] end;
 v_words:=v_words||jsonb_build_array(jsonb_build_object('word',v_word,'user_id',auth.uid(),'turn',jsonb_array_length(v_words)+1,'played_at',now()));
 update public.matches set game_state=game_state||jsonb_build_object('words',v_words,'current_turn_user_id',v_next,
 'turn_number',jsonb_array_length(v_words)+1,'turn_deadline',now()+make_interval(secs=>turn_duration_seconds)) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.get_word_chain_room(p_match_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
 select private.word_chain_room_payload(p_match_id)
$$;

revoke all on function public.create_word_chain_room(text,integer) from public;
revoke all on function public.join_word_chain_room(text) from public;
revoke all on function public.start_word_chain_room(uuid) from public;
revoke all on function public.submit_word_chain_word(uuid,text) from public;
revoke all on function public.get_word_chain_room(uuid) from public;
grant execute on function public.create_word_chain_room(text,integer) to authenticated;
grant execute on function public.join_word_chain_room(text) to authenticated;
grant execute on function public.start_word_chain_room(uuid) to authenticated;
grant execute on function public.submit_word_chain_word(uuid,text) to authenticated;
grant execute on function public.get_word_chain_room(uuid) to authenticated;

````

## 20261124123000_harden_word_chain_rpc_access_and_timeout.sql

````sql
revoke execute on function public.create_word_chain_room(text,integer) from anon, public;
revoke execute on function public.join_word_chain_room(text) from anon, public;
revoke execute on function public.start_word_chain_room(uuid) from anon, public;
revoke execute on function public.submit_word_chain_word(uuid,text) from anon, public;
revoke execute on function public.get_word_chain_room(uuid) from anon, public;
revoke execute on function public.expire_word_chain_turn(uuid) from anon, public;

create or replace function public.expire_word_chain_turn(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_loser uuid; v_winner uuid; v_participant public.match_participants%rowtype;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then
   raise exception 'Only players in this room can complete the match.';
 end if;
 if v_match.status='completed' then return private.word_chain_room_payload(p_match_id); end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'turn_deadline')::timestamptz > now() then raise exception 'The current turn has not expired.'; end if;
 v_loser:=(v_match.game_state->>'current_turn_user_id')::uuid;
 select user_id into v_winner from public.match_participants where match_id=p_match_id and user_id<>v_loser limit 1;
 if v_winner is null then raise exception 'The opponent could not be identified.'; end if;
 update public.matches set status='completed',ended_at=now(),
 game_state=game_state||jsonb_build_object('winner_user_id',v_winner,'loser_user_id',v_loser,'end_reason','turn_timeout','completed_at',now())
 where id=p_match_id;
 for v_participant in select * from public.match_participants where match_id=p_match_id loop
   insert into public.score_ledger(match_id,participant_id,player_id,points,score_type,destination_scope,destination_entity_id,rule_version,idempotency_key)
   values(p_match_id,v_participant.id,v_participant.user_id,
     case when v_participant.user_id=v_winner then 3 else 0 end,
     'word_chain_match','none',null,v_match.rule_version,
     'word-chain:'||p_match_id::text||':'||v_participant.user_id::text)
   on conflict(idempotency_key) do nothing;
 end loop;
 return private.word_chain_room_payload(p_match_id);
end $$;
revoke execute on function public.expire_word_chain_turn(uuid) from anon, public;
grant execute on function public.expire_word_chain_turn(uuid) to authenticated;
````

## 20261124140000_word_chain_timing_dictionary_and_match_lengths.sql

````sql
-- Word Chain timed rounds, dictionary cache and configurable match length
alter table public.matches
  add column if not exists match_duration_seconds integer not null default 300;

create table if not exists public.word_chain_dictionary (
  word text primary key,
  verified_at timestamptz not null default now(),
  source text not null default 'dictionaryapi.dev'
);
alter table public.word_chain_dictionary enable row level security;
revoke all on public.word_chain_dictionary from anon, authenticated;

create or replace function public.create_word_chain_room(
  p_title text default 'Word Chain',
  p_turn_seconds integer default 10,
  p_match_seconds integer default 300
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid:=auth.uid(); v_match public.matches%rowtype; v_code text;
begin
 if v_user is null then raise exception 'Please sign in to create a room.'; end if;
 if not exists(select 1 from public.club_memberships cm where cm.user_id=v_user and cm.status='active') then raise exception 'An active club membership is required to play Kimeza games.'; end if;
 if p_turn_seconds <> 10 then raise exception 'Word Chain uses a 10-second turn.'; end if;
 if p_match_seconds not in (120,180,300,600,900) then raise exception 'Choose a match length of 2, 3, 5, 10 or 15 minutes.'; end if;
 loop v_code:=upper(substr(encode(gen_random_bytes(6),'hex'),1,6)); exit when not exists(select 1 from public.matches where room_code=v_code); end loop;
 insert into public.matches(title,game_code,status,is_official,created_by,room_code,max_players,turn_duration_seconds,match_duration_seconds,game_state)
 values(left(coalesce(nullif(trim(p_title),''),'Word Chain'),60),'word_chain','open',false,v_user,v_code,2,10,p_match_seconds,
 jsonb_build_object('words','[]'::jsonb,'current_turn_user_id',v_user,'turn_number',1,'started',false)) returning * into v_match;
 insert into public.match_participants(match_id,user_id,representation) values(v_match.id,v_user,'none');
 return private.word_chain_room_payload(v_match.id);
end $$;

create or replace function public.start_word_chain_room(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_first uuid; v_now timestamptz:=clock_timestamp();
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Room not found.'; end if;
 if v_match.created_by<>auth.uid() then raise exception 'Only the room creator can start this game.'; end if;
 if v_match.status<>'open' then raise exception 'This game has already started.'; end if;
 if (select count(*) from public.match_participants where match_id=p_match_id)<>2 then raise exception 'Two players must join before the game can start.'; end if;
 select user_id into v_first from public.match_participants where match_id=p_match_id order by joined_at limit 1;
 update public.matches set status='in_progress',starts_at=v_now,
 game_state=game_state||jsonb_build_object('started',true,'current_turn_user_id',v_first,
 'match_deadline',v_now+make_interval(secs=>match_duration_seconds),
 'turn_started_at',v_now,'typing_deadline',v_now+interval '3 seconds',
 'turn_deadline',v_now+interval '10 seconds','typing_started_by_user',false,
 'missed_turns',jsonb_build_object())
 where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.begin_word_chain_turn(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found or v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then raise exception 'It is not your turn.'; end if;
 if clock_timestamp()>(v_match.game_state->>'typing_deadline')::timestamptz then raise exception 'You needed to start typing within 3 seconds.'; end if;
 update public.matches set game_state=game_state||jsonb_build_object('typing_started_by_user',true) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.submit_word_chain_word(p_match_id uuid,p_word text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_word text; v_words jsonb; v_last text; v_next uuid; v_players uuid[]; v_now timestamptz:=clock_timestamp(); v_started timestamptz;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz<=v_now then raise exception 'The match time has ended.'; end if;
 if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then raise exception 'It is not your turn yet.'; end if;
 if (v_match.game_state->>'turn_deadline')::timestamptz<v_now then raise exception 'Your 10-second turn has expired.'; end if;
 if coalesce((v_match.game_state->>'typing_started_by_user')::boolean,false)=false then raise exception 'Start typing within the first 3 seconds.'; end if;
 v_word:=lower(trim(coalesce(p_word,'')));
 if v_word !~ '^[a-z]{2,24}$' then raise exception 'Enter one English word using 2 to 24 letters.'; end if;
 if not exists(select 1 from public.word_chain_dictionary d where d.word=v_word) then raise exception 'That word has not been verified in the English dictionary.'; end if;
 v_words:=coalesce(v_match.game_state->'words','[]'::jsonb);
 if exists(select 1 from jsonb_array_elements(v_words) e where e->>'word'=v_word) then raise exception 'That word has already been used.'; end if;
 if jsonb_array_length(v_words)>0 then
   select e->>'word' into v_last from jsonb_array_elements(v_words) e order by (e->>'turn')::integer desc limit 1;
   if right(v_last,1)<>left(v_word,1) then raise exception 'Your word must start with the last letter of %.',v_last; end if;
 end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=auth.uid() then v_players[2] else v_players[1] end;
 v_started:=(v_match.game_state->>'turn_started_at')::timestamptz;
 v_words:=v_words||jsonb_build_array(jsonb_build_object('word',v_word,'user_id',auth.uid(),
 'turn',jsonb_array_length(v_words)+1,'played_at',v_now,'response_ms',greatest(0,(extract(epoch from (v_now-v_started))*1000)::integer)));
 update public.matches set game_state=game_state||jsonb_build_object('words',v_words,'current_turn_user_id',v_next,
 'turn_number',jsonb_array_length(v_words)+1,'turn_started_at',v_now,
 'typing_deadline',v_now+interval '3 seconds','turn_deadline',least(v_now+interval '10 seconds',(v_match.game_state->>'match_deadline')::timestamptz),
 'typing_started_by_user',false) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.expire_word_chain_turn(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_next uuid; v_players uuid[]; v_now timestamptz:=clock_timestamp(); v_missed jsonb;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then raise exception 'Only players in this room can advance its turn.'; end if;
 if v_match.status='completed' then return private.word_chain_room_payload(p_match_id); end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'turn_deadline')::timestamptz>v_now and (v_match.game_state->>'match_deadline')::timestamptz>v_now then raise exception 'The current turn has not expired.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz<=v_now then return public.finish_word_chain_match(p_match_id); end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=(v_match.game_state->>'current_turn_user_id')::uuid then v_players[2] else v_players[1] end;
 v_missed:=coalesce(v_match.game_state->'missed_turns','{}'::jsonb);
 v_missed:=jsonb_set(v_missed,array[(v_match.game_state->>'current_turn_user_id')],to_jsonb(coalesce((v_missed->>(v_match.game_state->>'current_turn_user_id'))::integer,0)+1),true);
 update public.matches set game_state=game_state||jsonb_build_object('current_turn_user_id',v_next,'turn_started_at',v_now,
 'typing_deadline',v_now+interval '3 seconds','turn_deadline',least(v_now+interval '10 seconds',(v_match.game_state->>'match_deadline')::timestamptz),
 'typing_started_by_user',false,'missed_turns',v_missed) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.finish_word_chain_match(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_p public.match_participants%rowtype; v_a uuid; v_b uuid; v_count_a integer; v_count_b integer; v_winner uuid;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then raise exception 'Only players in this room can finish the match.'; end if;
 if v_match.status='completed' then return private.word_chain_room_payload(p_match_id); end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz>clock_timestamp() then raise exception 'The match timer has not ended.'; end if;
 select user_id into v_a from public.match_participants where match_id=p_match_id order by joined_at limit 1;
 select user_id into v_b from public.match_participants where match_id=p_match_id and user_id<>v_a limit 1;
 select count(*) into v_count_a from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'user_id'=v_a::text;
 select count(*) into v_count_b from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'user_id'=v_b::text;
 v_winner:=case when v_count_a>v_count_b then v_a when v_count_b>v_count_a then v_b else null end;
 update public.matches set status='completed',ended_at=clock_timestamp(),
 game_state=game_state||jsonb_build_object('winner_user_id',v_winner,'end_reason','time_limit','completed_at',clock_timestamp(),
 'final_counts',jsonb_build_object(v_a::text,v_count_a,v_b::text,v_count_b)) where id=p_match_id;
 for v_p in select * from public.match_participants where match_id=p_match_id loop
   insert into public.score_ledger(match_id,participant_id,player_id,points,score_type,destination_scope,destination_entity_id,rule_version,idempotency_key)
   values(p_match_id,v_p.id,v_p.user_id,case when v_winner is null then 1 when v_p.user_id=v_winner then 3 else 0 end,
   'word_chain_match','none',null,v_match.rule_version,'word-chain:'||p_match_id::text||':'||v_p.user_id::text)
   on conflict(idempotency_key) do nothing;
 end loop;
 return private.word_chain_room_payload(p_match_id);
end $$;

create or replace function public.pass_word_chain_turn(p_match_id uuid,p_reason text default 'timeout')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_players uuid[]; v_next uuid; v_now timestamptz:=clock_timestamp(); v_missed jsonb;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found or v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then raise exception 'Only players in this room can pass a turn.'; end if;
 if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then raise exception 'Only the active player can pass this turn.'; end if;
 if p_reason='timeout' and (v_match.game_state->>'turn_deadline')::timestamptz>v_now then raise exception 'The turn has not expired.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz<=v_now then return public.finish_word_chain_match(p_match_id); end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=auth.uid() then v_players[2] else v_players[1] end;
 v_missed:=coalesce(v_match.game_state->'missed_turns','{}'::jsonb);
 v_missed:=jsonb_set(v_missed,array[auth.uid()::text],to_jsonb(coalesce((v_missed->>auth.uid()::text)::integer,0)+1),true);
 update public.matches set game_state=game_state||jsonb_build_object('current_turn_user_id',v_next,'turn_started_at',v_now,
 'typing_deadline',v_now+interval '3 seconds','turn_deadline',least(v_now+interval '10 seconds',(v_match.game_state->>'match_deadline')::timestamptz),
 'typing_started_by_user',false,'missed_turns',v_missed,'last_turn_result',p_reason) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

revoke all on function public.create_word_chain_room(text,integer,integer) from public,anon;
revoke all on function public.start_word_chain_room(uuid) from public,anon;
revoke all on function public.begin_word_chain_turn(uuid) from public,anon;
revoke all on function public.submit_word_chain_word(uuid,text) from public,anon;
revoke all on function public.expire_word_chain_turn(uuid) from public,anon;
revoke all on function public.finish_word_chain_match(uuid) from public,anon;
revoke all on function public.pass_word_chain_turn(uuid,text) from public,anon;
grant execute on function public.create_word_chain_room(text,integer,integer) to authenticated;
grant execute on function public.start_word_chain_room(uuid) to authenticated;
grant execute on function public.begin_word_chain_turn(uuid) to authenticated;
grant execute on function public.submit_word_chain_word(uuid,text) to authenticated;
grant execute on function public.expire_word_chain_turn(uuid) to authenticated;
grant execute on function public.finish_word_chain_match(uuid) to authenticated;
grant execute on function public.pass_word_chain_turn(uuid,text) to authenticated;

````

