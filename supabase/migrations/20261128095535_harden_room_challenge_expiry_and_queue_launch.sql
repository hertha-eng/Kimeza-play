create or replace function public.create_game_challenge(
  p_room_session_id uuid,
  p_game_code text,
  p_challenged_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session public.game_room_sessions%rowtype;
  v_challenge public.game_challenges%rowtype;
  v_game_code text := lower(trim(coalesce(p_game_code,'')));
begin
  if v_uid is null then raise exception 'Sign in to challenge another member.'; end if;
  if p_challenged_id is null or p_challenged_id=v_uid then
    raise exception 'Choose another room member to challenge.';
  end if;
  if v_game_code <> 'word_chain' then
    raise exception 'That game is not connected to the live match system yet.';
  end if;

  select * into v_session from public.game_room_sessions
  where id=p_room_session_id for update;
  if not found or v_session.status<>'open'
     or (v_session.expires_at is not null and v_session.expires_at<=clock_timestamp()) then
    raise exception 'This game room is closed or has expired.';
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=v_uid and status='active'
  ) then raise exception 'Join this room before challenging someone.'; end if;
  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=p_challenged_id and status='active'
  ) then raise exception 'That member is not currently in this room.'; end if;

  if not exists (
    select 1 from public.club_memberships
    where user_id=v_uid and status='active'::public.membership_status
  ) or not exists (
    select 1 from public.club_memberships
    where user_id=p_challenged_id and status='active'::public.membership_status
  ) then raise exception 'Both members must have an active club membership.'; end if;

  insert into public.game_challenges(room_session_id,game_code,challenger_id,challenged_id,status)
  values(p_room_session_id,v_game_code,v_uid,p_challenged_id,'pending')
  returning * into v_challenge;

  return jsonb_build_object(
    'id',v_challenge.id,'room_session_id',v_challenge.room_session_id,
    'game_code',v_challenge.game_code,'challenger_id',v_challenge.challenger_id,
    'challenged_id',v_challenge.challenged_id,'status',v_challenge.status,
    'created_at',v_challenge.created_at
  );
end;
$function$;

create or replace function public.respond_game_challenge(
  p_challenge_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_challenge public.game_challenges%rowtype;
  v_session public.game_room_sessions%rowtype;
  v_position integer;
  v_launch jsonb;
begin
  if v_uid is null then raise exception 'Sign in to respond to this challenge.'; end if;

  select * into v_challenge from public.game_challenges
  where id=p_challenge_id for update;
  if not found then raise exception 'Challenge not found.'; end if;
  if v_challenge.challenged_id<>v_uid then
    raise exception 'Only the invited member can respond to this challenge.';
  end if;
  if v_challenge.status<>'pending' then
    raise exception 'This challenge is no longer awaiting a response.';
  end if;

  select * into v_session from public.game_room_sessions
  where id=v_challenge.room_session_id for update;
  if not found or v_session.status<>'open'
    or (v_session.expires_at is not null and v_session.expires_at<=clock_timestamp()) then
    update public.game_challenges set status='expired',responded_at=clock_timestamp()
    where id=p_challenge_id returning * into v_challenge;
    return jsonb_build_object(
      'id',v_challenge.id,'status',v_challenge.status,
      'reason','room_closed_or_expired'
    );
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=v_challenge.room_session_id
      and user_id=v_challenge.challenger_id and status='active'
  ) or not exists (
    select 1 from public.game_room_members
    where room_session_id=v_challenge.room_session_id
      and user_id=v_uid and status='active'
  ) then
    update public.game_challenges set status='expired',responded_at=clock_timestamp()
    where id=p_challenge_id returning * into v_challenge;
    return jsonb_build_object(
      'id',v_challenge.id,'status',v_challenge.status,
      'reason','a_member_left_the_room'
    );
  end if;

  if p_accept then
    select coalesce(max(queue_position),0)+1 into v_position
    from public.game_challenges
    where room_session_id=v_challenge.room_session_id
      and status in ('accepted','launched');

    update public.game_challenges
    set status='accepted',queue_position=v_position,
        accepted_at=clock_timestamp(),responded_at=clock_timestamp()
    where id=p_challenge_id returning * into v_challenge;

    v_launch:=public.launch_next_game_challenge(v_challenge.room_session_id);
  else
    update public.game_challenges
    set status='declined',responded_at=clock_timestamp()
    where id=p_challenge_id returning * into v_challenge;
    v_launch:=jsonb_build_object('launched',false,'reason','declined');
  end if;

  return jsonb_build_object(
    'id',v_challenge.id,'room_session_id',v_challenge.room_session_id,
    'game_code',v_challenge.game_code,'challenger_id',v_challenge.challenger_id,
    'challenged_id',v_challenge.challenged_id,'status',v_challenge.status,
    'queue_position',v_challenge.queue_position,'accepted_at',v_challenge.accepted_at,
    'responded_at',v_challenge.responded_at,'launch',v_launch
  );
