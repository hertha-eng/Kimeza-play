create table public.game_challenges (
  id uuid primary key default gen_random_uuid(),
  room_session_id uuid not null references public.game_room_sessions(id) on delete cascade,
  game_code text not null,
  challenger_id uuid not null references public.profiles(id),
  challenged_id uuid not null references public.profiles(id),
  status text not null default 'pending'
    check (status in ('pending','accepted','declined','cancelled','expired','launched')),
  queue_position integer,
  created_at timestamptz not null default clock_timestamp(),
  responded_at timestamptz,
  accepted_at timestamptz,
  launched_at timestamptz,
  launched_match_id uuid references public.matches(id) on delete set null,
  constraint game_challenges_distinct_players check (challenger_id <> challenged_id),
  constraint game_challenges_valid_game_code check (length(trim(game_code)) between 1 and 50),
  constraint game_challenges_queue_state check (
    (status in ('accepted','launched') and queue_position is not null and accepted_at is not null)
    or (status not in ('accepted','launched') and queue_position is null)
  )
);

create index game_challenges_room_queue_idx
  on public.game_challenges(room_session_id, status, queue_position, accepted_at);

create index game_challenges_recipient_idx
  on public.game_challenges(challenged_id, status, created_at desc);

create unique index game_challenges_one_pending_pair
  on public.game_challenges(room_session_id, game_code, challenger_id, challenged_id)
  where status = 'pending';

create unique index game_challenges_one_active_match_per_challenge
  on public.game_challenges(launched_match_id)
  where launched_match_id is not null;

alter table public.game_challenges enable row level security;
revoke all on table public.game_challenges from anon, authenticated;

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
  if p_challenged_id is null or p_challenged_id = v_uid then
    raise exception 'Choose another room member to challenge.';
  end if;
  if length(v_game_code) not between 1 and 50 then
    raise exception 'Choose a valid game.';
  end if;

  select * into v_session
  from public.game_room_sessions
  where id = p_room_session_id
  for update;

  if not found or v_session.status <> 'open' then
    raise exception 'This game room is closed.';
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id = p_room_session_id
      and user_id = v_uid and status = 'active'
  ) then raise exception 'Join this room before challenging someone.'; end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id = p_room_session_id
      and user_id = p_challenged_id and status = 'active'
  ) then raise exception 'That member is not currently in this room.'; end if;

  if not exists (
    select 1 from public.club_memberships
    where user_id = v_uid and status = 'active'::public.membership_status
  ) or not exists (
    select 1 from public.club_memberships
    where user_id = p_challenged_id and status = 'active'::public.membership_status
  ) then raise exception 'Both members must have an active club membership.'; end if;

  insert into public.game_challenges(
    room_session_id,game_code,challenger_id,challenged_id,status
  )
  values(p_room_session_id,v_game_code,v_uid,p_challenged_id,'pending')
  returning * into v_challenge;

  return jsonb_build_object(
    'id',v_challenge.id,
    'room_session_id',v_challenge.room_session_id,
    'game_code',v_challenge.game_code,
    'challenger_id',v_challenge.challenger_id,
    'challenged_id',v_challenge.challenged_id,
    'status',v_challenge.status,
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
begin
  if v_uid is null then raise exception 'Sign in to respond to this challenge.'; end if;

  select * into v_challenge
  from public.game_challenges
  where id = p_challenge_id
  for update;

  if not found then raise exception 'Challenge not found.'; end if;
  if v_challenge.challenged_id <> v_uid then
    raise exception 'Only the invited member can respond to this challenge.';
  end if;
  if v_challenge.status <> 'pending' then
    raise exception 'This challenge is no longer awaiting a response.';
  end if;

  select * into v_session
  from public.game_room_sessions
  where id = v_challenge.room_session_id
  for update;

  if not found or v_session.status <> 'open' then
    update public.game_challenges
      set status = 'expired', responded_at = clock_timestamp()
      where id = p_challenge_id;
    raise exception 'This game room is no longer open.';
  end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id = v_challenge.room_session_id
      and user_id = v_challenge.challenger_id and status = 'active'
  ) or not exists (
    select 1 from public.game_room_members
    where room_session_id = v_challenge.room_session_id
      and user_id = v_uid and status = 'active'
  ) then
    update public.game_challenges
      set status = 'expired', responded_at = clock_timestamp()
      where id = p_challenge_id;
    raise exception 'Both members must still be in the room to accept this challenge.';
  end if;

  if p_accept then
    select coalesce(max(queue_position),0) + 1
      into v_position
    from public.game_challenges
    where room_session_id = v_challenge.room_session_id
      and status in ('accepted','launched');

    update public.game_challenges
      set status = 'accepted',
          queue_position = v_position,
          accepted_at = clock_timestamp(),
          responded_at = clock_timestamp()
      where id = p_challenge_id
    returning * into v_challenge;
  else
    update public.game_challenges
      set status = 'declined', responded_at = clock_timestamp()
      where id = p_challenge_id
    returning * into v_challenge;
  end if;

  return jsonb_build_object(
    'id',v_challenge.id,
    'room_session_id',v_challenge.room_session_id,
    'game_code',v_challenge.game_code,
    'challenger_id',v_challenge.challenger_id,
    'challenged_id',v_challenge.challenged_id,
    'status',v_challenge.status,
    'queue_position',v_challenge.queue_position,
    'accepted_at',v_challenge.accepted_at,
    'responded_at',v_challenge.responded_at
  );
end;
$function$;

create or replace function public.get_game_room_challenges(p_room_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception 'Sign in to view room challenges.'; end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id = p_room_session_id
      and user_id = v_uid and status = 'active'
  ) then raise exception 'Join this room to view its challenges.'; end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id',c.id,
      'game_code',c.game_code,
      'challenger_id',c.challenger_id,
      'challenger_name',pc.display_name,
      'challenged_id',c.challenged_id,
      'challenged_name',pt.display_name,
      'status',c.status,
      'queue_position',c.queue_position,
      'created_at',c.created_at,
      'accepted_at',c.accepted_at,
      'launched_at',c.launched_at,
      'launched_match_id',c.launched_match_id
    )
    order by
      case when c.status in ('accepted','launched') then 0 else 1 end,
      c.queue_position nulls last,
      c.created_at
  ),'[]'::jsonb)
  into v_result
  from public.game_challenges c
  join public.profiles pc on pc.id = c.challenger_id
  join public.profiles pt on pt.id = c.challenged_id
  where c.room_session_id = p_room_session_id
    and c.status in ('pending','accepted','launched');

  return v_result;
end;
$function$;

revoke all on function public.create_game_challenge(uuid,text,uuid) from public,anon;
revoke all on function public.respond_game_challenge(uuid,boolean) from public,anon;
revoke all on function public.get_game_room_challenges(uuid) from public,anon;

grant execute on function public.create_game_challenge(uuid,text,uuid) to authenticated;
grant execute on function public.respond_game_challenge(uuid,boolean) to authenticated;
grant execute on function public.get_game_room_challenges(uuid) to authenticated;

