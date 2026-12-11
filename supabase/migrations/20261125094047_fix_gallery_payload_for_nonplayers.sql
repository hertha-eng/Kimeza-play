create or replace function public.watch_fellowship_word_chain_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to watch the match.'; end if;

  select nullif(m.game_state->>'fellowship_room_id','')::uuid
    into v_room_id
  from public.matches m
  where m.id=p_match_id and m.game_code='word_chain';

  if not found or v_room_id is null then raise exception 'This is not a fellowship match.'; end if;
  if not private.is_active_fellowship_member(v_room_id) then
    raise exception 'Join this fellowship room to watch its match.';
  end if;

  return (
    select jsonb_build_object(
      'id',m.id,'title',m.title,'game_code',m.game_code,'status',m.status,
      'room_code',m.room_code,'max_players',m.max_players,
      'turn_duration_seconds',m.turn_duration_seconds,
      'match_duration_seconds',m.match_duration_seconds,'game_state',m.game_state,
      'players',coalesce((
        select jsonb_agg(jsonb_build_object('user_id',mp.user_id,'display_name',p.display_name,'joined_at',mp.joined_at) order by mp.joined_at)
        from public.match_participants mp join public.profiles p on p.id=mp.user_id where mp.match_id=m.id
      ),'[]'::jsonb)
    )
    from public.matches m where m.id=p_match_id
  );
end;
$$;
revoke all on function public.watch_fellowship_word_chain_match(uuid) from public, anon;
grant execute on function public.watch_fellowship_word_chain_match(uuid) to authenticated;