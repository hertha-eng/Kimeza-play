-- Enforce platform-approved room capacity at the database membership boundary.
-- Existing rooms are grandfathered at no less than their current occupancy.
-- New rooms require an active platform policy and an approved capacity pair.

alter table public.game_room_sessions
  add column if not exists max_members integer,
  add column if not exists max_active_players integer;

with room_occupancy as (
  select r.id,
         count(m.id) filter (where m.status = 'active')::integer as active_members,
         count(m.id) filter (
           where m.status = 'active' and m.member_role = 'player'
         )::integer as active_players
  from public.game_room_sessions r
  left join public.game_room_members m on m.room_session_id = r.id
  group by r.id
)
update public.game_room_sessions r
set max_members = coalesce(r.max_members, greatest(100, o.active_members)),
    max_active_players = coalesce(r.max_active_players, greatest(100, o.active_players))
from room_occupancy o
where o.id = r.id;

alter table public.game_room_sessions
  alter column max_members set not null,
  alter column max_active_players set not null;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.game_room_sessions'::regclass
      and conname = 'game_room_sessions_capacity_positive'
  ) then
    alter table public.game_room_sessions
      add constraint game_room_sessions_capacity_positive
      check (max_members > 0 and max_active_players > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.game_room_sessions'::regclass
      and conname = 'game_room_sessions_player_capacity_within_members'
  ) then
    alter table public.game_room_sessions
      add constraint game_room_sessions_player_capacity_within_members
      check (max_active_players <= max_members);
  end if;
end;
$constraints$;

comment on column public.game_room_sessions.max_members is
  'Locked total active-member capacity for this room, including players and watchers.';
comment on column public.game_room_sessions.max_active_players is
  'Locked active-player capacity for this room; independent of game-specific match limits.';

-- Shared policy validator. It locks the singleton row so an administrator
-- cannot change the policy halfway through a room creation or admission.
create or replace function private.require_valid_room_capacity_policy()
returns public.platform_room_capacity_policy
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_policy public.platform_room_capacity_policy%rowtype;
  v_option jsonb;
  v_has_default boolean := false;
  v_members numeric;
  v_players numeric;
begin
  select * into v_policy
  from public.platform_room_capacity_policy
  where singleton = true
  for share;

  if not found
     or v_policy.is_active is distinct from true
     or v_policy.default_max_members is null
     or v_policy.default_max_active_players is null
     or v_policy.default_max_members < 1
     or v_policy.default_max_active_players < 1
     or v_policy.default_max_active_players > v_policy.default_max_members
     or v_policy.max_members_ceiling is null
     or v_policy.max_active_players_ceiling is null
     or v_policy.max_members_ceiling < v_policy.default_max_members
     or v_policy.max_active_players_ceiling < v_policy.default_max_active_players
     or v_policy.max_active_players_ceiling > v_policy.max_members_ceiling
     or jsonb_typeof(v_policy.allowed_capacity_options) is distinct from 'array' then
    raise exception 'Room capacity is not configured by a platform administrator. Room creation and new admissions are temporarily unavailable.';
  end if;

  if jsonb_array_length(v_policy.allowed_capacity_options) = 0 then
    raise exception 'Room capacity is not configured by a platform administrator. Room creation and new admissions are temporarily unavailable.';
  end if;

  for v_option in
    select value from jsonb_array_elements(v_policy.allowed_capacity_options)
  loop
    if jsonb_typeof(v_option) is distinct from 'object'
       or coalesce(v_option->>'max_members', '') !~ '^[1-9][0-9]*$'
       or coalesce(v_option->>'max_active_players', '') !~ '^[1-9][0-9]*$' then
      raise exception 'The platform room capacity policy contains an invalid option. Contact a platform administrator.';
    end if;

    v_members := (v_option->>'max_members')::numeric;
    v_players := (v_option->>'max_active_players')::numeric;

    if v_members > 2147483647
       or v_players > 2147483647
       or v_players > v_members
       or v_members > v_policy.max_members_ceiling
       or v_players > v_policy.max_active_players_ceiling then
      raise exception 'The platform room capacity policy contains an option outside its approved limits.';
    end if;

    if v_members = v_policy.default_max_members
       and v_players = v_policy.default_max_active_players then
      v_has_default := true;
    end if;
  end loop;

  if not v_has_default then
    raise exception 'The platform default room capacity must also be an approved option.';
  end if;

  return v_policy;
end;
$function$;

revoke all on function private.require_valid_room_capacity_policy()
  from public, anon, authenticated;

-- Final enforcement boundary for all membership activation and role-promotion
-- paths, including legacy RPCs and invitation acceptance. The parent room row
-- serializes concurrent admissions before the occupancy count is evaluated.
create or replace function private.enforce_game_room_member_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_room public.game_room_sessions%rowtype;
  v_policy public.platform_room_capacity_policy%rowtype;
  v_exclude_member_id uuid;
  v_existing_members bigint;
  v_existing_players bigint;
  v_old_member integer := 0;
  v_old_player integer := 0;
  v_new_member integer := 0;
  v_new_player integer := 0;
