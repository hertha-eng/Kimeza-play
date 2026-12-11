create or replace function public.create_game_room_session(
  p_title text,
  p_expires_minutes integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session public.game_room_sessions%rowtype;
  v_code text;
begin
  if v_uid is null then raise exception 'Sign in to create a game room.'; end if;
  if not exists (
    select 1 from public.club_memberships
    where user_id=v_uid and status='active'::public.membership_status
  ) then raise exception 'An active club membership is required to use Kimeza rooms.'; end if;
  if p_expires_minutes is null or p_expires_minutes not between 30 and 1440 then
    raise exception 'Room expiry must be between 30 minutes and 24 hours.';
  end if;

  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.game_room_sessions where room_code=v_code);
  end loop;

  insert into public.game_room_sessions(title,created_by,room_code,status,expires_at)
  values(left(coalesce(nullif(trim(p_title),''),'Kimeza Game Room'),60),
         v_uid,v_code,'open',clock_timestamp()+make_interval(mins=>p_expires_minutes))
  returning * into v_session;

  insert into public.game_room_members(
    room_session_id,user_id,member_role,status,invited_by,joined_at
  )
  values(v_session.id,v_uid,'player','active',v_uid,clock_timestamp());

  return jsonb_build_object(
    'id',v_session.id,'title',v_session.title,'room_code',v_session.room_code,
    'status',v_session.status,'expires_at',v_session.expires_at,
    'created_by',v_session.created_by
  );
end;
$function$;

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
  if not found or v_session.status<>'open' then raise exception 'This game room is closed.'; end if;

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
    where id=p_challenge_id;
    raise exception 'This game room is no longer open.';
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
    where id=p_challenge_id;
    raise exception 'Both members must still be in the room to accept this challenge.';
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

revoke all on function public.create_game_challenge(uuid,text,uuid) from public,anon;
revoke all on function public.respond_game_challenge(uuid,boolean) from public,anon;
grant execute on function public.create_game_challenge(uuid,text,uuid) to authenticated;
grant execute on function public.respond_game_challenge(uuid,boolean) to authenticated;

