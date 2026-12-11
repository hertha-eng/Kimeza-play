create or replace function public.finish_word_chain_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
  v_p public.match_participants%rowtype;
  v_a uuid; v_b uuid; v_count_a integer; v_count_b integer; v_winner uuid;
  v_fellowship_room_id uuid; v_challenge_id uuid;
begin
  select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
  if not found then raise exception 'Game not found.'; end if;
  if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then
    raise exception 'Only players in this room can finish the match.';
  end if;
  if v_match.status='completed' then return private.word_chain_room_payload(p_match_id); end if;
  if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
  if (v_match.game_state->>'match_deadline')::timestamptz>clock_timestamp() then
    raise exception 'The match timer has not ended.';
  end if;

  select user_id into v_a from public.match_participants where match_id=p_match_id order by joined_at limit 1;
  select user_id into v_b from public.match_participants where match_id=p_match_id and user_id<>v_a limit 1;
  select count(*) into v_count_a from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'user_id'=v_a::text;
  select count(*) into v_count_b from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'user_id'=v_b::text;
  v_winner:=case when v_count_a>v_count_b then v_a when v_count_b>v_count_a then v_b else null end;

  update public.matches set status='completed',ended_at=clock_timestamp(),
    game_state=game_state||jsonb_build_object('winner_user_id',v_winner,'end_reason','time_limit',
    'completed_at',clock_timestamp(),'final_counts',jsonb_build_object(v_a::text,v_count_a,v_b::text,v_count_b))
  where id=p_match_id;

  for v_p in select * from public.match_participants where match_id=p_match_id loop
    insert into public.score_ledger(match_id,participant_id,player_id,points,score_type,destination_scope,destination_entity_id,rule_version,idempotency_key)
    values(p_match_id,v_p.id,v_p.user_id,case when v_winner is null then 1 when v_p.user_id=v_winner then 3 else 0 end,
      'word_chain_match','none',null,v_match.rule_version,'word-chain:'||p_match_id::text||':'||v_p.user_id::text)
    on conflict(idempotency_key) do nothing;
  end loop;

  v_fellowship_room_id := nullif(v_match.game_state->>'fellowship_room_id','')::uuid;
  v_challenge_id := nullif(v_match.game_state->>'fellowship_challenge_id','')::uuid;
  if v_fellowship_room_id is not null then
    update public.fellowship_challenges set status='completed'::public.fellowship_challenge_status,responded_at=clock_timestamp()
    where id=v_challenge_id and match_id=p_match_id;
    update public.fellowship_rooms set status='social' where id=v_fellowship_room_id and status='active_game';
    perform public.advance_fellowship_challenge_queue(v_fellowship_room_id);
  end if;
  return private.word_chain_room_payload(p_match_id);
end;
$$;
revoke all on function public.finish_word_chain_match(uuid) from public,anon;
grant execute on function public.finish_word_chain_match(uuid) to authenticated;