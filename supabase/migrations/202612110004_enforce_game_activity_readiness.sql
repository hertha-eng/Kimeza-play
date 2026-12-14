-- Readiness is a server-enforced pre-launch gate, not merely a UI convention.
-- Activity-row locking serializes invitation, representation and readiness RPCs.
create or replace function public.set_game_activity_ready(
  p_activity_id uuid,
  p_ready boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_activity public.game_activities%rowtype;
  v_participant public.game_activity_participants%rowtype;
  v_config public.game_activity_game_configs%rowtype;
  v_participant_count integer;
  v_accepted_count integer;
  v_confirmed_count integer;
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_ready is null then raise exception 'Readiness choice is required.'; end if;

  select * into v_activity
    from public.game_activities
   where id=p_activity_id
   for update;
  if not found or v_activity.status not in ('pending','accepted') then
    raise exception 'Readiness is locked for this activity.';
  end if;
  if not exists (
    select 1 from public.game_room_sessions r
     where r.id=v_activity.room_session_id
       and r.status='open'
       and (r.expires_at is null or r.expires_at > clock_timestamp())
  ) then raise exception 'The activity room is closed or expired.'; end if;

  select * into v_participant
    from public.game_activity_participants
   where activity_id=p_activity_id and user_id=v_user
   for update;
  if not found or v_participant.status not in ('accepted','ready') then
    raise exception 'Only an accepted participant can change readiness.';
  end if;

  -- A participant may withdraw readiness while the activity is still pre-launch.
  if not p_ready then
    update public.game_activity_participants
       set status='accepted',ready_at=null
     where id=v_participant.id;
    return jsonb_build_object('activity_id',p_activity_id,'ready',false);
  end if;

  if v_activity.status <> 'accepted' then
    raise exception 'All invitations must be accepted before players can be ready.';
  end if;

  select * into v_config
    from public.game_activity_game_configs
   where game_code=v_activity.game_code;
  if not found or v_config.implementation_status <> 'ready' then
    raise exception 'This game is not currently launchable.';
  end if;

  select count(*),
         count(*) filter (where status in ('accepted','ready')),
         count(*) filter (where status in ('accepted','ready') and representation_confirmed_at is not null)
    into v_participant_count,v_accepted_count,v_confirmed_count
    from public.game_activity_participants
   where activity_id=p_activity_id;

  if v_participant_count < v_config.min_players
     or (v_config.max_players is not null and v_participant_count > v_config.max_players) then
    raise exception 'Participant count is outside this game''s configured limits.';
  end if;
  if v_accepted_count <> v_participant_count then
    raise exception 'Every participant must accept the invitation before players can be ready.';
  end if;
  if v_confirmed_count <> v_participant_count then
    raise exception 'Every participant must confirm representation before players can be ready.';
  end if;

  update public.game_activity_participants
     set status='ready',ready_at=coalesce(ready_at,clock_timestamp())
   where id=v_participant.id;

  return jsonb_build_object('activity_id',p_activity_id,'ready',true);
end;
$function$;

revoke all on function public.set_game_activity_ready(uuid,boolean) from public, anon;
grant execute on function public.set_game_activity_ready(uuid,boolean) to authenticated;
