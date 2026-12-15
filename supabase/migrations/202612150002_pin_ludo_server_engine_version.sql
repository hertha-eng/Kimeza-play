-- Pin the first server-authoritative Ludo adapter version.
-- Ludo remains incomplete and unlaunchable until lifecycle, security and UI
-- integration tests are complete and a separate readiness change is approved.

update public.game_activity_game_configs
   set engine_version = '1.0.0',
       updated_at = clock_timestamp()
 where game_code = 'ludo';

comment on column public.game_activity_game_configs.engine_version is
  'Exact server adapter version pinned to new activities. A pinned version does not by itself make a game launchable.';
