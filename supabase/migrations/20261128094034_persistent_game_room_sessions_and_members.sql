create table public.game_room_sessions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  created_by uuid not null references public.profiles(id),
  room_code text unique,
  status text not null default 'open'
    check (status in ('open','closed')),
  expires_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz
);

create table public.game_room_members (
  id uuid primary key default gen_random_uuid(),
  room_session_id uuid not null references public.game_room_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  member_role text not null check (member_role in ('player','watcher')),
  status text not null default 'active' check (status in ('invited','active','left','revoked')),
  invited_by uuid not null references public.profiles(id),
  invited_at timestamptz not null default clock_timestamp(),
  joined_at timestamptz,
  left_at timestamptz,
  unique (room_session_id,user_id),
  check (
    (status='active' and joined_at is not null and left_at is null)
    or (status='left' and left_at is not null)
    or status in ('invited','revoked')
  )
);

alter table public.matches add column room_session_id uuid
  references public.game_room_sessions(id) on delete set null;

create index matches_room_session_idx on public.matches(room_session_id,created_at);
create index game_room_members_user_status_idx on public.game_room_members(user_id,status,room_session_id);
create index game_room_members_session_role_idx on public.game_room_members(room_session_id,member_role,status);

alter table public.game_room_sessions enable row level security;
alter table public.game_room_members enable row level security;
revoke all on table public.game_room_sessions from anon,authenticated;
revoke all on table public.game_room_members from anon,authenticated;

do $block$
declare v_match record; v_session_id uuid;
begin
  for v_match in
    select id,title,created_by,room_code,status,room_expires_at,ended_at
    from public.matches order by created_at,id
  loop
    insert into public.game_room_sessions(title,created_by,room_code,status,expires_at,closed_at)
    values(
      v_match.title,v_match.created_by,v_match.room_code,
      case when v_match.status in ('open','in_progress') then 'open' else 'closed' end,
      v_match.room_expires_at,
      case when v_match.status in ('open','in_progress') then null else coalesce(v_match.ended_at,clock_timestamp()) end
    ) returning id into v_session_id;

    update public.matches set room_session_id=v_session_id where id=v_match.id;

    insert into public.game_room_members(room_session_id,user_id,member_role,status,invited_by,invited_at,joined_at)
    select v_session_id,mp.user_id,'player','active',v_match.created_by,mp.joined_at,mp.joined_at
    from public.match_participants mp where mp.match_id=v_match.id
    on conflict(room_session_id,user_id) do nothing;

    insert into public.game_room_members(room_session_id,user_id,member_role,status,invited_by,invited_at,joined_at,left_at)
    select v_session_id,mw.user_id,'watcher',
      case when mw.status='watching' then 'active'
           when mw.status='invited' then 'invited'
           when mw.status='revoked' then 'revoked'
           else 'left' end,
      mw.invited_by,mw.invited_at,mw.joined_at,mw.left_at
    from public.match_watchers mw where mw.match_id=v_match.id
    on conflict(room_session_id,user_id) do nothing;
  end loop;
end;
$block$;

