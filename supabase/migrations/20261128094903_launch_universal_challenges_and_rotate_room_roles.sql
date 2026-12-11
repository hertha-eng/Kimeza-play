create or replace function public.launch_next_game_challenge(p_room_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session public.game_room_sessions%rowtype;
  v_challenge public.game_challenges%rowtype;
  v_match public.matches%rowtype;
  v_code text;
  v_existing_match uuid;
begin
  if v_uid is null then raise exception 'Sign in to advance the room queue.'; end if;

  select * into v_session
  from public.game_room_sessions
  where id=p_room_session_id
  for update;

  if not found or v_session.status<>'open' then
    raise exception 'This room is closed.';
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id
      and user_id=v_uid and status='active'
  ) then raise exception 'Join this room before advancing its queue.'; end if;

  select id into v_existing_match
  from public.matches
  where room_session_id=p_room_session_id
    and status in ('open','in_progress')
  order by created_at desc
  limit 1
  for update;

  if v_existing_match is not null then
    return jsonb_build_object(
      'launched',false,
      'reason','room_has_active_match',
      'match_id',v_existing_match
    );
  end if;

  select * into v_challenge
  from public.game_challenges
  where room_session_id=p_room_session_id and status='accepted'
  order by queue_position,accepted_at
  limit 1
  for update;

  if not found then
    return jsonb_build_object('launched',false,'reason','queue_empty');
  end if;

  if v_challenge.game_code <> 'word_chain' then
    return jsonb_build_object(
      'launched',false,
      'reason','game_not_yet_integrated',
      'game_code',v_challenge.game_code,
      'challenge_id',v_challenge.id
    );
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id
      and user_id=v_challenge.challenger_id and status='active'
  ) or not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id
      and user_id=v_challenge.challenged_id and status='active'
  ) then
    update public.game_challenges
    set status='expired',queue_position=null,responded_at=clock_timestamp()
    where id=v_challenge.id;
    return jsonb_build_object('launched',false,'reason','challenge_member_left');
  end if;

  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.matches where room_code=v_code);
  end loop;

  insert into public.matches(
    title,game_code,status,is_official,created_by,room_code,
    max_players,min_players,turn_duration_seconds,match_duration_seconds,
    room_expires_at,room_session_id,game_state
  )
  values(
    left(v_session.title||' • Word Chain',60),
    'word_chain','open',false,v_challenge.challenger_id,v_code,
    2,2,30,300,v_session.expires_at,p_room_session_id,
    jsonb_build_object(
      'words','[]'::jsonb,
      'current_turn_user_id',v_challenge.challenger_id,
      'turn_number',1,
      'started',false,
      'universal_room_session_id',p_room_session_id,
      'game_challenge_id',v_challenge.id
    )
  )
  returning * into v_match;

  update public.game_room_members
  set member_role='watcher'
  where room_session_id=p_room_session_id and status='active';

  update public.game_room_members
  set member_role='player'
  where room_session_id=p_room_session_id
    and status='active'
    and user_id in (v_challenge.challenger_id,v_challenge.challenged_id);

  insert into public.match_participants(match_id,user_id,representation,is_ready)
  values
    (v_match.id,v_challenge.challenger_id,'none',false),
    (v_match.id,v_challenge.challenged_id,'none',false);

  update public.game_challenges
  set status='launched',
      launched_at=clock_timestamp(),
      launched_match_id=v_match.id
  where id=v_challenge.id;

  return jsonb_build_object(
    'launched',true,
    'challenge_id',v_challenge.id,
    'match_id',v_match.id,
    'room_code',v_match.room_code,
    'game_code',v_match.game_code,
    'queue_position',v_challenge.queue_position
  );
end;
$function$;

create or replace function private.finalize_word_chain_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_match public.matches%rowtype;
  v_p public.match_participants%rowtype;
  v_a uuid;
  v_b uuid;
  v_count_a integer;
  v_count_b integer;
  v_winner uuid;
  v_fellowship_room_id uuid;
  v_challenge_id uuid;
  v_session_id uuid;
begin
  select * into v_match
  from public.matches
  where id=p_match_id and game_code='word_chain'
  for update;

  if not found then raise exception 'Game not found.'; end if;
  if v_match.status='completed' then return; end if;
  if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
  if v_match.game_state->>'match_deadline' is null
    or (v_match.game_state->>'match_deadline')::timestamptz>clock_timestamp() then
    raise exception 'The match timer has not ended.';
  end if;

  select user_id into v_a
  from public.match_participants
  where match_id=p_match_id order by joined_at limit 1;

  select user_id into v_b
  from public.match_participants
  where match_id=p_match_id and user_id<>v_a limit 1;

  if v_a is null or v_b is null then
    raise exception 'A Word Chain match must have two players to be finalised.';
  end if;

  select count(*) into v_count_a
  from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e
  where e->>'user_id'=v_a::text;

  select count(*) into v_count_b
  from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e
  where e->>'user_id'=v_b::text;

  v_winner:=case when v_count_a>v_count_b then v_a
                 when v_count_b>v_count_a then v_b else null end;

  update public.matches
  set status='completed',
      ended_at=clock_timestamp(),
      game_state=game_state||jsonb_build_object(
        'winner_user_id',v_winner,
        'end_reason','time_limit',
        'completed_at',clock_timestamp(),
        'final_counts',jsonb_build_object(v_a::text,v_count_a,v_b::text,v_count_b)
      )
  where id=p_match_id;

  for v_p in
    select * from public.match_participants where match_id=p_match_id
  loop
    insert into public.score_ledger(
      match_id,participant_id,player_id,points,score_type,
      destination_scope,destination_entity_id,rule_version,idempotency_key
    )
    values(
      p_match_id,v_p.id,v_p.user_id,
      case when v_winner is null then 1 when v_p.user_id=v_winner then 3 else 0 end,
      'game','none',null,v_match.rule_version,
      'word-chain:'||p_match_id::text||':'||v_p.user_id::text
    )
    on conflict(idempotency_key) do nothing;
  end loop;

  v_fellowship_room_id:=nullif(v_match.game_state->>'fellowship_room_id','')::uuid;
  v_challenge_id:=nullif(v_match.game_state->>'fellowship_challenge_id','')::uuid;
  if v_fellowship_room_id is not null then
    update public.fellowship_challenges
    set status='completed'::public.fellowship_challenge_status,
        responded_at=clock_timestamp()
    where id=v_challenge_id and match_id=p_match_id;

    update public.fellowship_rooms
    set status='social'
    where id=v_fellowship_room_id and status='active_game';

    perform public.advance_fellowship_challenge_queue(v_fellowship_room_id);
  end if;

  v_session_id:=v_match.room_session_id;
  if v_session_id is not null then
    update public.game_room_members
    set member_role='watcher'
    where room_session_id=v_session_id
      and status='active'
      and user_id in (
        select user_id from public.match_participants where match_id=p_match_id
      );

    perform public.launch_next_game_challenge(v_session_id);
  end if;
end;
$function$;

revoke all on function public.launch_next_game_challenge(uuid) from public,anon;
grant execute on function public.launch_next_game_challenge(uuid) to authenticated;

