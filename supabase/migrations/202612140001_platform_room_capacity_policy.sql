-- Platform-admin-managed room capacity policy.
-- Initial defaults are 100 total members and 100 active players.
-- Policy remains inactive until an administrator supplies approved capacity
-- pairs and absolute safety ceilings.

create table if not exists public.platform_room_capacity_policy (
  singleton boolean primary key default true check (singleton),
  default_max_members integer not null default 100 check (default_max_members > 0),
  default_max_active_players integer not null default 100 check (
    default_max_active_players > 0
    and default_max_active_players <= default_max_members
  ),
  allowed_capacity_options jsonb not null default '[]'::jsonb
    check (jsonb_typeof(allowed_capacity_options) = 'array'),
  max_members_ceiling integer,
  max_active_players_ceiling integer,
  is_active boolean not null default false,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp(),
  check (max_members_ceiling is null or max_members_ceiling >= default_max_members),
  check (max_active_players_ceiling is null or max_active_players_ceiling >= default_max_active_players)
);

insert into public.platform_room_capacity_policy(singleton)
values (true)
on conflict (singleton) do nothing;

create table if not exists public.platform_room_capacity_policy_audit (
  id uuid primary key default gen_random_uuid(),
  changed_by uuid not null references public.profiles(id),
  previous_policy jsonb,
  new_policy jsonb not null,
  changed_at timestamptz not null default clock_timestamp()
);

alter table public.platform_room_capacity_policy enable row level security;
alter table public.platform_room_capacity_policy_audit enable row level security;
revoke all on public.platform_room_capacity_policy from anon, authenticated;
revoke all on public.platform_room_capacity_policy_audit from anon, authenticated;

create or replace function public.get_room_capacity_policy()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_policy public.platform_room_capacity_policy%rowtype;
begin
  if v_user is null or not private.is_platform_admin(v_user) then
    raise exception 'Platform administrator access is required.';
  end if;

  select * into v_policy
  from public.platform_room_capacity_policy
  where singleton = true;

  if not found then raise exception 'Room capacity policy is not initialized.'; end if;

  return jsonb_build_object(
    'default_max_members', v_policy.default_max_members,
    'default_max_active_players', v_policy.default_max_active_players,
    'allowed_capacity_options', v_policy.allowed_capacity_options,
    'max_members_ceiling', v_policy.max_members_ceiling,
    'max_active_players_ceiling', v_policy.max_active_players_ceiling,
    'is_active', v_policy.is_active,
    'updated_at', v_policy.updated_at
  );
end;
$function$;

