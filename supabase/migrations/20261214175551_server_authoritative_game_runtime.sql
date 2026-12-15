-- Server-authoritative runtime persistence.
-- Additive by design: legacy Word Chain RPCs and their data path are untouched.
-- This migration is source-only until explicitly approved for deployment.

alter table public.matches
  add column if not exists state_revision bigint not null default 0,
  add column if not exists engine_version text,
  add column if not exists game_result jsonb;

-- Preserve one deterministic roster order for initial state, player colours,
-- turn ownership and every later server reconstruction.
alter table public.match_participants
  add column if not exists player_order integer;

alter table public.match_participants
  add constraint match_participants_player_order_positive
  check (player_order is null or player_order > 0);

create unique index if not exists match_participants_match_player_order_unique
  on public.match_participants(match_id, player_order)
  where player_order is not null;

-- Pin the engine version when a generic activity is created, not when
-- configuration is later edited. Word Chain keeps its legacy version path.
alter table public.game_activity_game_configs
  add column if not exists engine_version text;

alter table public.game_activity_game_configs
  add constraint game_activity_engine_version_nonempty
    check (engine_version is null or length(trim(engine_version)) > 0);

alter table public.game_activities
  add column if not exists engine_version text;

alter table public.game_activities
  add constraint game_activities_engine_version_nonempty
    check (engine_version is null or length(trim(engine_version)) > 0);

create or replace function private.pin_game_activity_engine_version()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_engine_version text;
begin
  if tg_op = 'UPDATE' then
    if new.engine_version is distinct from old.engine_version then
      raise exception 'A game activity engine version is immutable after creation.';
    end if;
    return new;
  end if;

  select c.engine_version into v_engine_version
    from public.game_activity_game_configs c
   where c.game_code = new.game_code;

  if not found then
    raise exception 'No game configuration exists for this activity.';
  end if;
  if new.game_code <> 'word_chain'
     and (v_engine_version is null or length(trim(v_engine_version)) = 0) then
    raise exception 'This game has no pinned server engine version and cannot be launched.';
  end if;

  new.engine_version := v_engine_version;
  return new;
end;
$function$;

revoke all on function private.pin_game_activity_engine_version() from public, anon, authenticated, service_role;

drop trigger if exists game_activity_engine_version_pin on public.game_activities;
drop trigger if exists game_activity_engine_version_pin_insert on public.game_activities;
drop trigger if exists game_activity_engine_version_pin_update on public.game_activities;
create trigger game_activity_engine_version_pin_insert
  before insert on public.game_activities
  for each row execute function private.pin_game_activity_engine_version();
create trigger game_activity_engine_version_pin_update
  before update of engine_version on public.game_activities
  for each row execute function private.pin_game_activity_engine_version();

create or replace function private.pin_match_engine_version()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_engine_version text;
begin
  if new.game_activity_id is null then
    return new;
  end if;

  select ga.engine_version into v_engine_version
    from public.game_activities ga
   where ga.id = new.game_activity_id
     and ga.game_code = new.game_code;

  if not found then
    raise exception 'The match does not reference a matching game activity.';
  end if;
  if new.game_code <> 'word_chain'
     and (v_engine_version is null or length(trim(v_engine_version)) = 0) then
    raise exception 'This game activity has no pinned server engine version.';
  end if;

  new.engine_version := v_engine_version;
  return new;
end;
$function$;

revoke all on function private.pin_match_engine_version() from public, anon, authenticated, service_role;

drop trigger if exists match_engine_version_pin on public.matches;
create trigger match_engine_version_pin
  before insert on public.matches
  for each row execute function private.pin_match_engine_version();

create or replace function private.protect_match_engine_version()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.game_activity_id is not null
     and (new.engine_version is distinct from old.engine_version
          or new.rule_version is distinct from old.rule_version) then
    raise exception 'Pinned match engine and rules versions are immutable.';
  end if;
  return new;
end;
$function$;

revoke all on function private.protect_match_engine_version() from public, anon, authenticated, service_role;

drop trigger if exists match_engine_version_immutable on public.matches;
create trigger match_engine_version_immutable
  before update of engine_version, rule_version on public.matches
  for each row execute function private.protect_match_engine_version();

alter table public.matches
  add constraint matches_state_revision_nonnegative
    check (state_revision >= 0),
  add constraint matches_engine_version_nonempty
    check (engine_version is null or length(trim(engine_version)) > 0),
  add constraint matches_game_result_object
    check (game_result is null or jsonb_typeof(game_result) = 'object');

