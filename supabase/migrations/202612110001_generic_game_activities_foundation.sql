-- Generic room activities: additive foundation only.
-- Legacy game_challenges and Word Chain RPCs remain unchanged.
-- Generic write/read RPCs will be added in a later migration after parity tests.

create table if not exists public.game_activities (
  id uuid primary key default gen_random_uuid(),
  room_session_id uuid not null references public.game_room_sessions(id) on delete cascade,
  game_code text not null check (length(trim(game_code)) between 1 and 50),
  session_model text not null check (session_model in ('shared_match','independent_solo')),
  play_mode text not null check (play_mode in ('solo','head_to_head','multiplayer','team_based')),
  status text not null default 'pending' check (status in (
    'pending','accepted','queued','launching','in_progress',
    'awaiting_results','completed','declined','cancelled','expired','failed'
  )),
  configuration_version text not null,
  rules_version text not null,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings)='object'),
  created_by uuid not null references public.profiles(id),
  queue_position integer,
  created_at timestamptz not null default clock_timestamp(),
  accepted_at timestamptz,
  launched_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  check (queue_position is null or queue_position > 0)
);

create table if not exists public.game_activity_participants (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.game_activities(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'invited' check (status in (
    'invited','accepted','declined','withdrawn','ready','playing','completed','disqualified'
  )),
  participant_role text not null default 'player' check (participant_role in ('player','captain')),
  team_id uuid,
  representation text not null default 'none' check (representation in (
    'none','buddy_group','club','zone','district'
  )),
  represented_entity_id uuid,
  representation_confirmed_at timestamptz,
  representation_locked_at timestamptz,
  invited_at timestamptz not null default clock_timestamp(),
  responded_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  unique (activity_id,user_id),
  unique (activity_id,id,user_id),
  check (
    (representation='none' and represented_entity_id is null)
    or (representation<>'none' and represented_entity_id is not null)
  ),
  check (representation_confirmed_at is null or representation_confirmed_at >= invited_at),
  check (representation_locked_at is null or representation_confirmed_at is not null)
);

create table if not exists public.game_activity_teams (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.game_activities(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  team_number integer not null check (team_number > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique (activity_id,team_number),
  unique (activity_id,id)
);

alter table public.game_activity_participants
  add constraint game_activity_participants_team_fk
  foreign key (activity_id,team_id)
  references public.game_activity_teams(activity_id,id)
  on delete set null (team_id);

create table if not exists public.game_activity_solo_sessions (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.game_activities(id) on delete cascade,
  participant_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'not_started' check (status in (
    'not_started','in_progress','completed','expired','disqualified'
  )),
  game_state jsonb not null default '{}'::jsonb check (jsonb_typeof(game_state)='object'),
  result jsonb check (result is null or jsonb_typeof(result)='object'),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (activity_id,participant_id),
  foreign key (activity_id,participant_id,user_id)
    references public.game_activity_participants(activity_id,id,user_id)
    on delete cascade,
  check (completed_at is null or started_at is not null)
);

create index if not exists game_activities_room_queue_idx
  on public.game_activities(room_session_id,status,queue_position,created_at);

create index if not exists game_activities_creator_history_idx
  on public.game_activities(created_by,created_at desc);

create index if not exists game_activity_participants_user_history_idx
  on public.game_activity_participants(user_id,invited_at desc);

create index if not exists game_activity_participants_activity_status_idx
  on public.game_activity_participants(activity_id,status);

create index if not exists game_activity_participants_team_idx
  on public.game_activity_participants(activity_id,team_id)
  where team_id is not null;

create index if not exists game_activity_solo_sessions_user_history_idx
  on public.game_activity_solo_sessions(user_id,created_at desc);

create index if not exists game_activity_solo_sessions_activity_status_idx
  on public.game_activity_solo_sessions(activity_id,status);

alter table public.game_activities enable row level security;
alter table public.game_activity_participants enable row level security;
alter table public.game_activity_teams enable row level security;
alter table public.game_activity_solo_sessions enable row level security;

-- Access is intentionally mediated by SECURITY DEFINER RPCs added separately.
revoke all on public.game_activities from anon,authenticated;
revoke all on public.game_activity_participants from anon,authenticated;
revoke all on public.game_activity_teams from anon,authenticated;
revoke all on public.game_activity_solo_sessions from anon,authenticated;

comment on table public.game_activities is
  'Game-neutral challenges and play activities within universal rooms. Legacy game_challenges remains for Word Chain compatibility.';
comment on table public.game_activity_participants is
  'Participants, invitation state, team assignment and pre-match representation confirmation for generic activities.';
comment on table public.game_activity_teams is
  'Teams belonging to a generic game activity.';
comment on table public.game_activity_solo_sessions is
  'Private per-participant game sessions belonging to an independent-solo parent activity.';
