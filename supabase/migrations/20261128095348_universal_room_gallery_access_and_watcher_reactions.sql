create or replace function public.watch_game_room_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_match public.matches%rowtype;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'Sign in to watch this match.'; end if;

  select * into v_match
  from public.matches
  where id=p_match_id and room_session_id is not null and game_code='word_chain';

  if not found then raise exception 'This is not a universal-room Word Chain match.'; end if;

  if not exists (
    select 1 from public.game_room_members
    where room_session_id=v_match.room_session_id
      and user_id=v_uid and status='active'
  ) then raise exception 'Join the shared game room to watch this match.'; end if;

  select jsonb_build_object(
    'id',m.id,
    'title',m.title,
    'game_code',m.game_code,
    'status',m.status,
    'room_code',m.room_code,
    'room_session_id',m.room_session_id,
    'max_players',m.max_players,
    'turn_duration_seconds',m.turn_duration_seconds,
    'match_duration_seconds',m.match_duration_seconds,
    'game_state',m.game_state,
    'players',coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id',mp.user_id,
        'display_name',p.display_name,
        'joined_at',mp.joined_at
      ) order by mp.joined_at)
      from public.match_participants mp
      join public.profiles p on p.id=mp.user_id
      where mp.match_id=m.id
    ),'[]'::jsonb),
    'reactions',coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id',r.user_id,
        'reaction',r.reaction,
        'created_at',r.created_at
      ) order by r.created_at desc)
      from private.word_chain_reactions r
      where r.match_id=m.id
    ),'[]'::jsonb)
  ) into v_result
  from public.matches m
  where m.id=p_match_id;

  return v_result;
end;
$function$;

create or replace function public.send_word_chain_reaction(
  p_match_id uuid,
  p_reaction text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_match public.matches%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to react.'; end if;
  if p_reaction not in ('🔥','😂','👏','😮','💪','❤️') then
    raise exception 'Reaction not supported.';
  end if;

  select * into v_match
  from public.matches
  where id=p_match_id and game_code='word_chain'
  for update;

  if not found or v_match.status not in ('open','in_progress') then
    raise exception 'Reactions are available while the room match is active.';
  end if;

  if not exists (
    select 1 from public.match_participants
    where match_id=p_match_id and user_id=auth.uid()
  ) and not exists (
    select 1 from public.game_room_members
    where room_session_id=v_match.room_session_id
      and user_id=auth.uid() and status='active'
  ) then
    raise exception 'Join this room as a player or watcher before reacting.';
  end if;

  insert into private.word_chain_reactions(match_id,user_id,reaction)
  values(p_match_id,auth.uid(),p_reaction);

  delete from private.word_chain_reactions
  where match_id=p_match_id
    and id not in (
      select id from private.word_chain_reactions
      where match_id=p_match_id
      order by created_at desc limit 30
    );

  return private.word_chain_room_payload(p_match_id);
end;
$function$;

revoke all on function public.watch_game_room_match(uuid) from public,anon;
grant execute on function public.watch_game_room_match(uuid) to authenticated;