create table if not exists private.game_action_events (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete restrict,
  state_revision bigint not null check (state_revision > 0),
  request_id uuid not null,
  actor_user_id uuid not null references public.profiles(id) on delete restrict,
  engine_version text not null check (length(trim(engine_version)) > 0),
  rules_version text not null check (length(trim(rules_version)) > 0),
  canonical_action jsonb not null check (jsonb_typeof(canonical_action) = 'object'),
  response jsonb not null check (jsonb_typeof(response) = 'object'),
  committed_at timestamptz not null default clock_timestamp(),
  unique (match_id, state_revision),
  unique (match_id, request_id)
);

create index if not exists game_action_events_actor_history_idx
  on private.game_action_events(actor_user_id, committed_at desc);

alter table private.game_action_events enable row level security;
revoke all on private.game_action_events from public, anon, authenticated, service_role;
revoke all on private.game_action_events from public;

create or replace function private.reject_game_action_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Game action events are append-only.';
end;
$function$;

revoke all on function private.reject_game_action_event_mutation() from public, anon, authenticated, service_role;

drop trigger if exists game_action_events_immutable on private.game_action_events;
create trigger game_action_events_immutable
  before update or delete on private.game_action_events
  for each row execute function private.reject_game_action_event_mutation();

-- Random seeds are server-only inputs. Never place them in game_state,
-- which may be visible to participating clients.
create table if not exists private.game_runtime_secrets (
  match_id uuid primary key references public.matches(id) on delete restrict,
  random_seed text not null check (length(random_seed) >= 32),
  created_at timestamptz not null default clock_timestamp()
);

alter table private.game_runtime_secrets enable row level security;
revoke all on private.game_runtime_secrets from public, anon, authenticated, service_role;

create or replace function private.create_game_runtime_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.game_activity_id is not null
     and new.game_code <> 'word_chain'
     and new.engine_version is not null then
    insert into private.game_runtime_secrets(match_id, random_seed)
    values(new.id, encode(extensions.gen_random_bytes(32), 'hex'));
  end if;
  return new;
end;
$function$;

revoke all on function private.create_game_runtime_secret() from public, anon, authenticated, service_role;

drop trigger if exists match_runtime_secret_create on public.matches;
create trigger match_runtime_secret_create
  after insert on public.matches
  for each row execute function private.create_game_runtime_secret();

