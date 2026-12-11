begin;

create extension if not exists pgtap with schema extensions;

select plan(34);

select has_table('public', 'game_activity_game_configs', 'server game registry exists');
select has_table('public', 'game_activities', 'generic activities table exists');
select has_table('public', 'game_activity_participants', 'participant invitations table exists');
select has_table('public', 'game_activity_teams', 'team assignments table exists');
select has_table('public', 'game_activity_solo_sessions', 'independent solo sessions table exists');

select ok(
  (select relrowsecurity from pg_class where oid='public.game_activity_game_configs'::regclass),
  'game registry has row-level security enabled'
);
select ok(
  (select relrowsecurity from pg_class where oid='public.game_activities'::regclass),
  'activities have row-level security enabled'
);
select ok(
  (select relrowsecurity from pg_class where oid='public.game_activity_participants'::regclass),
  'participants have row-level security enabled'
);
select ok(
  (select relrowsecurity from pg_class where oid='public.game_activity_teams'::regclass),
  'teams have row-level security enabled'
);
select ok(
  (select relrowsecurity from pg_class where oid='public.game_activity_solo_sessions'::regclass),
  'solo sessions have row-level security enabled'
);

select ok(not has_table_privilege('anon', 'public.game_activity_game_configs', 'SELECT'), 'anonymous users cannot read the server registry');
select ok(not has_table_privilege('authenticated', 'public.game_activity_game_configs', 'SELECT'), 'signed-in users cannot bypass the registry RPC boundary');
select ok(not has_table_privilege('authenticated', 'public.game_activities', 'SELECT'), 'signed-in users cannot read activities directly');
select ok(not has_table_privilege('authenticated', 'public.game_activity_participants', 'INSERT'), 'signed-in users cannot create invitations directly');
select ok(not has_table_privilege('authenticated', 'public.game_activity_teams', 'UPDATE'), 'signed-in users cannot alter teams directly');
select ok(not has_table_privilege('authenticated', 'public.game_activity_solo_sessions', 'SELECT'), 'signed-in users cannot read private solo sessions directly');

select ok(has_function_privilege('authenticated', 'public.create_game_activity(uuid,text,text,text,uuid[],jsonb)', 'EXECUTE'), 'authenticated users can call activity creation RPC');
select ok(has_function_privilege('authenticated', 'public.respond_game_activity_invitation(uuid,boolean)', 'EXECUTE'), 'authenticated users can respond to their invitations');
select ok(has_function_privilege('authenticated', 'public.set_game_activity_ready(uuid,boolean)', 'EXECUTE'), 'authenticated users can set readiness');
select ok(has_function_privilege('authenticated', 'public.confirm_game_activity_representation(uuid,text,uuid)', 'EXECUTE'), 'authenticated users can confirm representation');
select ok(has_function_privilege('authenticated', 'public.get_game_activity(uuid)', 'EXECUTE'), 'authenticated participants can retrieve activity details');
select ok(has_function_privilege('authenticated', 'public.cancel_game_activity(uuid)', 'EXECUTE'), 'authenticated users can call activity cancellation RPC');

select ok(not has_function_privilege('anon', 'public.create_game_activity(uuid,text,text,text,uuid[],jsonb)', 'EXECUTE'), 'anonymous users cannot create activities');
select ok(not has_function_privilege('anon', 'public.get_game_activity(uuid)', 'EXECUTE'), 'anonymous users cannot retrieve activity details');

select ok(has_function_privilege('authenticated', 'public.list_my_game_room_activities(uuid)', 'EXECUTE'), 'authenticated room members can list their own activity invitations');
select ok(not has_function_privilege('anon', 'public.list_my_game_room_activities(uuid)', 'EXECUTE'), 'anonymous users cannot list room activity invitations');

select ok(
  (select prosecdef from pg_proc where oid='public.set_game_activity_ready(uuid,boolean)'::regprocedure),
  'readiness enforcement runs with its controlled definer privileges'
);
select ok(
  position('v_activity.status <> ''accepted''' in pg_get_functiondef('public.set_game_activity_ready(uuid,boolean)'::regprocedure)) > 0,
  'readiness requires all invitations to be accepted'
);
select ok(
  position('representation_confirmed_at is not null' in pg_get_functiondef('public.set_game_activity_ready(uuid,boolean)'::regprocedure)) > 0,
  'readiness requires every participant to confirm representation'
);

select has_column('public','matches','game_activity_id','runtime matches retain their generic activity origin');
select ok(
  exists(select 1 from pg_indexes where schemaname='public' and indexname='matches_game_activity_unique'),
  'a generic activity can create at most one runtime match'
);
select ok(
  has_function_privilege('authenticated','public.launch_game_activity(uuid)','EXECUTE'),
  'authenticated activity creators can invoke the launch RPC'
);
select ok(
  not has_function_privilege('anon','public.launch_game_activity(uuid)','EXECUTE'),
  'anonymous users cannot launch activities'
);
select ok(
  (select prosecdef from pg_proc where oid='public.launch_game_activity(uuid)'::regprocedure),
  'activity launch is performed by the controlled server function'
);

select * from finish();
rollback;