end;
$function$;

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

  select * into v_session from public.game_room_sessions
  where id=p_room_session_id for update;
  if not found or v_session.status<>'open' then
    raise exception 'This room is closed.';
  end if;
  if v_session.expires_at is not null and v_session.expires_at<=clock_timestamp() then
    update public.game_room_sessions set status='closed',closed_at=clock_timestamp()
    where id=p_room_session_id;
    update public.game_challenges
    set status='expired',queue_position=null,responded_at=clock_timestamp()
    where room_session_id=p_room_session_id and status in ('pending','accepted');
    return jsonb_build_object('launched',false,'reason','room_expired');
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=v_uid and status='active'
  ) then raise exception 'Join this room before advancing its queue.'; end if;

  select id into v_existing_match from public.matches
  where room_session_id=p_room_session_id and status in ('open','in_progress')
  order by created_at desc limit 1 for update;

  if v_existing_match is not null then
    return jsonb_build_object('launched',false,'reason','room_has_active_match','match_id',v_existing_match);
  end if;

  select * into v_challenge from public.game_challenges
  where room_session_id=p_room_session_id and status='accepted'
  order by queue_position,accepted_at limit 1 for update;

  if not found then return jsonb_build_object('launched',false,'reason','queue_empty'); end if;

  if v_challenge.game_code<>'word_chain' then
    return jsonb_build_object('launched',false,'reason','game_not_yet_integrated',
      'game_code',v_challenge.game_code,'challenge_id',v_challenge.id);
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=v_challenge.challenger_id and status='active'
  ) or not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=v_challenge.challenged_id and status='active'
  ) then
    update public.game_challenges set status='expired',queue_position=null,responded_at=clock_timestamp()
    where id=v_challenge.id;
    return jsonb_build_object('launched',false,'reason','challenge_member_left');
  end if;

  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.matches where room_code=v_code);
  end loop;

  insert into public.matches(
    title,game_code,status,is_official,created_by,room_code,max_players,min_players,
    turn_duration_seconds,match_duration_seconds,room_expires_at,room_session_id,game_state
  )
  values(
    left(v_session.title||' • Word Chain',60),'word_chain','open',false,
    v_challenge.challenger_id,v_code,2,2,30,300,v_session.expires_at,p_room_session_id,
    jsonb_build_object('words','[]'::jsonb,'current_turn_user_id',v_challenge.challenger_id,
      'turn_number',1,'started',false,'universal_room_session_id',p_room_session_id,
      'game_challenge_id',v_challenge.id)
  ) returning * into v_match;

  update public.game_room_members set member_role='watcher'
  where room_session_id=p_room_session_id and status='active';
  update public.game_room_members set member_role='player'
  where room_session_id=p_room_session_id and status='active'
    and user_id in (v_challenge.challenger_id,v_challenge.challenged_id);

  insert into public.match_participants(match_id,user_id,representation,is_ready)
  values (v_match.id,v_challenge.challenger_id,'none',false),
         (v_match.id,v_challenge.challenged_id,'none',false);

  update public.game_challenges
  set status='launched',launched_at=clock_timestamp(),launched_match_id=v_match.id
  where id=v_challenge.id;

  return jsonb_build_object('launched',true,'challenge_id',v_challenge.id,
    'match_id',v_match.id,'room_code',v_match.room_code,
    'game_code',v_match.game_code,'queue_position',v_challenge.queue_position);
end;
$function$;

revoke all on function public.create_game_challenge(uuid,text,uuid) from public,anon;
revoke all on function public.respond_game_challenge(uuid,boolean) from public,anon;
revoke all on function public.launch_next_game_challenge(uuid) from public,anon;
grant execute on function public.create_game_challenge(uuid,text,uuid) to authenticated;
grant execute on function public.respond_game_challenge(uuid,boolean) to authenticated;
grant execute on function public.launch_next_game_challenge(uuid) to authenticated;