create or replace function public.get_server_game_random_seed(p_match_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_seed text;
begin
  select s.random_seed into v_seed
    from private.game_runtime_secrets s
    join public.matches m on m.id = s.match_id
   where s.match_id = p_match_id
     and m.game_activity_id is not null
     and m.game_code <> 'word_chain'
     and m.engine_version is not null;
  if not found then
    raise exception 'No server runtime seed is available for this match.';
  end if;
  return v_seed;
end;
$function$;

revoke all on function public.get_server_game_random_seed(uuid) from public, anon, authenticated;
grant execute on function public.get_server_game_random_seed(uuid) to service_role;

comment on table private.game_action_events is
  'Append-only canonical action history for generic server-authoritative matches. Never used by legacy Word Chain.';

-- Read an already committed request before re-running engine validation.
-- This makes an HTTP retry idempotent even when the match has since advanced.
create or replace function public.get_server_game_action_response(
  p_match_id uuid,
  p_request_id uuid,
  p_actor_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_user_id uuid;
  v_response jsonb;
begin
  if p_match_id is null or p_request_id is null or p_actor_user_id is null then
    raise exception 'Match, request and actor identifiers are required.';
  end if;

  select e.actor_user_id, e.response
    into v_actor_user_id, v_response
    from private.game_action_events e
   where e.match_id = p_match_id
     and e.request_id = p_request_id;

  if not found then
    return null;
  end if;
  if v_actor_user_id <> p_actor_user_id then
    raise exception 'This request identifier is already used by another actor.';
  end if;
  return v_response;
end;
$function$;

revoke all on function public.get_server_game_action_response(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.get_server_game_action_response(uuid, uuid, uuid)
  to service_role;

create or replace function public.commit_server_game_action(
  p_match_id uuid,
  p_request_id uuid,
  p_actor_user_id uuid,
  p_expected_revision bigint,
  p_engine_version text,
  p_rules_version text,
  p_canonical_action jsonb,
  p_next_state jsonb,
  p_result jsonb,
  p_score_awards jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_match public.matches%rowtype;
  v_existing private.game_action_events%rowtype;
  v_participant public.match_participants%rowtype;
  v_award jsonb;
  v_award_user uuid;
  v_winner_user uuid;
  v_winner_users uuid[] := array[]::uuid[];
  v_points numeric;
  v_awarded_users uuid[] := array[]::uuid[];
  v_new_revision bigint;
  v_new_status public.match_status;
  v_committed_at timestamptz := clock_timestamp();
  v_response jsonb;
  v_participant_count integer;
  v_award_count integer;
begin
  if p_match_id is null or p_request_id is null or p_actor_user_id is null then
    raise exception 'Match, request and actor identifiers are required.';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'A valid expected state revision is required.';
  end if;
  if p_engine_version is null or length(trim(p_engine_version)) = 0
     or p_rules_version is null or length(trim(p_rules_version)) = 0 then
    raise exception 'Pinned engine and rules versions are required.';
  end if;
  if p_canonical_action is null or jsonb_typeof(p_canonical_action) <> 'object'
     or p_next_state is null or jsonb_typeof(p_next_state) <> 'object' then
    raise exception 'Canonical action and next state must be JSON objects.';
  end if;
  if p_score_awards is null or jsonb_typeof(p_score_awards) <> 'array' then
    raise exception 'Score awards must be a JSON array.';
  end if;
  if p_result is not null and (
    jsonb_typeof(p_result) <> 'object'
    or not (p_result ? 'outcome')
    or coalesce(p_result->>'outcome' not in ('win','draw','completed'), true)
    or jsonb_typeof(p_result->'winnerUserIds') is distinct from 'array'
    or p_result->'details' is null
    or jsonb_typeof(p_result->'endReason') is distinct from 'string'
  ) then
    raise exception 'The terminal result does not match the runtime result contract.';
  end if;
  if p_result is null and jsonb_array_length(p_score_awards) <> 0 then
    raise exception 'Scores can only be committed with a terminal result.';
  end if;

  -- The match-row lock serializes all actions for this match. The idempotency
  -- lookup happens after the lock so concurrent retries return one outcome.
  select * into v_match
    from public.matches
   where id = p_match_id
   for update;
  if not found then raise exception 'Match not found.'; end if;

  select * into v_existing
    from private.game_action_events
   where match_id = p_match_id
     and request_id = p_request_id;
  if found then
    if v_existing.actor_user_id <> p_actor_user_id then
      raise exception 'This request identifier is already used by another actor.';
    end if;
    return v_existing.response;
  end if;

  -- Generic runtime only. The existing Word Chain RPC path is deliberately
  -- excluded until its separately tested parity migration is approved.
  if v_match.game_code = 'word_chain' or v_match.game_activity_id is null then
    raise exception 'This match is not enabled for the generic server runtime.';
  end if;
  if v_match.engine_version is null
     or v_match.engine_version <> p_engine_version
     or v_match.rule_version <> p_rules_version then
    raise exception 'The requested engine or rules version does not match the pinned match version.';
  end if;
  if v_match.status not in ('open','in_progress') then
    raise exception 'This match is not accepting actions.';
  end if;
  if v_match.state_revision <> p_expected_revision then
    raise exception 'STALE_STATE_REVISION: reload the authoritative match state.';
  end if;
  if not exists (
    select 1 from public.match_participants mp
     where mp.match_id = p_match_id
       and mp.user_id = p_actor_user_id
       and mp.representation_locked_at is not null
  ) then
    raise exception 'The actor is not a confirmed participant in this match.';
  end if;
  if not exists (
    select 1 from public.game_activities ga
     where ga.id = v_match.game_activity_id
       and ga.status = 'in_progress'
  ) then
    raise exception 'The linked game activity is not in progress.';
  end if;

  v_new_revision := v_match.state_revision + 1;
  v_new_status := case when p_result is null then 'in_progress'::public.match_status
                       else 'completed'::public.match_status end;

  select count(*) into v_participant_count
    from public.match_participants mp
   where mp.match_id = p_match_id;

  if p_result is not null then
    if p_result->>'outcome' = 'win'
       and jsonb_array_length(p_result->'winnerUserIds') = 0 then
      raise exception 'A win result must identify at least one winner.';
    end if;

    for v_winner_user in
      select value::uuid
        from jsonb_array_elements_text(p_result->'winnerUserIds')
    loop
      if v_winner_user = any(v_winner_users) then
        raise exception 'A winner may only appear once in the result.';
      end if;
      if not exists (
        select 1 from public.match_participants mp
         where mp.match_id = p_match_id
           and mp.user_id = v_winner_user
      ) then
        raise exception 'A result winner must be a participant in this match.';
      end if;
      v_winner_users := array_append(v_winner_users, v_winner_user);
    end loop;
  end if;

  v_award_count := jsonb_array_length(p_score_awards);
  if p_result is not null and v_award_count <> v_participant_count then
    raise exception 'A terminal score award is required for every match participant.';
  end if;

  -- Validate and persist scores from the locked launch-time representation
  -- snapshot, never from client-supplied destinations or current membership.
  for v_award in select value from jsonb_array_elements(p_score_awards)
  loop
    if jsonb_typeof(v_award) <> 'object'
       or jsonb_typeof(v_award->'user_id') is distinct from 'string'
       or jsonb_typeof(v_award->'points') is distinct from 'number' then
      raise exception 'Each score award must contain user_id and integer points.';
    end if;

    v_award_user := (v_award->>'user_id')::uuid;
    v_points := (v_award->>'points')::numeric;
    if v_points <> trunc(v_points)
       or v_points < -2147483648 or v_points > 2147483647 then
      raise exception 'Score points must be a valid integer.';
    end if;
    if v_award_user = any(v_awarded_users) then
      raise exception 'A participant may receive only one score award per result.';
    end if;
    v_awarded_users := array_append(v_awarded_users, v_award_user);

    select * into v_participant
      from public.match_participants mp
     where mp.match_id = p_match_id
       and mp.user_id = v_award_user
       and mp.representation_locked_at is not null;
    if not found then
      raise exception 'A score award references a non-participant or unlocked representation.';
    end if;

    insert into public.score_ledger(
      match_id, participant_id, player_id, points, score_type,
      destination_scope, destination_entity_id, rule_version, idempotency_key
    )
    values(
      p_match_id, v_participant.id, v_award_user, v_points::integer,
      case when v_match.is_official then 'official_competition' else 'game' end,
      v_participant.representation,
      case when v_participant.representation = 'none'::public.representation_scope
           then null else v_participant.represented_entity_id end,
      v_match.rule_version,
      'server-runtime:' || p_match_id::text || ':' || p_request_id::text || ':' || v_award_user::text
    );
  end loop;

  v_response := jsonb_build_object(
    'match_id', p_match_id,
    'request_id', p_request_id,
    'state_revision', v_new_revision,
    'status', v_new_status::text,
    'result', p_result,
    'committed_at', v_committed_at
  );

  update public.matches
     set game_state = p_next_state,
         state_revision = v_new_revision,
         game_result = p_result,
         status = v_new_status,
         starts_at = coalesce(starts_at, v_committed_at),
         ended_at = case when p_result is null then null else v_committed_at end
   where id = p_match_id;

  insert into private.game_action_events(
    match_id, state_revision, request_id, actor_user_id,
    engine_version, rules_version, canonical_action, response, committed_at
  )
  values(
    p_match_id, v_new_revision, p_request_id, p_actor_user_id,
    p_engine_version, p_rules_version, p_canonical_action, v_response, v_committed_at
  );

  if p_result is not null then
    update public.game_activity_participants
       set status = 'completed',
           completed_at = coalesce(completed_at, v_committed_at)
     where activity_id = v_match.game_activity_id;

    update public.game_activities
       set status = 'completed',
           completed_at = v_committed_at,
           updated_at = v_committed_at
     where id = v_match.game_activity_id;
  end if;

  return v_response;
end;
$function$;

revoke all on function public.commit_server_game_action(
  uuid, uuid, uuid, bigint, text, text, jsonb, jsonb, jsonb, jsonb
) from public, anon, authenticated;
grant execute on function public.commit_server_game_action(
  uuid, uuid, uuid, bigint, text, text, jsonb, jsonb, jsonb, jsonb
) to service_role;

comment on function public.commit_server_game_action(
  uuid, uuid, uuid, bigint, text, text, jsonb, jsonb, jsonb, jsonb
) is
  'Service-role-only atomic commit for generic server-authoritative matches. Does not handle legacy Word Chain.';
