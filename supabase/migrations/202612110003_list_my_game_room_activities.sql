-- Room-scoped discovery for generic activity invitations.
-- A user sees only activities for which they are a participant.
create or replace function public.list_my_game_room_activities(p_room_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_room_session_id is null then raise exception 'Room is required.'; end if;
  if not exists (
    select 1 from public.game_room_members m
     where m.room_session_id=p_room_session_id and m.user_id=v_user and m.status='active'
  ) then raise exception 'Active room membership is required.'; end if;

  select coalesce(jsonb_agg(public.get_game_activity(a.id) order by a.created_at desc),'[]'::jsonb)
    into v_result
    from public.game_activities a
   where a.room_session_id=p_room_session_id
     and exists (
       select 1 from public.game_activity_participants p
        where p.activity_id=a.id and p.user_id=v_user
     );
  return v_result;
end;
$function$;

revoke all on function public.list_my_game_room_activities(uuid) from public, anon;
grant execute on function public.list_my_game_room_activities(uuid) to authenticated;
