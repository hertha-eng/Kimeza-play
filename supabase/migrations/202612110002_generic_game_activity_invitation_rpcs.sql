-- Generic activity invitations and pre-launch controls.
-- Additive: legacy Word Chain challenge RPCs and fellowship flows are untouched.

create table if not exists public.game_activity_game_configs (
  game_code text primary key check (length(trim(game_code)) between 1 and 50),
  implementation_status text not null check (implementation_status in ('ready','incomplete','disabled')),
  configuration_version text not null,
  rules_version text not null,
  supported_session_models text[] not null,
  supported_play_modes text[] not null,
  min_players integer not null check (min_players > 0),
  max_players integer check (max_players is null or max_players >= min_players),
  challenges_supported boolean not null default false,
  settings_schema jsonb not null default '{}'::jsonb check (jsonb_typeof(settings_schema)='object'),
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.game_activity_game_configs enable row level security;
revoke all on public.game_activity_game_configs from anon, authenticated;

insert into public.game_activity_game_configs
  (game_code, implementation_status, configuration_version, rules_version,
   supported_session_models, supported_play_modes, min_players, max_players,
   challenges_supported, settings_schema)
values
  ('word_chain','ready','1.0','1.0',array['shared_match'],array['head_to_head'],2,2,true,
   '{"turn_duration_seconds":30,"match_duration_options_seconds":[120,180,300,600,900]}'::jsonb),
  ('ludo','incomplete','1.0','1.0',array['shared_match'],array['head_to_head','multiplayer','team_based'],2,4,false,
   '{"note":"Not launchable until team rules and match integration are complete."}'::jsonb)
on conflict (game_code) do update set
  implementation_status=excluded.implementation_status,
  configuration_version=excluded.configuration_version,
  rules_version=excluded.rules_version,
  supported_session_models=excluded.supported_session_models,
  supported_play_modes=excluded.supported_play_modes,
  min_players=excluded.min_players,
  max_players=excluded.max_players,
  challenges_supported=excluded.challenges_supported,
  settings_schema=excluded.settings_schema,
  updated_at=clock_timestamp();

create or replace function public.create_game_activity(
  p_room_session_id uuid,
  p_game_code text,
  p_session_model text,
  p_play_mode text,
  p_participant_ids uuid[],
  p_settings jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_room public.game_room_sessions%rowtype;
  v_config public.game_activity_game_configs%rowtype;
  v_activity_id uuid;
  v_count integer;
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_room_session_id is null or p_game_code is null or p_session_model is null or p_play_mode is null then
    raise exception 'Room, game and activity format are required.';
  end if;
  if p_participant_ids is null or cardinality(p_participant_ids)=0 then
    raise exception 'Select at least one participant.';
  end if;
  if jsonb_typeof(v_settings) <> 'object' then raise exception 'Settings must be a JSON object.'; end if;
  if (select count(*) from (select distinct unnest(p_participant_ids) as id) q) <> cardinality(p_participant_ids)
     or array_position(p_participant_ids, null) is not null then
    raise exception 'Participant IDs must be unique and non-null.';
  end if;
  if not (v_user = any(p_participant_ids)) then
    raise exception 'The activity creator must participate.';
  end if;

  select * into v_room from public.game_room_sessions
   where id=p_room_session_id for update;
  if not found or v_room.status <> 'open' or (v_room.expires_at is not null and v_room.expires_at <= now()) then
    raise exception 'Room is not open.';
  end if;
  if not exists (
    select 1 from public.game_room_members m
     where m.room_session_id=p_room_session_id and m.user_id=v_user
       and m.status='active' and m.member_role='player'
  ) then raise exception 'Only an active room player can create an activity.'; end if;

  select * into v_config from public.game_activity_game_configs where game_code=p_game_code;
  if not found or v_config.implementation_status <> 'ready' or not v_config.challenges_supported then
    raise exception 'This game is not configured for room activities.';
  end if;
  if not (p_session_model = any(v_config.supported_session_models)) then raise exception 'Unsupported activity session model.'; end if;
  if not (p_play_mode = any(v_config.supported_play_modes)) then raise exception 'Unsupported game play mode.'; end if;

  v_count := cardinality(p_participant_ids);
  if v_count < v_config.min_players or (v_config.max_players is not null and v_count > v_config.max_players) then
    raise exception 'Selected player count is outside this game''s configured limits.';
  end if;
  if exists (
    select 1 from unnest(p_participant_ids) u(id)
    where not exists (
      select 1 from public.game_room_members m
       where m.room_session_id=p_room_session_id and m.user_id=u.id
         and m.status='active' and m.member_role='player'
    )
  ) then raise exception 'Every selected participant must be an active room player.'; end if;

  if p_game_code='word_chain' then
    if p_session_model <> 'shared_match' or p_play_mode <> 'head_to_head' then
      raise exception 'Word Chain requires a shared head-to-head match.';
    end if;
    if (v_settings - 'match_duration_seconds') <> '{}'::jsonb then
      raise exception 'Unsupported Word Chain settings.';
    end if;
    if coalesce((v_settings->>'match_duration_seconds')::integer,300) not in (120,180,300,600,900) then
      raise exception 'Choose a supported Word Chain match duration.';
    end if;
    v_settings := jsonb_build_object(
      'turn_duration_seconds',30,
      'match_duration_seconds',coalesce((v_settings->>'match_duration_seconds')::integer,300)
    );
  end if;

  insert into public.game_activities
    (room_session_id,game_code,session_model,play_mode,status,configuration_version,rules_version,settings,created_by)
  values
    (p_room_session_id,p_game_code,p_session_model,p_play_mode,'pending',
     v_config.configuration_version,v_config.rules_version,v_settings,v_user)
  returning id into v_activity_id;

  insert into public.game_activity_participants
    (activity_id,user_id,status,responded_at)
  select v_activity_id,u,
    case when u=v_user then 'accepted' else 'invited' end,
    case when u=v_user then clock_timestamp() else null end
  from unnest(p_participant_ids) u;

  return jsonb_build_object('activity_id',v_activity_id,'status','pending',
    'game_code',p_game_code,'participant_count',v_count);
end;
$function$;

create or replace function public.respond_game_activity_invitation(
  p_activity_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_activity public.game_activities%rowtype;
  v_status text;
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_accept is null then raise exception 'Choose accept or decline.'; end if;
  select * into v_activity from public.game_activities where id=p_activity_id for update;
  if not found then raise exception 'Activity not found.'; end if;
  if v_activity.status not in ('pending','accepted') then raise exception 'This activity is no longer accepting responses.'; end if;
  if not exists (
    select 1 from public.game_room_sessions r
     where r.id=v_activity.room_session_id
       and r.status='open'
       and (r.expires_at is null or r.expires_at > clock_timestamp())
  ) then raise exception 'The activity room is closed or expired.'; end if;
  update public.game_activity_participants
     set status=case when p_accept then 'accepted' else 'declined' end,
         responded_at=clock_timestamp()
   where activity_id=p_activity_id and user_id=v_user and status='invited';
  if not found then raise exception 'No pending invitation belongs to this account.'; end if;

  if not p_accept then
    update public.game_activity_participants
       set status='withdrawn',responded_at=clock_timestamp()
     where activity_id=p_activity_id and user_id<>v_user and status='invited';
    update public.game_activities set status='declined',updated_at=clock_timestamp() where id=p_activity_id;
    v_status := 'declined';
  else
    if not exists (select 1 from public.game_activity_participants where activity_id=p_activity_id and status='invited') then
      update public.game_activities set status='accepted',accepted_at=coalesce(accepted_at,clock_timestamp()),updated_at=clock_timestamp()
       where id=p_activity_id;
      v_status := 'accepted';
    else
      v_status := 'pending';
    end if;
  end if;
  return jsonb_build_object('activity_id',p_activity_id,'status',v_status,'accepted',p_accept);
end;
$function$;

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
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_ready is null then raise exception 'Readiness choice is required.'; end if;
  select * into v_activity from public.game_activities where id=p_activity_id for update;
  if not found or v_activity.status not in ('pending','accepted') then
    raise exception 'Readiness is locked for this activity.';
  end if;
  select * into v_participant from public.game_activity_participants
   where activity_id=p_activity_id and user_id=v_user for update;
  if not found or v_participant.status not in ('accepted','ready') then
    raise exception 'Only an accepted participant can change readiness.';
  end if;
  update public.game_activity_participants
     set status=case when p_ready then 'ready' else 'accepted' end,
         ready_at=case when p_ready then coalesce(ready_at,clock_timestamp()) else null end
   where id=v_participant.id;
  return jsonb_build_object('activity_id',p_activity_id,'ready',p_ready);
end;
$function$;

create or replace function public.confirm_game_activity_representation(
  p_activity_id uuid,
  p_scope text,
  p_entity_id uuid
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
  v_valid boolean := false;
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  if p_scope is null or p_scope not in ('none','buddy_group','club','zone','district') then raise exception 'Invalid representation scope.'; end if;
  select * into v_activity from public.game_activities where id=p_activity_id for update;
  if not found or v_activity.status not in ('pending','accepted') then
    raise exception 'Representation is locked for this activity.';
  end if;
  if not exists (
    select 1 from public.game_room_sessions r
     where r.id=v_activity.room_session_id
       and r.status='open'
       and (r.expires_at is null or r.expires_at > clock_timestamp())
  ) then raise exception 'The activity room is closed or expired.'; end if;
  if (p_scope='none' and p_entity_id is not null) or (p_scope<>'none' and p_entity_id is null) then
    raise exception 'Representation scope and entity do not match.';
  end if;
  select * into v_participant from public.game_activity_participants
   where activity_id=p_activity_id and user_id=v_user for update;
  if not found or v_participant.status not in ('accepted','ready') then raise exception 'Only an accepted participant can confirm representation.'; end if;
  if v_participant.representation_locked_at is not null then raise exception 'Representation is already locked.'; end if;
  if p_scope='none' then v_valid := true;
  elsif p_scope='buddy_group' then
    select exists(select 1 from public.buddy_group_members m where m.buddy_group_id=p_entity_id and m.user_id=v_user and m.status='active') into v_valid;
  elsif p_scope='club' then
    select exists(select 1 from public.club_memberships m join public.clubs c on c.id=m.club_id
      where m.club_id=p_entity_id and m.user_id=v_user and m.status='active' and c.status='approved') into v_valid;
  elsif p_scope='zone' then
    select exists(select 1 from public.club_memberships m join public.clubs c on c.id=m.club_id
      join public.zones z on z.id=c.zone_id
      where z.id=p_entity_id and m.user_id=v_user and m.status='active' and c.status='approved' and z.status='approved') into v_valid;
  elsif p_scope='district' then
    select exists(select 1 from public.club_memberships m join public.clubs c on c.id=m.club_id
      join public.zones z on z.id=c.zone_id join public.districts d on d.id=z.district_id
      where d.id=p_entity_id and m.user_id=v_user and m.status='active' and c.status='approved' and z.status='approved' and d.status='approved') into v_valid;
  end if;
  if not v_valid then raise exception 'You are not an active member of the selected representation entity.'; end if;
  update public.game_activity_participants
     set representation=p_scope,represented_entity_id=p_entity_id,representation_confirmed_at=clock_timestamp()
   where id=v_participant.id;
  return jsonb_build_object('activity_id',p_activity_id,'scope',p_scope,'confirmed',true);
end;
$function$;

create or replace function public.get_game_activity(p_activity_id uuid)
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
  if not exists (select 1 from public.game_activity_participants where activity_id=p_activity_id and user_id=v_user) then
    raise exception 'Activity not found or access denied.';
  end if;
  select jsonb_build_object(
    'id',a.id,'room_session_id',a.room_session_id,'game_code',a.game_code,
    'session_model',a.session_model,'play_mode',a.play_mode,'status',a.status,
    'configuration_version',a.configuration_version,'rules_version',a.rules_version,
    'settings',a.settings,'created_by',a.created_by,'created_at',a.created_at,
    'accepted_at',a.accepted_at,'launched_at',a.launched_at,'completed_at',a.completed_at,
    'match_id',(select m.id from public.matches m where m.game_activity_id=a.id),
    'participants',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',p.id,'user_id',p.user_id,'display_name',pr.display_name,
        'status',p.status,'participant_role',p.participant_role,'team_id',p.team_id,
        'representation',p.representation,'represented_entity_id',p.represented_entity_id,
        'representation_confirmed',p.representation_confirmed_at is not null,
        'ready',p.ready_at is not null,'invited_at',p.invited_at,'responded_at',p.responded_at
      ) order by p.invited_at,p.id)
      from public.game_activity_participants p
      join public.profiles pr on pr.id=p.user_id where p.activity_id=a.id
    ),'[]'::jsonb),
    'teams',coalesce((
      select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'team_number',t.team_number) order by t.team_number)
      from public.game_activity_teams t where t.activity_id=a.id
    ),'[]'::jsonb)
  ) into v_result
  from public.game_activities a where a.id=p_activity_id;
  return v_result;
