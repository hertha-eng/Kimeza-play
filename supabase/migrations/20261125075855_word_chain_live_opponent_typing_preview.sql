
create or replace function public.update_word_chain_draft(p_match_id uuid, p_draft text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare v_match public.matches%rowtype; v_clean text;
begin
  select * into v_match
  from public.matches
  where id=p_match_id and game_code='word_chain'
  for update;

  if not found or v_match.status<>'in_progress' then
    raise exception 'This game is not in progress.';
  end if;

  if not exists (
    select 1 from public.match_participants
    where match_id=p_match_id and user_id=auth.uid()
  ) then
    raise exception 'Only players in this room can share typing progress.';
  end if;

  if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then
    raise exception 'Only the active player can share a draft.';
  end if;

  if coalesce((v_match.game_state->>'typing_started_by_user')::boolean,false)=false then
    raise exception 'Start typing before sharing your draft.';
  end if;

  if (v_match.game_state->>'turn_deadline') is null
     or (v_match.game_state->>'turn_deadline')::timestamptz<=clock_timestamp() then
    raise exception 'Your turn has expired.';
  end if;

  v_clean:=left(regexp_replace(coalesce(p_draft,''),'[^a-zA-Z]','','g'),24);

  update public.matches
  set game_state=game_state||jsonb_build_object(
    'live_draft',v_clean,
    'live_draft_user_id',auth.uid(),
    'live_draft_updated_at',clock_timestamp()
  )
  where id=p_match_id;

  return private.word_chain_room_payload(p_match_id);
end
$function$;

revoke all on function public.update_word_chain_draft(uuid,text) from public, anon;
grant execute on function public.update_word_chain_draft(uuid,text) to authenticated;
