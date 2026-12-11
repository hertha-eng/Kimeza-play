create or replace function public.pass_word_chain_turn(p_match_id uuid,p_reason text default 'timeout')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_players uuid[]; v_next uuid; v_now timestamptz:=clock_timestamp(); v_missed jsonb;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found or v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then raise exception 'Only players in this room can pass a turn.'; end if;
 if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then raise exception 'Only the active player can pass this turn.'; end if;
 if p_reason='timeout' and (v_match.game_state->>'turn_deadline')::timestamptz>v_now then raise exception 'The turn has not expired.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz<=v_now then return public.finish_word_chain_match(p_match_id); end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=auth.uid() then v_players[2] else v_players[1] end;
 v_missed:=coalesce(v_match.game_state->'missed_turns','{}'::jsonb);
 v_missed:=jsonb_set(v_missed,array[auth.uid()::text],to_jsonb(coalesce((v_missed->>auth.uid()::text)::integer,0)+1),true);
 update public.matches set game_state=game_state||jsonb_build_object('current_turn_user_id',v_next,'turn_started_at',v_now,
 'typing_deadline',v_now+interval '3 seconds','turn_deadline',least(v_now+interval '10 seconds',(v_match.game_state->>'match_deadline')::timestamptz),
 'typing_started_by_user',false,'missed_turns',v_missed,'last_turn_result',p_reason) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;
revoke all on function public.pass_word_chain_turn(uuid,text) from public,anon;
grant execute on function public.pass_word_chain_turn(uuid,text) to authenticated;
