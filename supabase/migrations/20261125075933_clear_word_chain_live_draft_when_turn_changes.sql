
create or replace function private.clear_word_chain_draft_on_turn_change()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if old.game_code='word_chain'
     and new.game_code='word_chain'
     and old.game_state->>'current_turn_user_id' is distinct from new.game_state->>'current_turn_user_id' then
    new.game_state:=new.game_state-'live_draft'-'live_draft_user_id'-'live_draft_updated_at';
  end if;
  return new;
end
$function$;

drop trigger if exists clear_word_chain_draft_on_turn_change on public.matches;
create trigger clear_word_chain_draft_on_turn_change
before update of game_state on public.matches
for each row execute function private.clear_word_chain_draft_on_turn_change();