begin
  if TG_OP = 'UPDATE' then
    v_exclude_member_id := OLD.id;
    v_old_member := case when OLD.status = 'active' then 1 else 0 end;
    v_old_player := case
      when OLD.status = 'active' and OLD.member_role = 'player' then 1 else 0
    end;
  end if;

  v_new_member := case when NEW.status = 'active' then 1 else 0 end;
  v_new_player := case
    when NEW.status = 'active' and NEW.member_role = 'player' then 1 else 0
  end;

  -- Exits, revocations, watcher demotions, and pending invitations do not
  -- consume additional capacity and remain available even if policy is off.
  if v_new_member <= v_old_member and v_new_player <= v_old_player then
    return NEW;
  end if;

  select * into v_room
  from public.game_room_sessions
  where id = NEW.room_session_id
  for update;

  if not found then
    raise exception 'The room no longer exists.';
  end if;

  v_policy := private.require_valid_room_capacity_policy();

  if v_room.max_members is null
     or v_room.max_active_players is null
     or v_room.max_members < 1
     or v_room.max_active_players < 1
     or v_room.max_active_players > v_room.max_members then
    raise exception 'This room has an invalid capacity configuration. Contact a platform administrator.';
  end if;

  select count(*) filter (where m.status = 'active'),
         count(*) filter (where m.status = 'active' and m.member_role = 'player')
    into v_existing_members, v_existing_players
  from public.game_room_members m
  where m.room_session_id = NEW.room_session_id
    and m.id is distinct from v_exclude_member_id;

  if v_existing_members + v_new_member > v_room.max_members then
    raise exception 'This room is full. Its limit is % active members.',
      v_room.max_members;
  end if;

  if v_existing_players + v_new_player > v_room.max_active_players then
    raise exception 'This room has reached its active-player limit of %.',
      v_room.max_active_players;
  end if;

  return NEW;
end;
$function$;

revoke all on function private.enforce_game_room_member_capacity()
  from public, anon, authenticated;

drop trigger if exists enforce_game_room_member_capacity
  on public.game_room_members;

create trigger enforce_game_room_member_capacity
before insert or update of room_session_id, status, member_role
on public.game_room_members
for each row
execute function private.enforce_game_room_member_capacity();

-- Internal room creation implementation. A null pair selects the platform
-- default; an explicit pair must exactly match an approved option.
create or replace function private.create_game_room_session_internal(
  p_title text,
  p_expires_minutes integer,
  p_max_members integer,
  p_max_active_players integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_policy public.platform_room_capacity_policy%rowtype;
  v_session public.game_room_sessions%rowtype;
  v_code text;
  v_max_members integer;
  v_max_active_players integer;
begin
  if v_uid is null then
    raise exception 'Sign in to create a game room.';
  end if;

  if not exists (
    select 1 from public.club_memberships
    where user_id = v_uid and status = 'active'::public.membership_status
  ) then
    raise exception 'An active club membership is required to use Kimeza rooms.';
  end if;

  if p_expires_minutes is null or p_expires_minutes not between 30 and 1440 then
    raise exception 'Room expiry must be between 30 minutes and 24 hours.';
  end if;

  v_policy := private.require_valid_room_capacity_policy();

  if p_max_members is null and p_max_active_players is null then
    v_max_members := v_policy.default_max_members;
    v_max_active_players := v_policy.default_max_active_players;
  elsif p_max_members is null or p_max_active_players is null then
    raise exception 'Choose both total room capacity and active-player capacity.';
  else
    v_max_members := p_max_members;
    v_max_active_players := p_max_active_players;
  end if;

  if v_max_members < 1
     or v_max_active_players < 1
     or v_max_active_players > v_max_members
     or v_max_members > v_policy.max_members_ceiling
     or v_max_active_players > v_policy.max_active_players_ceiling
     or not exists (
       select 1
       from jsonb_array_elements(v_policy.allowed_capacity_options) as opt(option)
       where (opt.option->>'max_members')::numeric = v_max_members
         and (opt.option->>'max_active_players')::numeric = v_max_active_players
     ) then
    raise exception 'That room capacity pair is not approved by the platform administrator.';
  end if;

  loop
    v_code := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 6));
    exit when not exists (
      select 1 from public.game_room_sessions where room_code = v_code
    );
  end loop;

  insert into public.game_room_sessions(
    title, created_by, room_code, status, expires_at,
    max_members, max_active_players
  )
  values (
    left(coalesce(nullif(trim(p_title), ''), 'Kimeza Game Room'), 60),
    v_uid, v_code, 'open',
    clock_timestamp() + make_interval(mins => p_expires_minutes),
    v_max_members, v_max_active_players
  )
  returning * into v_session;

  -- Preserve the live room contract: the creator joins as a player so they can create and launch activities.
  insert into public.game_room_members(
    room_session_id, user_id, member_role, status, invited_by, joined_at
  )
  values (
    v_session.id, v_uid, 'player', 'active', v_uid, clock_timestamp()
  );

  return jsonb_build_object(
    'id', v_session.id,
    'title', v_session.title,
    'room_code', v_session.room_code,
    'status', v_session.status,
    'expires_at', v_session.expires_at,
    'created_by', v_session.created_by,
    'max_members', v_session.max_members,
    'max_active_players', v_session.max_active_players
  );
