-- Enable Ludo only after its trusted server adapter and participant screen exist.
-- This is additive configuration: it does not deploy functions or change live data
-- until the migration is explicitly applied to the intended Supabase project.

update public.game_activity_game_configs
   set implementation_status = 'ready',
       configuration_version = '1.0',
       rules_version = '1.0',
       supported_session_models = array['shared_match'],
       supported_play_modes = array['head_to_head','multiplayer'],
       min_players = 2,
       max_players = 4,
       challenges_supported = true,
       engine_version = '1.0.0',
       settings_schema = jsonb_build_object(
         'finish_mode', jsonb_build_object(
           'type', 'string',
           'default', 'winner_ends',
           'enum', jsonb_build_array('winner_ends','continue_for_placements')
         )
       ),
       updated_at = clock_timestamp()
 where game_code = 'ludo'
   and engine_version = '1.0.0';

do $$
begin
  if not exists (
    select 1
      from public.game_activity_game_configs
     where game_code = 'ludo'
       and implementation_status = 'ready'
       and configuration_version = '1.0'
       and rules_version = '1.0'
       and supported_session_models = array['shared_match']
       and supported_play_modes = array['head_to_head','multiplayer']
       and min_players = 2
       and max_players = 4
       and challenges_supported
       and engine_version = '1.0.0'
  ) then
    raise exception 'Ludo readiness configuration could not be enabled; verify the pinned server engine migration ran first.';
  end if;
end;
$$;

comment on table public.game_activity_game_configs is
  'Server-authoritative launch configuration. A game is launchable only when its exact engine version and participant experience are registered.';
