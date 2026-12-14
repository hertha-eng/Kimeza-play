-- Launch a generic activity into the existing match runtime only after
-- every participant has accepted, confirmed representation and marked ready.
-- This is additive: legacy Word Chain challenge launch remains untouched.

alter table public.matches
  add column if not exists game_activity_id uuid
  references public.game_activities(id) on delete set null;

create unique index if not exists matches_game_activity_unique
  on public.matches(game_activity_id)
  where game_activity_id is not null;

create or replace function public.launch_game_activity(p_activity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_activity public.game_activities%rowtype;
  v_room public.game_room_sessions%rowtype;
  v_config public.game_activity_game_configs%rowtype;
  v_match public.matches%rowtype;
  v_code text;
  v_count integer;
  v_ready_count integer;
  v_first_player uuid;
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_activity_id is null then raise exception 'Activity is required.'; end if;

  select * into v_activity
    from public.game_activities
   where id=p_activity_id
   for update;
  if not found then raise exception 'Activity not found.'; end if;

  if v_activity.created_by <> v_user then
    raise exception 'Only the activity creator can launch it.';
  end if;

  -- Idempotent retry: never create a second match for the same activity.
  if v_activity.status='in_progress' then
    select * into v_match
      from public.matches
     where game_activity_id=p_activity_id;
    if not found then raise exception 'Activity launch record is inconsistent.'; end if;
    return jsonb_build_object(
      'launched',true,'already_launched',true,
      'activity_id',p_activity_id,'match_id',v_match.id,
      'room_code',v_match.room_code,'game_code',v_match.game_code
    );
  end if;

  if v_activity.status <> 'accepted' then
    raise exception 'Only an accepted activity can be launched.';
  end if;

  select * into v_room
    from public.game_room_sessions
   where id=v_activity.room_session_id
   for update;
  if not found or v_room.status <> 'open'
     or (v_room.expires_at is not null and v_room.expires_at <= clock_timestamp()) then
    raise exception 'The activity room is closed or expired.';
  end if;

  if exists (
    select 1 from public.matches m
     where m.room_session_id=v_room.id
       and m.status in ('open','in_progress')
  ) then
    raise exception 'Another match is already active in this room.';
  end if;

  select * into v_config
    from public.game_activity_game_configs
   where game_code=v_activity.game_code;
  if not found or v_config.implementation_status <> 'ready'
     or not (v_activity.session_model = any(v_config.supported_session_models))
     or not (v_activity.play_mode = any(v_config.supported_play_modes)) then
    raise exception 'This game configuration is not launchable.';
  end if;

  select count(*),count(*) filter (
           where p.status='ready'
             and p.ready_at is not null
             and p.representation_confirmed_at is not null
         )
    into v_count,v_ready_count
    from public.game_activity_participants p
   where p.activity_id=p_activity_id;

  if v_count < v_config.min_players
     or (v_config.max_players is not null and v_count > v_config.max_players) then
    raise exception 'Participant count is outside this game''s configured limits.';
  end if;
  if v_ready_count <> v_count then
    raise exception 'Every participant must accept, confirm representation and be ready.';
  end if;

  if exists (
    select 1
      from public.game_activity_participants p
     where p.activity_id=p_activity_id
       and not exists (
         select 1 from public.game_room_members rm
          where rm.room_session_id=v_room.id
            and rm.user_id=p.user_id
            and rm.status='active'
            and rm.member_role='player'
       )
  ) then
    raise exception 'Every participant must remain an active room player.';
  end if;

  select p.user_id into v_first_player
    from public.game_activity_participants p
   where p.activity_id=p_activity_id
   order by p.invited_at,p.id
   limit 1;

  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.matches where room_code=v_code);
  end loop;

  insert into public.matches(
    title,game_code,status,is_official,created_by,room_code,
    max_players,min_players,turn_duration_seconds,match_duration_seconds,
    room_expires_at,room_session_id,game_activity_id,rule_version,game_state
  )
  values(
    left(v_room.title||' • '||replace(initcap(v_activity.game_code),'_',' '),60),
    v_activity.game_code,'open',false,v_activity.created_by,v_code,
    coalesce(v_config.max_players,v_count),v_config.min_players,
    coalesce((v_activity.settings->>'turn_duration_seconds')::integer,30),
    nullif(v_activity.settings->>'match_duration_seconds','')::integer,
    v_room.expires_at,v_room.id,p_activity_id,v_activity.rules_version,
    jsonb_build_object(
      'started',false,
      'universal_room_session_id',v_room.id,
      'game_activity_id',p_activity_id,
      'configuration_version',v_activity.configuration_version,
      'rules_version',v_activity.rules_version,
      'settings',v_activity.settings,
      'current_turn_user_id',v_first_player,
      'words','[]'::jsonb,
      'turn_number',1
    )
  )
  returning * into v_match;

  -- Lock every confirmed destination at launch so it cannot drift mid-match.
  update public.game_activity_participants
     set representation_locked_at=coalesce(representation_locked_at,clock_timestamp())
   where activity_id=p_activity_id;

  -- Copy the participant's explicit, previously confirmed destination into
  -- the runtime participant row. Casual play remains destination_scope='none'.
  insert into public.match_participants(
    match_id,user_id,buddy_group_id,representation,
    represented_entity_id,representation_locked_at,is_ready
  )
  select v_match.id,p.user_id,
         case when p.representation='buddy_group' then p.represented_entity_id else null end,
         p.representation::public.representation_scope,
         p.represented_entity_id,
         p.representation_locked_at,
         true
    from public.game_activity_participants p
   where p.activity_id=p_activity_id
   order by p.invited_at,p.id;

  update public.game_activities
     set status='in_progress',launched_at=clock_timestamp(),updated_at=clock_timestamp()
   where id=p_activity_id;

  return jsonb_build_object(
    'launched',true,'already_launched',false,
    'activity_id',p_activity_id,'match_id',v_match.id,
    'room_code',v_match.room_code,'game_code',v_match.game_code
  );
end;
$function$;

revoke all on function public.launch_game_activity(uuid) from public,anon;
grant execute on function public.launch_game_activity(uuid) to authenticated;
