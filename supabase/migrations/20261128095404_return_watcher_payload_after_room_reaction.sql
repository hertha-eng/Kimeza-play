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

  select * into v_match from public.matches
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
  ) then raise exception 'Join this room as a player or watcher before reacting.'; end if;

  insert into private.word_chain_reactions(match_id,user_id,reaction)
  values(p_match_id,auth.uid(),p_reaction);

  delete from private.word_chain_reactions
  where match_id=p_match_id
    and id not in (
      select id from private.word_chain_reactions
      where match_id=p_match_id order by created_at desc limit 30
    );

  if exists (
    select 1 from public.match_participants
    where match_id=p_match_id and user_id=auth.uid()
  ) then
    return private.word_chain_room_payload(p_match_id);
  end if;

  return public.watch_game_room_match(p_match_id);
end;
$function$;

