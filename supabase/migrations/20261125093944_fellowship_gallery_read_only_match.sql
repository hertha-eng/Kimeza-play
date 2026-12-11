create or replace function public.watch_fellowship_word_chain_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room_id uuid;
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to watch the match.';
  end if;

  select nullif(m.game_state->>'fellowship_room_id','')::uuid, m.status
    into v_room_id, v_status
  from public.matches m
  where m.id = p_match_id and m.game_code = 'word_chain';

  if not found or v_room_id is null then
    raise exception 'This is not a fellowship match.';
  end if;

  if not private.is_active_fellowship_member(v_room_id) then
    raise exception 'Join this fellowship room to watch its match.';
  end if;

  return private.word_chain_room_payload(p_match_id);
end;
$$;

revoke all on function public.watch_fellowship_word_chain_match(uuid) from public, anon;
grant execute on function public.watch_fellowship_word_chain_match(uuid) to authenticated;