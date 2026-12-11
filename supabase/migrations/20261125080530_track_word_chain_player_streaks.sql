
create or replace function private.track_word_chain_streaks()
returns trigger language plpgsql set search_path to ''
as $function$
declare v_old_words integer; v_new_words integer; v_player text; v_streaks jsonb;
begin
 if old.game_code<>'word_chain' or new.game_code<>'word_chain' then return new; end if;
 v_old_words:=jsonb_array_length(coalesce(old.game_state->'words','[]'::jsonb));
 v_new_words:=jsonb_array_length(coalesce(new.game_state->'words','[]'::jsonb));
 v_streaks:=coalesce(old.game_state->'streaks','{}'::jsonb);
 if v_new_words>v_old_words then
   v_player:=new.game_state->'words'->(v_new_words-1)->>'user_id';
   v_streaks:=jsonb_set(v_streaks,array[v_player],to_jsonb(coalesce((v_streaks->>v_player)::integer,0)+1),true);
 elsif old.game_state->>'current_turn_user_id' is distinct from new.game_state->>'current_turn_user_id'
   and old.game_state->>'current_turn_user_id' is not null then
   v_player:=old.game_state->>'current_turn_user_id';
   v_streaks:=jsonb_set(v_streaks,array[v_player],to_jsonb(0),true);
 end if;
 new.game_state:=new.game_state||jsonb_build_object('streaks',v_streaks);
 return new;
end
$function$;
drop trigger if exists track_word_chain_streaks on public.matches;
create trigger track_word_chain_streaks before update of game_state on public.matches
for each row execute function private.track_word_chain_streaks();
