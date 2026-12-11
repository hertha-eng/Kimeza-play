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
    where user_id = v_uid and status = 'active'::public.membership_status
  ) then raise exception 'An active club membership is required to use Kimeza rooms.'; end if;
  if p_expires_minutes is null or p_expires_minutes not between 30 and 1440 then
    raise exception 'Room expiry must be between 30 minutes and 24 hours.';
  end if;

  loop
    v_code := upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.game_room_sessions where room_code=v_code);
  end loop;

  insert into public.game_room_sessions(title,created_by,room_code,status,expires_at)
  values(left(coalesce(nullif(trim(p_title),''),'Kimeza Game Room'),60),
         v_uid,v_code,'open',clock_timestamp()+make_interval(mins=>p_expires_minutes))
  returning * into v_session;

  insert into public.game_room_members(
    room_session_id,user_id,member_role,status,invited_by,joined_at
  )
  values(v_session.id,v_uid,'watcher','active',v_uid,clock_timestamp());

  return jsonb_build_object(
    'id',v_session.id,'title',v_session.title,'room_code',v_session.room_code,
    'status',v_session.status,'expires_at',v_session.expires_at,
    'created_by',v_session.created_by
  );
end;
$function$;

create or replace function public.join_game_room_session(p_room_code text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session public.game_room_sessions%rowtype;
  v_member public.game_room_members%rowtype;
begin
  if v_uid is null then raise exception 'Sign in to join a game room.'; end if;
  if not exists (
    select 1 from public.club_memberships
    where user_id=v_uid and status='active'::public.membership_status
  ) then raise exception 'An active club membership is required to join Kimeza rooms.'; end if;

  select * into v_session
  from public.game_room_sessions
  where room_code=upper(trim(coalesce(p_room_code,'')))
  for update;

  if not found or v_session.status<>'open' then
    raise exception 'That room code is invalid or the room is closed.';
  end if;
  if v_session.expires_at is not null and v_session.expires_at<=clock_timestamp() then
    update public.game_room_sessions set status='closed',closed_at=clock_timestamp()
      where id=v_session.id;
    raise exception 'This room has expired.';
  end if;

  insert into public.game_room_members(
    room_session_id,user_id,member_role,status,invited_by,joined_at,left_at
  )
  values(v_session.id,v_uid,'watcher','active',v_session.created_by,clock_timestamp(),null)
  on conflict(room_session_id,user_id) do update
    set member_role='watcher',status='active',joined_at=clock_timestamp(),left_at=null
    where public.game_room_members.status in ('left','revoked')
  returning * into v_member;

  if not found then
    select * into v_member from public.game_room_members
    where room_session_id=v_session.id and user_id=v_uid;
    if v_member.status<>'active' then
      raise exception 'You cannot join this room with the current invitation status.';
    end if;
  end if;

  return jsonb_build_object(
    'room_session_id',v_session.id,'user_id',v_uid,
    'member_role',v_member.member_role,'status',v_member.status,
    'joined_at',v_member.joined_at
  );
end;
$function$;

create or replace function public.invite_game_room_member(
  p_room_session_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session public.game_room_sessions%rowtype;
  v_member public.game_room_members%rowtype;
begin
  if v_uid is null then raise exception 'Sign in to invite a room member.'; end if;
  if p_user_id is null or p_user_id=v_uid then raise exception 'Choose another member to invite.'; end if;

  select * into v_session from public.game_room_sessions
  where id=p_room_session_id for update;

  if not found or v_session.status<>'open' then raise exception 'This room is closed.'; end if;
  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=v_uid and status='active'
  ) then raise exception 'Join the room before inviting another member.'; end if;
  if not exists (
    select 1 from public.club_memberships
    where user_id=p_user_id and status='active'::public.membership_status
  ) then raise exception 'Only active club members can be invited.'; end if;

  insert into public.game_room_members(
    room_session_id,user_id,member_role,status,invited_by
  )
  values(p_room_session_id,p_user_id,'watcher','invited',v_uid)
  on conflict(room_session_id,user_id) do update
    set member_role='watcher',status='invited',invited_by=v_uid,
        invited_at=clock_timestamp(),joined_at=null,left_at=null
    where public.game_room_members.status in ('left','revoked')
  returning * into v_member;

  if not found then raise exception 'That member is already in the room or has an active invitation.'; end if;

  return jsonb_build_object(
    'room_session_id',v_member.room_session_id,'user_id',v_member.user_id,
    'status',v_member.status,'invited_by',v_member.invited_by,
    'invited_at',v_member.invited_at
  );
end;
$function$;

create or replace function public.accept_game_room_invitation(p_room_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_member public.game_room_members%rowtype;
  v_session public.game_room_sessions%rowtype;
begin
  if v_uid is null then raise exception 'Sign in to accept this invitation.'; end if;
  if not exists (
    select 1 from public.club_memberships
    where user_id=v_uid and status='active'::public.membership_status
  ) then raise exception 'An active club membership is required.'; end if;

  select * into v_session from public.game_room_sessions
  where id=p_room_session_id for update;
  if not found or v_session.status<>'open'
     or (v_session.expires_at is not null and v_session.expires_at<=clock_timestamp()) then
    raise exception 'This room is closed or has expired.';
  end if;

  update public.game_room_members
  set status='active',joined_at=clock_timestamp(),left_at=null
  where room_session_id=p_room_session_id
    and user_id=v_uid and status='invited'
  returning * into v_member;

  if not found then raise exception 'There is no active invitation for you in this room.'; end if;

  return jsonb_build_object(
    'room_session_id',v_member.room_session_id,'user_id',v_member.user_id,
    'member_role',v_member.member_role,'status',v_member.status,
    'joined_at',v_member.joined_at
  );
end;
$function$;

create or replace function public.leave_game_room_session(p_room_session_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in to leave this room.'; end if;

  update public.game_room_members
  set status='left',left_at=clock_timestamp()
  where room_session_id=p_room_session_id
    and user_id=v_uid and status='active';

  if not found then raise exception 'You are not an active member of this room.'; end if;
end;
$function$;

create or replace function public.close_game_room_session(p_room_session_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in to close this room.'; end if;

  update public.game_room_sessions
  set status='closed',closed_at=clock_timestamp()
  where id=p_room_session_id and created_by=v_uid and status='open';

  if not found then raise exception 'Only the room creator can close an open room.'; end if;

  update public.game_challenges
  set status='cancelled',responded_at=clock_timestamp(),queue_position=null
  where room_session_id=p_room_session_id and status in ('pending','accepted');
end;
$function$;

create or replace function public.get_game_room_session(p_room_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception 'Sign in to view this room.'; end if;
  if not exists (
    select 1 from public.game_room_members
    where room_session_id=p_room_session_id and user_id=v_uid and status='active'
  ) then raise exception 'Join this room to view its details.'; end if;

  select jsonb_build_object(
    'id',s.id,'title',s.title,'created_by',s.created_by,
    'room_code',s.room_code,'status',s.status,
    'expires_at',s.expires_at,'created_at',s.created_at,
    'members',coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id',m.user_id,'display_name',p.display_name,
        'avatar_url',p.avatar_url,'member_role',m.member_role,
        'status',m.status,'joined_at',m.joined_at
      ) order by m.joined_at nulls last)
      from public.game_room_members m
      join public.profiles p on p.id=m.user_id
      where m.room_session_id=s.id and m.status='active'
    ),'[]'::jsonb)
  ) into v_result
  from public.game_room_sessions s where s.id=p_room_session_id;

  return v_result;
end;
$function$;

revoke all on function public.create_game_room_session(text,integer) from public,anon;
revoke all on function public.join_game_room_session(text) from public,anon;
revoke all on function public.invite_game_room_member(uuid,uuid) from public,anon;
revoke all on function public.accept_game_room_invitation(uuid) from public,anon;
revoke all on function public.leave_game_room_session(uuid) from public,anon;
revoke all on function public.close_game_room_session(uuid) from public,anon;
revoke all on function public.get_game_room_session(uuid) from public,anon;

grant execute on function public.create_game_room_session(text,integer) to authenticated;
grant execute on function public.join_game_room_session(text) to authenticated;
grant execute on function public.invite_game_room_member(uuid,uuid) to authenticated;
grant execute on function public.accept_game_room_invitation(uuid) to authenticated;
grant execute on function public.leave_game_room_session(uuid) to authenticated;
grant execute on function public.close_game_room_session(uuid) to authenticated;
grant execute on function public.get_game_room_session(uuid) to authenticated;

