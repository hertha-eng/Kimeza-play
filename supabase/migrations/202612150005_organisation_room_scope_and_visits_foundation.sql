-- Additive foundation for organisation-owned rooms and visitor history.
-- Existing unscoped rooms are deliberately preserved as legacy rooms. They are
-- not assigned to a creator's current Club or any inferred organisation.

alter table public.game_room_sessions
  add column if not exists host_scope text,
  add column if not exists host_entity_id uuid,
  add column if not exists parent_club_id uuid references public.clubs(id) on delete restrict,
  add column if not exists visitor_access_policy text,
  add column if not exists host_name_snapshot text,
  add column if not exists parent_club_name_snapshot text;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.game_room_sessions'::regclass
      and conname='game_room_sessions_host_scope_valid'
  ) then
    alter table public.game_room_sessions
      add constraint game_room_sessions_host_scope_valid
      check (
        (
          host_scope is null
          and host_entity_id is null
          and parent_club_id is null
          and visitor_access_policy is null
          and host_name_snapshot is null
          and parent_club_name_snapshot is null
        )
        or
        (
          host_scope in ('buddy_group','club','zone','district')
          and host_entity_id is not null
          and visitor_access_policy in ('members_only','host_approval','invite_only')
          and host_name_snapshot is not null
          and (
            (host_scope='buddy_group' and parent_club_id is not null
              and parent_club_name_snapshot is not null)
            or
            (host_scope<>'buddy_group' and parent_club_id is null
              and parent_club_name_snapshot is null)
          )
        )
      );
  end if;
end;
$constraints$;

create index if not exists game_room_sessions_host_scope_entity_idx
  on public.game_room_sessions(host_scope,host_entity_id,status)
  where host_scope is not null;

comment on column public.game_room_sessions.host_scope is
  'Immediate host hierarchy level. NULL is reserved for grandfathered legacy rooms.';
comment on column public.game_room_sessions.host_entity_id is
  'ID of the Buddy Group, Club, Zone or District that owns a newly scoped room.';
comment on column public.game_room_sessions.parent_club_id is
  'Required parent Club for Buddy Group rooms; NULL for all other host scopes.';
comment on column public.game_room_sessions.visitor_access_policy is
  'members_only, host_approval or invite_only. Room codes never override this policy.';

alter table public.game_room_members
  add column if not exists participant_relationship text,
  add column if not exists admission_method text,
  add column if not exists admitted_by uuid references public.profiles(id);

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.game_room_members'::regclass
      and conname='game_room_members_relationship_valid'
  ) then
    alter table public.game_room_members
      add constraint game_room_members_relationship_valid
      check (
        participant_relationship is null
        or participant_relationship in ('host_member','visitor')
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid='public.game_room_members'::regclass
      and conname='game_room_members_admission_method_valid'
  ) then
    alter table public.game_room_members
      add constraint game_room_members_admission_method_valid
      check (
        admission_method is null
        or admission_method in ('legacy','room_code','invitation','host_approval')
      );
  end if;
end;
$constraints$;

comment on column public.game_room_members.participant_relationship is
  'Relationship to the room host at admission time: host_member or visitor.';
comment on column public.game_room_members.admission_method is
  'Auditable admission path for scoped rooms; NULL is retained for legacy memberships.';

create table if not exists public.game_room_access_requests (
  id uuid primary key default gen_random_uuid(),
  room_session_id uuid not null references public.game_room_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  requested_role text not null default 'watcher'
    check (requested_role in ('player','watcher')),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','cancelled')),
  requested_at timestamptz not null default clock_timestamp(),
  responded_at timestamptz,
  responded_by uuid references public.profiles(id),
  unique (id,room_session_id,user_id),
  check (
    (status='pending' and responded_at is null and responded_by is null)
    or
    (status<>'pending' and responded_at is not null)
  )
);

create unique index if not exists game_room_access_requests_one_pending_idx
  on public.game_room_access_requests(room_session_id,user_id)
  where status='pending';

create index if not exists game_room_access_requests_host_queue_idx
  on public.game_room_access_requests(room_session_id,status,requested_at);

alter table public.game_room_access_requests enable row level security;
revoke all on public.game_room_access_requests from anon,authenticated;

comment on table public.game_room_access_requests is
  'Visitor admission requests. Rows are read and changed only through authorised room RPCs.';

