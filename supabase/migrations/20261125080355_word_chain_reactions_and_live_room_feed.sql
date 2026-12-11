
create table if not exists private.word_chain_reactions (
 id bigint generated always as identity primary key,
 match_id uuid not null references public.matches(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 reaction text not null check (reaction in ('🔥','😂','👏','😮','💪','❤️')),
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists word_chain_reactions_match_created_idx
 on private.word_chain_reactions(match_id, created_at desc);

create or replace function public.send_word_chain_reaction(p_match_id uuid,p_reaction text)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
begin
 if p_reaction not in ('🔥','😂','👏','😮','💪','❤️') then raise exception 'Reaction not supported.'; end if;
 if not exists(select 1 from public.match_participants where match_id=p_match_id and user_id=auth.uid()) then
   raise exception 'Only players in this room can react.';
 end if;
 if not exists(select 1 from public.matches where id=p_match_id and game_code='word_chain' and status='in_progress') then
   raise exception 'Reactions are available during a live game.';
 end if;
 insert into private.word_chain_reactions(match_id,user_id,reaction)
 values(p_match_id,auth.uid(),p_reaction);
 delete from private.word_chain_reactions where match_id=p_match_id
   and id not in (select id from private.word_chain_reactions where match_id=p_match_id order by created_at desc limit 20);
 return private.word_chain_room_payload(p_match_id);
end $function$;

revoke all on function public.send_word_chain_reaction(uuid,text) from public,anon;
grant execute on function public.send_word_chain_reaction(uuid,text) to authenticated;

create or replace function private.word_chain_room_payload(p_match_id uuid)
returns jsonb language sql security definer set search_path to ''
as $function$
 select jsonb_build_object(
 'id',m.id,'title',m.title,'game_code',m.game_code,'status',m.status,
 'room_code',m.room_code,'max_players',m.max_players,'turn_duration_seconds',m.turn_duration_seconds,
 'match_duration_seconds',m.match_duration_seconds,'game_state',m.game_state,
 'players',coalesce((select jsonb_agg(jsonb_build_object('user_id',mp.user_id,'display_name',p.display_name,'joined_at',mp.joined_at) order by mp.joined_at)
 from public.match_participants mp join public.profiles p on p.id=mp.user_id where mp.match_id=m.id),'[]'::jsonb),
 'reactions',coalesce((select jsonb_agg(jsonb_build_object('user_id',r.user_id,'reaction',r.reaction,'created_at',r.created_at) order by r.created_at desc)
 from (select * from private.word_chain_reactions where match_id=m.id order by created_at desc limit 8) r),'[]'::jsonb))
 from public.matches m where m.id=p_match_id and exists(select 1 from public.match_participants mine where mine.match_id=m.id and mine.user_id=auth.uid())
$function$;