create or replace function public.save_room_capacity_policy(
  p_default_max_members integer,
  p_default_max_active_players integer,
  p_allowed_capacity_options jsonb,
  p_max_members_ceiling integer,
  p_max_active_players_ceiling integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_old public.platform_room_capacity_policy%rowtype;
  v_saved public.platform_room_capacity_policy%rowtype;
  v_previous jsonb;
  v_new jsonb;
  v_option jsonb;
  v_option_count integer;
  v_distinct_count integer;
  v_max_existing_members bigint;
  v_max_existing_players bigint;
begin
  if v_user is null or not private.is_platform_admin(v_user) then
    raise exception 'Platform administrator access is required.';
  end if;

  if p_default_max_members is null or p_default_max_active_players is null
     or p_default_max_members < 1 or p_default_max_active_players < 1
     or p_default_max_active_players > p_default_max_members then
    raise exception 'Default total members and active players must be positive, and active players cannot exceed total members.';
  end if;

  if p_max_members_ceiling is null or p_max_active_players_ceiling is null
     or p_max_members_ceiling < p_default_max_members
     or p_max_active_players_ceiling < p_default_max_active_players
     or p_max_active_players_ceiling > p_max_members_ceiling then
    raise exception 'Both safety ceilings are required and must be at least their defaults; the active-player ceiling cannot exceed the total-member ceiling.';
  end if;

  if p_allowed_capacity_options is null
     or jsonb_typeof(p_allowed_capacity_options) <> 'array'
     or jsonb_array_length(p_allowed_capacity_options) = 0 then
    raise exception 'Add at least one approved host-selectable capacity pair.';
  end if;

  v_option_count := jsonb_array_length(p_allowed_capacity_options);
  v_distinct_count := 0;

  for v_option in select value from jsonb_array_elements(p_allowed_capacity_options)
  loop
    if jsonb_typeof(v_option) <> 'object'
       or not (v_option ? 'max_members')
       or not (v_option ? 'max_active_players')
       or (v_option->>'max_members') !~ '^[1-9][0-9]*$'
       or (v_option->>'max_active_players') !~ '^[1-9][0-9]*$' then
      raise exception 'Each approved option must contain positive integer max_members and max_active_players values.';
    end if;

    if (v_option->>'max_members')::numeric > p_max_members_ceiling
       or (v_option->>'max_active_players')::numeric > p_max_active_players_ceiling
       or (v_option->>'max_active_players')::numeric > (v_option->>'max_members')::numeric then
      raise exception 'An approved capacity option exceeds a safety ceiling or has more active players than total members.';
    end if;

    if (v_option->>'max_members')::numeric > 2147483647
       or (v_option->>'max_active_players')::numeric > 2147483647 then
      raise exception 'Capacity values are too large.';
    end if;

    v_distinct_count := v_distinct_count + 1;
  end loop;

  select count(distinct (value->>'max_members') || ':' || (value->>'max_active_players'))
    into v_distinct_count
  from jsonb_array_elements(p_allowed_capacity_options);

  if v_distinct_count <> v_option_count then
    raise exception 'Approved capacity options must not contain duplicates.';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(p_allowed_capacity_options) value
    where (value->>'max_members')::numeric = p_default_max_members
      and (value->>'max_active_players')::numeric = p_default_max_active_players
  ) then
    raise exception 'The default 100/100 (or your chosen default pair) must also be an approved host option.';
  end if;

  -- Do not activate a policy that would put any currently occupied open room
  -- above the new defaults. Existing rooms will receive explicit limits in
  -- the enforcement migration; until then, avoid an unsafe transition.
  select coalesce(max(member_count), 0), coalesce(max(player_count), 0)
    into v_max_existing_members, v_max_existing_players
  from (
    select r.id,
           count(m.id) filter (where m.status = 'active') as member_count,
           count(m.id) filter (where m.status = 'active' and m.member_role = 'player') as player_count
    from public.game_room_sessions r
    left join public.game_room_members m on m.room_session_id = r.id
    where r.status = 'open'
    group by r.id
  ) occupancy;

  if v_max_existing_members > p_default_max_members
     or v_max_existing_players > p_default_max_active_players then
    raise exception 'The proposed defaults are below the current occupancy of an open room. Increase the defaults before activating this policy.';
  end if;

  select * into v_old
  from public.platform_room_capacity_policy
  where singleton = true
  for update;

  v_previous := case when v_old.updated_at is null then null else jsonb_build_object(
    'default_max_members', v_old.default_max_members,
    'default_max_active_players', v_old.default_max_active_players,
    'allowed_capacity_options', v_old.allowed_capacity_options,
    'max_members_ceiling', v_old.max_members_ceiling,
    'max_active_players_ceiling', v_old.max_active_players_ceiling,
    'is_active', v_old.is_active,
    'updated_at', v_old.updated_at
  ) end;

  update public.platform_room_capacity_policy
  set default_max_members = p_default_max_members,
      default_max_active_players = p_default_max_active_players,
      allowed_capacity_options = p_allowed_capacity_options,
      max_members_ceiling = p_max_members_ceiling,
      max_active_players_ceiling = p_max_active_players_ceiling,
      is_active = true,
      updated_by = v_user,
      updated_at = clock_timestamp()
  where singleton = true
  returning * into v_saved;

  v_new := jsonb_build_object(
    'default_max_members', v_saved.default_max_members,
    'default_max_active_players', v_saved.default_max_active_players,
    'allowed_capacity_options', v_saved.allowed_capacity_options,
    'max_members_ceiling', v_saved.max_members_ceiling,
    'max_active_players_ceiling', v_saved.max_active_players_ceiling,
    'is_active', v_saved.is_active,
    'updated_at', v_saved.updated_at
  );

  insert into public.platform_room_capacity_policy_audit(changed_by, previous_policy, new_policy)
  values (
    v_user,
    v_previous,
    v_new
  );

  return v_new;
end;
$function$;

revoke all on function public.get_room_capacity_policy() from public, anon;
revoke all on function public.save_room_capacity_policy(integer,integer,jsonb,integer,integer) from public, anon;
grant execute on function public.get_room_capacity_policy() to authenticated;
grant execute on function public.save_room_capacity_policy(integer,integer,jsonb,integer,integer) to authenticated;

comment on table public.platform_room_capacity_policy is
  'Single platform-admin-controlled policy for universal room member and active-player capacity. Inactive until complete host options and ceilings are configured.';
comment on table public.platform_room_capacity_policy_audit is
  'Append-only audit history for platform room capacity policy changes.';