end;
$function$;

revoke all on function private.create_game_room_session_internal(text, integer, integer, integer)
  from public, anon, authenticated;

create or replace function public.create_game_room_session(
  p_title text,
  p_expires_minutes integer default 120
)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.create_game_room_session_internal(
    p_title, p_expires_minutes, null, null
  );
$function$;

create or replace function public.create_game_room_session_with_capacity(
  p_title text,
  p_expires_minutes integer,
  p_max_members integer,
  p_max_active_players integer
)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.create_game_room_session_internal(
    p_title, p_expires_minutes, p_max_members, p_max_active_players
  );
$function$;

create or replace function public.get_available_room_capacity_options()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_policy public.platform_room_capacity_policy%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in to view room capacity options.';
  end if;

  if not exists (
    select 1 from public.club_memberships
    where user_id = v_uid and status = 'active'::public.membership_status
  ) then
    raise exception 'An active club membership is required to create Kimeza rooms.';
  end if;

  begin
    v_policy := private.require_valid_room_capacity_policy();
  exception when others then
    return jsonb_build_object(
      'available', false,
      'message', 'Room creation is awaiting a valid platform administrator capacity policy.',
      'options', '[]'::jsonb
    );
  end;

  return jsonb_build_object(
    'available', true,
    'default', jsonb_build_object(
      'max_members', v_policy.default_max_members,
      'max_active_players', v_policy.default_max_active_players
    ),
    'options', v_policy.allowed_capacity_options
  );
end;
$function$;

create or replace function public.get_game_room_session(p_room_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in to view this room.';
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id = p_room_session_id
      and user_id = v_uid and status = 'active'
  ) then
    raise exception 'Join this room to view its details.';
  end if;

  select jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'created_by', s.created_by,
    'room_code', s.room_code,
    'status', s.status,
    'expires_at', s.expires_at,
    'created_at', s.created_at,
    'closed_at', s.closed_at,
    'max_members', s.max_members,
    'max_active_players', s.max_active_players,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'display_name', p.display_name,
        'avatar_url', p.avatar_url,
        'member_role', m.member_role,
        'status', m.status,
        'joined_at', m.joined_at
      ) order by m.joined_at nulls last)
      from public.game_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_session_id = s.id and m.status = 'active'
    ), '[]'::jsonb)
  ) into v_result
  from public.game_room_sessions s
  where s.id = p_room_session_id;

  return v_result;
end;
$function$;

revoke all on function public.create_game_room_session(text, integer) from public, anon;
revoke all on function public.create_game_room_session_with_capacity(text, integer, integer, integer)
  from public, anon;
revoke all on function public.get_available_room_capacity_options() from public, anon;
revoke all on function public.get_game_room_session(uuid) from public, anon;

grant execute on function public.create_game_room_session(text, integer) to authenticated;
grant execute on function public.create_game_room_session_with_capacity(text, integer, integer, integer)
  to authenticated;
grant execute on function public.get_available_room_capacity_options() to authenticated;
grant execute on function public.get_game_room_session(uuid) to authenticated;

-- An existing room may be grandfathered at its current capacity, but a new
-- platform safety ceiling must never be lower than a room's stored limit.
-- This prevents a policy change from silently leaving an old room able to
-- admit members beyond the newly declared platform-wide safety ceiling.
create or replace function private.enforce_room_capacity_policy_ceiling()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_existing_max_members integer;
  v_existing_max_players integer;
begin
  if NEW.is_active is distinct from true then
    return NEW;
  end if;

  select coalesce(max(max_members), 0),
         coalesce(max(max_active_players), 0)
    into v_existing_max_members, v_existing_max_players
  from public.game_room_sessions;

  if NEW.max_members_ceiling is null
     or NEW.max_active_players_ceiling is null
     or NEW.max_members_ceiling < v_existing_max_members
     or NEW.max_active_players_ceiling < v_existing_max_players then
    raise exception 'The platform safety ceilings cannot be lower than the capacity already assigned to an existing room. Reduce room capacities safely before lowering these ceilings.';
  end if;

  return NEW;
end;
$function$;

revoke all on function private.enforce_room_capacity_policy_ceiling()
  from public, anon, authenticated;

drop trigger if exists enforce_room_capacity_policy_ceiling
  on public.platform_room_capacity_policy;

create trigger enforce_room_capacity_policy_ceiling
before update of is_active, max_members_ceiling, max_active_players_ceiling
on public.platform_room_capacity_policy
for each row
execute function private.enforce_room_capacity_policy_ceiling();
