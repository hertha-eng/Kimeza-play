# Archived pre-reconciliation migration sources (continued)

These files were present in the feature branch before the migration history was reconciled against Supabase. They are retained here for reference; they are not active Supabase CLI migrations. The original pre-archive copies are also available in Git history before the migration reconciliation commit.

## 20261124141000_word_chain_room_payload_and_rpc_cleanup.sql

````sql
drop function if exists public.create_word_chain_room(text,integer);
create or replace function private.word_chain_room_payload(p_match_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
 select jsonb_build_object('id',m.id,'title',m.title,'game_code',m.game_code,'status',m.status,
 'room_code',m.room_code,'max_players',m.max_players,'turn_duration_seconds',m.turn_duration_seconds,
 'match_duration_seconds',m.match_duration_seconds,'game_state',m.game_state,
 'players',coalesce((select jsonb_agg(jsonb_build_object('user_id',mp.user_id,'display_name',p.display_name,'joined_at',mp.joined_at) order by mp.joined_at)
 from public.match_participants mp join public.profiles p on p.id=mp.user_id where mp.match_id=m.id),'[]'::jsonb))
 from public.matches m where m.id=p_match_id and exists(select 1 from public.match_participants mine where mine.match_id=m.id and mine.user_id=auth.uid())
$$;

````

## 20261124142000_word_chain_auto_submit_grace_window.sql

````sql
create or replace function public.submit_word_chain_word(p_match_id uuid,p_word text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_word text; v_words jsonb; v_last text; v_next uuid; v_players uuid[]; v_now timestamptz:=clock_timestamp(); v_started timestamptz;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz<=v_now then raise exception 'The match time has ended.'; end if;
 if (v_match.game_state->>'current_turn_user_id')::uuid<>auth.uid() then raise exception 'It is not your turn yet.'; end if;
 if (v_match.game_state->>'turn_deadline')::timestamptz+interval '2 seconds'<v_now then raise exception 'Your 10-second turn has expired.'; end if;
 if coalesce((v_match.game_state->>'typing_started_by_user')::boolean,false)=false then raise exception 'Start typing within the first 3 seconds.'; end if;
 v_word:=lower(trim(coalesce(p_word,'')));
 if v_word !~ '^[a-z]{2,24}$' then raise exception 'Enter one English word using 2 to 24 letters.'; end if;
 if not exists(select 1 from public.word_chain_dictionary d where d.word=v_word) then raise exception 'That word has not been verified in the English dictionary.'; end if;
 v_words:=coalesce(v_match.game_state->'words','[]'::jsonb);
 if exists(select 1 from jsonb_array_elements(v_words) e where e->>'word'=v_word) then raise exception 'That word has already been used.'; end if;
 if jsonb_array_length(v_words)>0 then
   select e->>'word' into v_last from jsonb_array_elements(v_words) e order by (e->>'turn')::integer desc limit 1;
   if right(v_last,1)<>left(v_word,1) then raise exception 'Your word must start with the last letter of %.',v_last; end if;
 end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=auth.uid() then v_players[2] else v_players[1] end;
 v_started:=(v_match.game_state->>'turn_started_at')::timestamptz;
 v_words:=v_words||jsonb_build_array(jsonb_build_object('word',v_word,'user_id',auth.uid(),'turn',jsonb_array_length(v_words)+1,'played_at',v_now,'response_ms',greatest(0,(extract(epoch from (v_now-v_started))*1000)::integer)));
 update public.matches set game_state=game_state||jsonb_build_object('words',v_words,'current_turn_user_id',v_next,'turn_number',jsonb_array_length(v_words)+1,'turn_started_at',v_now,
 'typing_deadline',v_now+interval '3 seconds','turn_deadline',least(v_now+interval '10 seconds',(v_match.game_state->>'match_deadline')::timestamptz),'typing_started_by_user',false) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;
create or replace function public.expire_word_chain_turn(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_match public.matches%rowtype; v_next uuid; v_players uuid[]; v_now timestamptz:=clock_timestamp(); v_missed jsonb;
begin
 select * into v_match from public.matches where id=p_match_id and game_code='word_chain' for update;
 if not found then raise exception 'Game not found.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then raise exception 'Only players in this room can advance its turn.'; end if;
 if v_match.status='completed' then return private.word_chain_room_payload(p_match_id); end if;
 if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
 if (v_match.game_state->>'match_deadline')::timestamptz<=v_now then return public.finish_word_chain_match(p_match_id); end if;
 if (v_match.game_state->>'turn_deadline')::timestamptz+interval '2 seconds'>v_now then raise exception 'The current turn has not expired.'; end if;
 select array_agg(user_id order by joined_at) into v_players from public.match_participants where match_id=p_match_id;
 v_next:=case when v_players[1]=(v_match.game_state->>'current_turn_user_id')::uuid then v_players[2] else v_players[1] end;
 v_missed:=coalesce(v_match.game_state->'missed_turns','{}'::jsonb);
 v_missed:=jsonb_set(v_missed,array[(v_match.game_state->>'current_turn_user_id')],to_jsonb(coalesce((v_missed->>(v_match.game_state->>'current_turn_user_id'))::integer,0)+1),true);
 update public.matches set game_state=game_state||jsonb_build_object('current_turn_user_id',v_next,'turn_started_at',v_now,'typing_deadline',v_now+interval '3 seconds',
 'turn_deadline',least(v_now+interval '10 seconds',(v_match.game_state->>'match_deadline')::timestamptz),'typing_started_by_user',false,'missed_turns',v_missed) where id=p_match_id;
 return private.word_chain_room_payload(p_match_id);
end $$;

````

## 202611250001_fellowship_room_discovery.sql

````sql
-- Secure discovery for authenticated Kimeza members who are not yet in a room.
-- Returns only public room metadata; room conversations and member details remain protected.
create or replace function public.list_open_fellowship_rooms()
returns table (
  id uuid,
  club_id uuid,
  title text,
  status text,
  break_duration_seconds integer,
  opened_at timestamptz,
  club_name text,
  member_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  return query
  select
    r.id,
    r.club_id,
    r.title,
    r.status::text,
    r.break_duration_seconds,
    r.opened_at,
    c.name as club_name,
    count(m.user_id) filter (where m.left_at is null) as member_count
  from public.fellowship_rooms r
  join public.clubs c on c.id = r.club_id
  left join public.fellowship_room_members m on m.room_id = r.id
  where r.status <> 'closed'
    and c.status = 'approved'
  group by r.id, r.club_id, r.title, r.status, r.break_duration_seconds, r.opened_at, c.name
  order by r.opened_at desc
  limit 50;
end;
$$;

revoke all on function public.list_open_fellowship_rooms() from public, anon;
grant execute on function public.list_open_fellowship_rooms() to authenticated;

````

## 202611250002_fellowship_challenge_queue_lifecycle.sql

````sql
-- Managed fellowship challenge queue with single-recipient offers and expiry.
alter table public.fellowship_challenges
  add column if not exists offered_to_id uuid references auth.users(id) on delete set null;

create index if not exists fellowship_challenges_room_status_position_idx
  on public.fellowship_challenges(room_id, status, queue_position);

create or replace function public.advance_fellowship_challenge_queue(p_room_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.fellowship_rooms%rowtype;
  v_ch public.fellowship_challenges%rowtype;
  v_target uuid;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=v_uid and left_at is null) then
    raise exception 'Join the room before advancing its queue.';
  end if;
  select * into v_room from public.fellowship_rooms where id=p_room_id for update;
  if not found or v_room.status <> 'social' then return null; end if;

  update public.fellowship_challenges
  set status='expired'::public.fellowship_challenge_status, responded_at=now()
  where room_id=p_room_id and status='offered' and expires_at<=now();

  if exists(select 1 from public.fellowship_challenges where room_id=p_room_id and status='offered') then
    select * into v_ch from public.fellowship_challenges
    where room_id=p_room_id and status='offered' order by offered_at limit 1;
    return v_ch.id;
  end if;
  if exists(select 1 from public.fellowship_challenges where room_id=p_room_id and status='accepted') then return null; end if;

  loop
    select * into v_ch from public.fellowship_challenges
    where room_id=p_room_id and status='queued'
    order by queue_position,created_at limit 1 for update;
    if not found then return null; end if;

    if v_ch.challenged_id is not null then
      v_target:=v_ch.challenged_id;
    else
      select rm.user_id into v_target from public.fellowship_room_members rm
      where rm.room_id=p_room_id and rm.left_at is null and rm.user_id<>v_ch.challenger_id
      order by rm.joined_at,rm.user_id limit 1;
    end if;

    if v_target is null or not exists(select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=v_target and left_at is null) then
      update public.fellowship_challenges set status='expired'::public.fellowship_challenge_status,responded_at=now() where id=v_ch.id;
      continue;
    end if;

    update public.fellowship_challenges
    set status='offered'::public.fellowship_challenge_status,offered_to_id=v_target,
        offered_at=now(),expires_at=now()+interval '25 seconds'
    where id=v_ch.id;
    return v_ch.id;
  end loop;
end;
$$;
revoke all on function public.advance_fellowship_challenge_queue(uuid) from public,anon;
grant execute on function public.advance_fellowship_challenge_queue(uuid) to authenticated;

create or replace function public.queue_fellowship_challenge(p_room_id uuid,p_game_code text,p_challenged_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid; v_pos integer;
begin
  if auth.uid() is null then raise exception 'Sign in to request a match.'; end if;
  if not exists(select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=auth.uid() and left_at is null) then raise exception 'Join the room before requesting a match.'; end if;
  if p_challenged_id=auth.uid() then raise exception 'You cannot challenge yourself.'; end if;
  if p_challenged_id is not null and not exists(select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=p_challenged_id and left_at is null) then raise exception 'That player is not in this room.'; end if;
  if not exists(select 1 from public.fellowship_rooms where id=p_room_id and status='social') then raise exception 'Challenges can only be queued during the social break.'; end if;
  if length(trim(coalesce(p_game_code,'')))=0 or length(trim(p_game_code))>50 then raise exception 'Choose a valid game.'; end if;
  perform 1 from public.fellowship_rooms where id=p_room_id for update;
  select coalesce(max(queue_position),0)+1 into v_pos from public.fellowship_challenges
  where room_id=p_room_id and status in ('queued','offered','accepted');
  insert into public.fellowship_challenges(room_id,challenger_id,challenged_id,game_code,queue_position)
  values(p_room_id,auth.uid(),p_challenged_id,lower(trim(p_game_code)),v_pos) returning id into v_id;
  perform public.advance_fellowship_challenge_queue(p_room_id);
  return v_id;
end;
$$;
revoke all on function public.queue_fellowship_challenge(uuid,text,uuid) from public,anon;
grant execute on function public.queue_fellowship_challenge(uuid,text,uuid) to authenticated;

create or replace function public.respond_fellowship_challenge(p_challenge_id uuid,p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_ch public.fellowship_challenges%rowtype;
begin
  select * into v_ch from public.fellowship_challenges where id=p_challenge_id for update;
  if not found then raise exception 'Challenge not found.'; end if;
  if auth.uid() is null or v_ch.offered_to_id is distinct from auth.uid() then raise exception 'This offer is not assigned to you.'; end if;
  if v_ch.status<>'offered' or v_ch.expires_at is null or v_ch.expires_at<=now() then raise exception 'This offer has expired.'; end if;
  if not exists(select 1 from public.fellowship_room_members where room_id=v_ch.room_id and user_id=auth.uid() and left_at is null) then raise exception 'Join the room before responding.'; end if;
  update public.fellowship_challenges
  set status=case when p_accept then 'accepted'::public.fellowship_challenge_status else 'declined'::public.fellowship_challenge_status end,
      responded_at=now()
  where id=p_challenge_id;
  if not p_accept then perform public.advance_fellowship_challenge_queue(v_ch.room_id); end if;
end;
$$;
revoke all on function public.respond_fellowship_challenge(uuid,boolean) from public,anon;
grant execute on function public.respond_fellowship_challenge(uuid,boolean) to authenticated;

````

## 202611250003_fellowship_word_chain_match_cycle.sql

````sql
-- Launch accepted fellowship challenges in the existing Word Chain engine.
create or replace function public.launch_accepted_fellowship_challenge(p_challenge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ch public.fellowship_challenges%rowtype;
  v_room public.fellowship_rooms%rowtype;
  v_match public.matches%rowtype;
  v_code text;
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  select * into v_ch from public.fellowship_challenges where id=p_challenge_id for update;
  if not found then raise exception 'Challenge not found.'; end if;
  if v_ch.status<>'accepted' then raise exception 'This challenge has not been accepted.'; end if;
  if auth.uid() not in (v_ch.challenger_id,v_ch.offered_to_id) then raise exception 'Only the two players can launch this match.'; end if;
  if v_ch.match_id is not null then return private.word_chain_room_payload(v_ch.match_id); end if;
  if v_ch.game_code<>'word_chain' then raise exception 'This game is not connected to the live match engine yet.'; end if;
  select * into v_room from public.fellowship_rooms where id=v_ch.room_id for update;
  if not found or v_room.status<>'social' then raise exception 'The fellowship room is not ready to start a match.'; end if;
  if not exists(select 1 from public.fellowship_room_members where room_id=v_ch.room_id and user_id=v_ch.challenger_id and left_at is null)
    or not exists(select 1 from public.fellowship_room_members where room_id=v_ch.room_id and user_id=v_ch.offered_to_id and left_at is null) then
    raise exception 'Both players must still be present in the fellowship room.';
  end if;
  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.matches where room_code=v_code);
  end loop;
  insert into public.matches(title,game_code,status,is_official,created_by,room_code,max_players,turn_duration_seconds,match_duration_seconds,game_state)
  values(left(v_room.title||' • Word Chain',60),'word_chain','open',false,v_ch.challenger_id,v_code,2,10,300,
    jsonb_build_object('words','[]'::jsonb,'current_turn_user_id',v_ch.challenger_id,'turn_number',1,'started',false,
      'fellowship_room_id',v_room.id,'fellowship_challenge_id',v_ch.id))
  returning * into v_match;
  insert into public.match_participants(match_id,user_id,representation)
  values(v_match.id,v_ch.challenger_id,'none'),(v_match.id,v_ch.offered_to_id,'none');
  update public.fellowship_challenges set match_id=v_match.id where id=v_ch.id;
  update public.fellowship_rooms set status='active_game' where id=v_room.id;
  return private.word_chain_room_payload(v_match.id);
end;
$$;
revoke all on function public.launch_accepted_fellowship_challenge(uuid) from public,anon;
grant execute on function public.launch_accepted_fellowship_challenge(uuid) to authenticated;

-- Return fellowship rooms to their social phase when a linked Word Chain match ends.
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
  if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then raise exception 'Only players in this room can finish the match.'; end if;
  if v_match.status='completed' then return private.word_chain_room_payload(p_match_id); end if;
  if v_match.status<>'in_progress' then raise exception 'This game is not in progress.'; end if;
  if (v_match.game_state->>'match_deadline')::timestamptz>clock_timestamp() then raise exception 'The match timer has not ended.'; end if;
  select user_id into v_a from public.match_participants where match_id=p_match_id order by joined_at limit 1;
  select user_id into v_b from public.match_participants where match_id=p_match_id and user_id<>v_a limit 1;
  select count(*) into v_count_a from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'user_id'=v_a::text;
  select count(*) into v_count_b from jsonb_array_elements(coalesce(v_match.game_state->'words','[]'::jsonb)) e where e->>'user_id'=v_b::text;
  v_winner:=case when v_count_a>v_count_b then v_a when v_count_b>v_count_a then v_b else null end;
  update public.matches set status='completed',ended_at=clock_timestamp(),
    game_state=game_state||jsonb_build_object('winner_user_id',v_winner,'end_reason','time_limit','completed_at',clock_timestamp(),
    'final_counts',jsonb_build_object(v_a::text,v_count_a,v_b::text,v_count_b)) where id=p_match_id;
  for v_p in select * from public.match_participants where match_id=p_match_id loop
    insert into public.score_ledger(match_id,participant_id,player_id,points,score_type,destination_scope,destination_entity_id,rule_version,idempotency_key)
    values(p_match_id,v_p.id,v_p.user_id,case when v_winner is null then 1 when v_p.user_id=v_winner then 3 else 0 end,
      'word_chain_match','none',null,v_match.rule_version,'word-chain:'||p_match_id::text||':'||v_p.user_id::text)
    on conflict(idempotency_key) do nothing;
  end loop;
  v_fellowship_room_id:=nullif(v_match.game_state->>'fellowship_room_id','')::uuid;
  v_challenge_id:=nullif(v_match.game_state->>'fellowship_challenge_id','')::uuid;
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

````

## 202611250004_align_word_chain_timer.sql

````sql
-- Align the Word Chain database turn duration with the 30-second game UI.
create or replace function public.create_word_chain_room(
  p_title text default 'Word Chain',
  p_turn_seconds integer default 30,
  p_match_seconds integer default 300
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_user uuid:=auth.uid(); v_match public.matches%rowtype; v_code text;
begin
  if v_user is null then raise exception 'Please sign in to create a room.'; end if;
  if not exists(select 1 from public.club_memberships cm where cm.user_id=v_user and cm.status='active') then
    raise exception 'An active club membership is required to play Kimeza games.';
  end if;
  if p_turn_seconds<>30 then raise exception 'Word Chain uses a 30-second turn.'; end if;
  if p_match_seconds not in (120,180,300,600,900) then raise exception 'Choose a match length of 2, 3, 5, 10 or 15 minutes.'; end if;
  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.matches where room_code=v_code);
  end loop;
  insert into public.matches(title,game_code,status,is_official,created_by,room_code,max_players,turn_duration_seconds,match_duration_seconds,game_state)
  values(left(coalesce(nullif(trim(p_title),''),'Word Chain'),60),'word_chain','open',false,v_user,v_code,2,30,p_match_seconds,
    jsonb_build_object('words','[]'::jsonb,'current_turn_user_id',v_user,'turn_number',1,'started',false))
  returning * into v_match;
  insert into public.match_participants(match_id,user_id,representation) values(v_match.id,v_user,'none');
  return private.word_chain_room_payload(v_match.id);
end;
$$;
revoke all on function public.create_word_chain_room(text,integer,integer) from public,anon;
grant execute on function public.create_word_chain_room(text,integer,integer) to authenticated;

-- Ensure fellowship-created Word Chain matches use the same 30-second turn.
create or replace function public.launch_accepted_fellowship_challenge(p_challenge_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_ch public.fellowship_challenges%rowtype; v_room public.fellowship_rooms%rowtype; v_match public.matches%rowtype; v_code text;
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  select * into v_ch from public.fellowship_challenges where id=p_challenge_id for update;
  if not found then raise exception 'Challenge not found.'; end if;
  if v_ch.status<>'accepted' then raise exception 'This challenge has not been accepted.'; end if;
  if auth.uid() not in (v_ch.challenger_id,v_ch.offered_to_id) then raise exception 'Only the two players can launch this match.'; end if;
  if v_ch.match_id is not null then return private.word_chain_room_payload(v_ch.match_id); end if;
  if v_ch.game_code<>'word_chain' then raise exception 'This game is not connected to the live match engine yet.'; end if;
  select * into v_room from public.fellowship_rooms where id=v_ch.room_id for update;
  if not found or v_room.status<>'social' then raise exception 'The fellowship room is not ready to start a match.'; end if;
  if not exists(select 1 from public.fellowship_room_members where room_id=v_ch.room_id and user_id=v_ch.challenger_id and left_at is null)
    or not exists(select 1 from public.fellowship_room_members where room_id=v_ch.room_id and user_id=v_ch.offered_to_id and left_at is null) then
    raise exception 'Both players must still be present in the fellowship room.';
  end if;
  loop
    v_code:=upper(substr(encode(extensions.gen_random_bytes(6),'hex'),1,6));
    exit when not exists(select 1 from public.matches where room_code=v_code);
  end loop;
  insert into public.matches(title,game_code,status,is_official,created_by,room_code,max_players,turn_duration_seconds,match_duration_seconds,game_state)
  values(left(v_room.title||' • Word Chain',60),'word_chain','open',false,v_ch.challenger_id,v_code,2,30,300,
    jsonb_build_object('words','[]'::jsonb,'current_turn_user_id',v_ch.challenger_id,'turn_number',1,'started',false,
      'fellowship_room_id',v_room.id,'fellowship_challenge_id',v_ch.id))
  returning * into v_match;
  insert into public.match_participants(match_id,user_id,representation)
  values(v_match.id,v_ch.challenger_id,'none'),(v_match.id,v_ch.offered_to_id,'none');
  update public.fellowship_challenges set match_id=v_match.id where id=v_ch.id;
  update public.fellowship_rooms set status='active_game' where id=v_room.id;
  return private.word_chain_room_payload(v_match.id);
end;
$$;
revoke all on function public.launch_accepted_fellowship_challenge(uuid) from public,anon;
grant execute on function public.launch_accepted_fellowship_challenge(uuid) to authenticated;

````

## 202611250005_revoke_direct_invitation_code_access.sql

````sql
-- Keep invitation-code hashes inaccessible through the public Data API.
-- Trusted SECURITY DEFINER RPCs perform the validated create/redeem operations.
REVOKE ALL PRIVILEGES ON TABLE public.club_invitation_codes FROM anon, authenticated;

````

## 202611250006_restrict_profile_updates_to_public_fields.sql

````sql
-- Users may edit their public-facing profile fields, but never their platform role.
REVOKE UPDATE ON TABLE public.profiles FROM authenticated;
GRANT UPDATE (display_name, avatar_url) ON TABLE public.profiles TO authenticated;

````

## 202611260001_word_chain_score_and_room_lifecycle.sql

````sql
-- Word Chain score compatibility, room lifecycle and scheduled cleanup.
-- Preserve the existing score model: casual Word Chain awards individual game points only.
alter table public.matches
  add column if not exists room_expires_at timestamptz;

update public.matches
set room_expires_at = created_at + interval '30 minutes'
where game_code = 'word_chain'
  and status = 'open'
  and room_expires_at is null;

create index if not exists matches_word_chain_open_expiry_idx
  on public.matches (room_expires_at)
  where game_code = 'word_chain' and status = 'open';

create or replace function private.word_chain_room_payload(p_match_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'title', m.title,
    'game_code', m.game_code,
    'status', m.status,
    'created_by', m.created_by,
    'room_code', m.room_code,
    'max_players', m.max_players,
    'turn_duration_seconds', m.turn_duration_seconds,
    'match_duration_seconds', m.match_duration_seconds,
    'room_expires_at', m.room_expires_at,
    'game_state', m.game_state,
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', mp.user_id,
        'display_name', p.display_name,
        'joined_at', mp.joined_at
      ) order by mp.joined_at)
      from public.match_participants mp
      join public.profiles p on p.id = mp.user_id
      where mp.match_id = m.id
    ), '[]'::jsonb)
  )
  from public.matches m
  where m.id = p_match_id
    and exists (
      select 1 from public.match_participants mine
      where mine.match_id = m.id and mine.user_id = auth.uid()
    )
$$;

create or replace function private.expire_stale_word_chain_rooms()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.matches
  set status = 'cancelled',
      ended_at = clock_timestamp(),
      game_state = game_state || jsonb_build_object(
        'end_reason', 'room_expired',
        'expired_at', clock_timestamp()
      )
  where game_code = 'word_chain'
    and status = 'open'
    and room_expires_at is not null
    and room_expires_at <= clock_timestamp();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Accept the previous 10-second client payload during rollout, but always persist
-- the agreed 30-second turn duration in the database.
create or replace function public.create_word_chain_room(
  p_title text default 'Word Chain',
  p_turn_seconds integer default 30,
  p_match_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_match public.matches%rowtype;
  v_code text;
begin
  if v_user is null then
    raise exception 'Please sign in to create a room.';
  end if;

  if not exists (
    select 1 from public.club_memberships cm
    where cm.user_id = v_user and cm.status = 'active'
  ) then
    raise exception 'An active club membership is required to play Kimeza games.';
  end if;

  if coalesce(p_turn_seconds, 30) not in (10, 30) then
    raise exception 'Word Chain uses a 30-second turn.';
  end if;

  if p_match_seconds not in (120, 180, 300, 600, 900) then
    raise exception 'Choose a match length of 2, 3, 5, 10 or 15 minutes.';
  end if;

  perform private.expire_stale_word_chain_rooms();

  loop
    v_code := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 6));
    exit when not exists (
      select 1 from public.matches where room_code = v_code
    );
  end loop;

  insert into public.matches (
    title, game_code, status, is_official, created_by, room_code,
    max_players, turn_duration_seconds, match_duration_seconds,
    room_expires_at, game_state
  )
  values (
    left(coalesce(nullif(trim(p_title), ''), 'Word Chain'), 60),
    'word_chain', 'open', false, v_user, v_code,
    2, 30, p_match_seconds,
    clock_timestamp() + interval '30 minutes',
    jsonb_build_object(
      'words', '[]'::jsonb,
      'current_turn_user_id', v_user,
      'turn_number', 1,
      'started', false
    )
  )
  returning * into v_match;

  insert into public.match_participants(match_id, user_id, representation)
  values (v_match.id, v_user, 'none');

  return private.word_chain_room_payload(v_match.id);
end;
$$;

create or replace function public.close_word_chain_room(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
begin
  select * into v_match
  from public.matches
  where id = p_match_id and game_code = 'word_chain'
  for update;

  if not found then
    raise exception 'Room not found.';
  end if;

  if v_match.created_by <> auth.uid() then
    raise exception 'Only the room creator can close this room.';
  end if;

  if v_match.status <> 'open' then
    raise exception 'Only an unstarted room can be closed.';
  end if;

  update public.matches
  set status = 'cancelled',
      ended_at = clock_timestamp(),
      game_state = game_state || jsonb_build_object(
        'end_reason', 'creator_closed',
        'closed_at', clock_timestamp()
      )
  where id = p_match_id;

  return private.word_chain_room_payload(p_match_id);
end;
$$;

-- Shared finalisation routine: called by a player or by the scheduled expiry job.
-- It writes only score_type='game' and destination_scope='none', never an
-- organisational leaderboard entry.
create or replace function private.finalize_word_chain_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
  v_p public.match_participants%rowtype;
  v_a uuid;
  v_b uuid;
  v_count_a integer;
  v_count_b integer;
  v_winner uuid;
  v_fellowship_room_id uuid;
  v_challenge_id uuid;
begin
  select * into v_match
  from public.matches
  where id = p_match_id and game_code = 'word_chain'
  for update;

  if not found then
    raise exception 'Game not found.';
  end if;

  if v_match.status = 'completed' then
    return;
  end if;

  if v_match.status <> 'in_progress' then
    raise exception 'This game is not in progress.';
  end if;

  if v_match.game_state->>'match_deadline' is null
     or (v_match.game_state->>'match_deadline')::timestamptz > clock_timestamp() then
    raise exception 'The match timer has not ended.';
  end if;

  select user_id into v_a
  from public.match_participants
  where match_id = p_match_id
  order by joined_at
  limit 1;

  select user_id into v_b
  from public.match_participants
  where match_id = p_match_id and user_id <> v_a
  limit 1;

  if v_a is null or v_b is null then
    raise exception 'A Word Chain match must have two players to be finalised.';
  end if;

  select count(*) into v_count_a
  from jsonb_array_elements(coalesce(v_match.game_state->'words', '[]'::jsonb)) e
  where e->>'user_id' = v_a::text;

  select count(*) into v_count_b
  from jsonb_array_elements(coalesce(v_match.game_state->'words', '[]'::jsonb)) e
  where e->>'user_id' = v_b::text;

  v_winner := case
    when v_count_a > v_count_b then v_a
    when v_count_b > v_count_a then v_b
    else null
  end;

  update public.matches
  set status = 'completed',
      ended_at = clock_timestamp(),
      game_state = game_state || jsonb_build_object(
        'winner_user_id', v_winner,
        'end_reason', 'time_limit',
        'completed_at', clock_timestamp(),
        'final_counts', jsonb_build_object(v_a::text, v_count_a, v_b::text, v_count_b)
      )
  where id = p_match_id;

  for v_p in
    select * from public.match_participants where match_id = p_match_id
  loop
    insert into public.score_ledger (
      match_id, participant_id, player_id, points, score_type,
      destination_scope, destination_entity_id, rule_version, idempotency_key
    )
    values (
      p_match_id,
      v_p.id,
      v_p.user_id,
      case when v_winner is null then 1 when v_p.user_id = v_winner then 3 else 0 end,
      'game',
      'none',
      null,
      v_match.rule_version,
      'word-chain:' || p_match_id::text || ':' || v_p.user_id::text
    )
    on conflict (idempotency_key) do nothing;
  end loop;

  v_fellowship_room_id := nullif(v_match.game_state->>'fellowship_room_id', '')::uuid;
  v_challenge_id := nullif(v_match.game_state->>'fellowship_challenge_id', '')::uuid;

  if v_fellowship_room_id is not null then
    update public.fellowship_challenges
    set status = 'completed'::public.fellowship_challenge_status,
        responded_at = clock_timestamp()
    where id = v_challenge_id and match_id = p_match_id;

    update public.fellowship_rooms
    set status = 'social'
    where id = v_fellowship_room_id and status = 'active_game';

    perform public.advance_fellowship_challenge_queue(v_fellowship_room_id);
  end if;
end;
$$;

create or replace function public.finish_word_chain_match(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.match_participants
    where match_id = p_match_id and user_id = auth.uid()
  ) then
    raise exception 'Only players in this room can finish the match.';
  end if;

  perform private.finalize_word_chain_match(p_match_id);
  return private.word_chain_room_payload(p_match_id);
end;
$$;

revoke all on function private.expire_stale_word_chain_rooms() from public, anon, authenticated;
revoke all on function private.finalize_word_chain_match(uuid) from public, anon, authenticated;
revoke all on function public.create_word_chain_room(text, integer, integer) from public, anon;
revoke all on function public.close_word_chain_room(uuid) from public, anon;
revoke all on function public.finish_word_chain_match(uuid) from public, anon;

grant execute on function public.create_word_chain_room(text, integer, integer) to authenticated;
grant execute on function public.close_word_chain_room(uuid) to authenticated;
grant execute on function public.finish_word_chain_match(uuid) to authenticated;

-- pg_cron runs every five minutes: expire abandoned lobby rooms and finalise
-- matches whose timed round has ended even if both players have left the app.
create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'kimeza-word-chain-lifecycle') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'kimeza-word-chain-lifecycle';
  end if;
end;
$$;

select cron.schedule(
  'kimeza-word-chain-lifecycle',
  '*/5 * * * *',
  $job$
    select private.expire_stale_word_chain_rooms();
    select private.finalize_word_chain_match(m.id)
    from public.matches m
    where m.game_code = 'word_chain'
      and m.status = 'in_progress'
      and m.game_state->>'match_deadline' is not null
      and (m.game_state->>'match_deadline')::timestamptz <= clock_timestamp();
  $job$
);

````