create table if not exists public.game_room_visits (
  id uuid primary key default gen_random_uuid(),
  room_session_id uuid not null references public.game_room_sessions(id) on delete restrict,
  room_member_id uuid not null unique references public.game_room_members(id) on delete restrict,
  visitor_user_id uuid not null references public.profiles(id) on delete restrict,

  host_scope text not null
    check (host_scope in ('buddy_group','club','zone','district')),
  host_entity_id uuid not null,
  host_name_snapshot text not null,
  parent_club_id uuid references public.clubs(id) on delete restrict,
  parent_club_name_snapshot text,

  home_club_id uuid references public.clubs(id) on delete set null,
  home_club_name_snapshot text,
  home_zone_id uuid references public.zones(id) on delete set null,
  home_zone_name_snapshot text,
  home_district_id uuid references public.districts(id) on delete set null,
  home_district_name_snapshot text,

  admission_method text not null
    check (admission_method in ('invitation','host_approval')),
  approved_by uuid not null references public.profiles(id) on delete restrict,
  started_at timestamptz not null default clock_timestamp(),
  ended_at timestamptz,
  check (ended_at is null or ended_at>=started_at),
  check (
    (host_scope='buddy_group' and parent_club_id is not null
      and parent_club_name_snapshot is not null)
    or
    (host_scope<>'buddy_group' and parent_club_id is null
      and parent_club_name_snapshot is null)
  )
);

create index if not exists game_room_visits_visitor_history_idx
  on public.game_room_visits(visitor_user_id,started_at desc);
create index if not exists game_room_visits_host_analytics_idx
  on public.game_room_visits(host_scope,host_entity_id,started_at desc);
create index if not exists game_room_visits_home_club_idx
  on public.game_room_visits(home_club_id,started_at desc)
  where home_club_id is not null;

alter table public.game_room_visits enable row level security;
revoke all on public.game_room_visits from anon,authenticated;

comment on table public.game_room_visits is
  'Immutable host/home organisation snapshots for visitor sessions. Points remain in score_ledger and are never duplicated here.';

alter table public.score_ledger
  add column if not exists visit_id uuid
  references public.game_room_visits(id) on delete set null;

create index if not exists score_ledger_visit_idx
  on public.score_ledger(visit_id,recorded_at desc)
  where visit_id is not null;

comment on column public.score_ledger.visit_id is
  'Optional visitor-session attribution for canonical score rows; it does not create a second point balance.';

-- Scope-specific defaults and approved pairs. These are separate from
-- game-specific player limits and from the platform-wide safety checks.
create table if not exists public.platform_room_scope_capacity_policy (
  host_scope text primary key
    check (host_scope in ('buddy_group','club','zone','district')),
  default_max_members integer not null check (default_max_members>0),
  default_max_active_players integer not null
    check (default_max_active_players>0 and default_max_active_players<=default_max_members),
  max_members_ceiling integer not null
    check (max_members_ceiling>=default_max_members),
  max_active_players_ceiling integer not null
    check (max_active_players_ceiling>=default_max_active_players
      and max_active_players_ceiling<=max_members_ceiling),
  allowed_capacity_options jsonb not null
    check (jsonb_typeof(allowed_capacity_options)='array'
      and jsonb_array_length(allowed_capacity_options)>0),
  is_active boolean not null default true,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.platform_room_scope_capacity_policy(
  host_scope,default_max_members,default_max_active_players,
  max_members_ceiling,max_active_players_ceiling,allowed_capacity_options
)
values
  ('buddy_group',20,16,30,24,
    '[{"max_members":20,"max_active_players":16},{"max_members":30,"max_active_players":24}]'::jsonb),
  ('club',100,80,200,160,
    '[{"max_members":100,"max_active_players":80},{"max_members":150,"max_active_players":120},{"max_members":200,"max_active_players":160}]'::jsonb),
  ('zone',300,240,500,400,
    '[{"max_members":300,"max_active_players":240},{"max_members":400,"max_active_players":320},{"max_members":500,"max_active_players":400}]'::jsonb),
  ('district',1000,800,2000,1600,
    '[{"max_members":1000,"max_active_players":800},{"max_members":1500,"max_active_players":1200},{"max_members":2000,"max_active_players":1600}]'::jsonb)
on conflict (host_scope) do nothing;

alter table public.platform_room_scope_capacity_policy enable row level security;
revoke all on public.platform_room_scope_capacity_policy from anon,authenticated;

comment on table public.platform_room_scope_capacity_policy is
  'Platform-controlled capacity defaults, approved option pairs and ceilings by room host hierarchy level.';