end;
$function$;

create or replace function public.cancel_game_activity(p_activity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_activity public.game_activities%rowtype;
begin
  if v_user is null then raise exception 'Authentication required.'; end if;
  select * into v_activity from public.game_activities where id=p_activity_id for update;
  if not found or v_activity.created_by<>v_user then raise exception 'Only the activity creator can cancel it.'; end if;
  if v_activity.status not in ('pending','accepted') then raise exception 'Only an unlaunched activity can be cancelled.'; end if;
  update public.game_activities set status='cancelled',updated_at=clock_timestamp() where id=p_activity_id;
  update public.game_activity_participants set status='withdrawn'
   where activity_id=p_activity_id and status in ('invited','accepted','ready');
  return jsonb_build_object('activity_id',p_activity_id,'status','cancelled');
end;
$function$;

revoke all on function public.create_game_activity(uuid,text,text,text,uuid[],jsonb) from public, anon;
revoke all on function public.respond_game_activity_invitation(uuid,boolean) from public, anon;
revoke all on function public.set_game_activity_ready(uuid,boolean) from public, anon;
revoke all on function public.confirm_game_activity_representation(uuid,text,uuid) from public, anon;
revoke all on function public.get_game_activity(uuid) from public, anon;
revoke all on function public.cancel_game_activity(uuid) from public, anon;
grant execute on function public.create_game_activity(uuid,text,text,text,uuid[],jsonb) to authenticated;
grant execute on function public.respond_game_activity_invitation(uuid,boolean) to authenticated;
grant execute on function public.set_game_activity_ready(uuid,boolean) to authenticated;
grant execute on function public.confirm_game_activity_representation(uuid,text,uuid) to authenticated;
grant execute on function public.get_game_activity(uuid) to authenticated;
grant execute on function public.cancel_game_activity(uuid) to authenticated;
