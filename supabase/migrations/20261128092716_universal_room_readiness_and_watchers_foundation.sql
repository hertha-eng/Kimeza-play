alter table public.matches
  add column min_players integer not null default 2,
  add constraint matches_min_players_valid
    check (min_players >= 1 and min_players <= max_players);

alter table public.match_participants
  add column is_ready boolean not null default false,
  add column ready_at timestamptz;

create table public.match_watchers (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  invited_by uuid not null references public.profiles(id),
  status text not null default 'invited'
    check (status in ('invited', 'watching', 'left', 'revoked')),
  invited_at timestamptz not null default clock_timestamp(),
  joined_at timestamptz,
  left_at timestamptz,
  unique (match_id, user_id),
  check (
    (status = 'watching' and joined_at is not null and left_at is null)
    or status <> 'watching'
  )
);

create index match_watchers_user_status_idx
  on public.match_watchers(user_id, status, invited_at desc);

create index match_watchers_match_status_idx
  on public.match_watchers(match_id, status, invited_at);

alter table public.match_watchers enable row level security;

revoke all on table public.match_watchers from anon, authenticated;

