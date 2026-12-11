
-- Kimeza Play persistent club fellowship rooms (social layer)
create type public.fellowship_member_kind as enum ('home_member','visiting_member','guest');
create type public.fellowship_room_status as enum ('social','active_game','closed');
create type public.fellowship_challenge_status as enum ('queued','offered','accepted','declined','expired','cancelled','completed');

create table public.fellowship_rooms (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  title text not null,
  created_by uuid not null references public.profiles(id),
  status public.fellowship_room_status not null default 'social',
  break_duration_seconds integer not null default 300 check (break_duration_seconds between 60 and 1800),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index fellowship_rooms_club_open_idx on public.fellowship_rooms(club_id,status,opened_at desc);

create table public.fellowship_room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.fellowship_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  member_kind public.fellowship_member_kind not null,
  home_club_id uuid references public.clubs(id),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  unique(room_id,user_id),
  check ((member_kind='home_member' and home_club_id is not null) or member_kind<>'home_member')
);
create index fellowship_room_members_room_idx on public.fellowship_room_members(room_id,joined_at);
create index fellowship_room_members_user_idx on public.fellowship_room_members(user_id,joined_at desc);

create table public.fellowship_room_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.fellowship_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  message text not null check (length(trim(message)) between 1 and 500),
  message_kind text not null default 'comment' check (message_kind in ('comment','reaction','system')),
  created_at timestamptz not null default now()
);
create index fellowship_room_messages_room_time_idx on public.fellowship_room_messages(room_id,created_at desc);

create table public.fellowship_challenges (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.fellowship_rooms(id) on delete cascade,
  challenger_id uuid not null references public.profiles(id),
  challenged_id uuid references public.profiles(id),
  game_code text not null,
  queue_position integer not null,
  status public.fellowship_challenge_status not null default 'queued',
  offered_at timestamptz,
  responded_at timestamptz,
  expires_at timestamptz,
  match_id uuid references public.matches(id),
  created_at timestamptz not null default now(),
  check (challenged_id is null or challenged_id<>challenger_id)
);
create index fellowship_challenges_queue_idx on public.fellowship_challenges(room_id,status,queue_position,created_at);

alter table public.fellowship_rooms enable row level security;
alter table public.fellowship_room_members enable row level security;
alter table public.fellowship_room_messages enable row level security;
alter table public.fellowship_challenges enable row level security;

grant select on public.fellowship_rooms,public.fellowship_room_members,public.fellowship_room_messages,public.fellowship_challenges to authenticated;

create policy "Room members can view fellowship rooms"
on public.fellowship_rooms for select to authenticated
using (exists(select 1 from public.fellowship_room_members rm where rm.room_id=id and rm.user_id=(select auth.uid()) and rm.left_at is null));

create policy "Room members can view room participants"
on public.fellowship_room_members for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=room_id and mine.user_id=(select auth.uid()) and mine.left_at is null));

create policy "Room members can view social messages"
on public.fellowship_room_messages for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=room_id and mine.user_id=(select auth.uid()) and mine.left_at is null));

create policy "Room members can view challenge queue"
on public.fellowship_challenges for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=room_id and mine.user_id=(select auth.uid()) and mine.left_at is null));

create or replace function public.create_fellowship_room(
 p_club_id uuid,p_title text default 'Club Fellowship',p_break_seconds integer default 300
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_room uuid;
begin
 if v_user is null then raise exception 'Sign in to open a fellowship room.'; end if;
 if not private.is_club_admin(p_club_id,v_user) then raise exception 'Only an administrator of this club can open its fellowship room.'; end if;
 if p_break_seconds not between 60 and 1800 then raise exception 'Break duration must be between 1 and 30 minutes.'; end if;
 insert into public.fellowship_rooms(club_id,title,created_by,break_duration_seconds)
 values(p_club_id,left(coalesce(nullif(trim(p_title),''),'Club Fellowship'),80),v_user,p_break_seconds)
 returning id into v_room;
 insert into public.fellowship_room_members(room_id,user_id,member_kind,home_club_id)
 values(v_room,v_user,'home_member',p_club_id);
 return v_room;
end $$;

create or replace function public.join_fellowship_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_club uuid; v_home uuid; v_kind public.fellowship_member_kind;
begin
 if v_user is null then raise exception 'Sign in to join this room.'; end if;
 select club_id into v_club from public.fellowship_rooms where id=p_room_id and status<>'closed';
 if not found then raise exception 'This fellowship room is unavailable.'; end if;
 select club_id into v_home from public.club_memberships where user_id=v_user and status='active' limit 1;
 if v_home=v_club then v_kind:='home_member';
 elsif v_home is not null then v_kind:='visiting_member';
 else v_kind:='guest'; end if;
 insert into public.fellowship_room_members(room_id,user_id,member_kind,home_club_id)
 values(p_room_id,v_user,v_kind,case when v_kind='home_member' then v_club else v_home end)
 on conflict(room_id,user_id) do update set left_at=null;
 return jsonb_build_object('room_id',p_room_id,'member_kind',v_kind,'home_club_id',v_home);
end $$;

create or replace function public.leave_fellowship_room(p_room_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 update public.fellowship_room_members set left_at=now()
 where room_id=p_room_id and user_id=auth.uid() and left_at is null;
 if not found then raise exception 'You are not an active member of this room.'; end if;
end $$;

create or replace function public.post_fellowship_message(p_room_id uuid,p_message text,p_kind text default 'comment')
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Sign in to post.'; end if;
 if not exists(select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=auth.uid() and left_at is null) then raise exception 'Join the room before posting.'; end if;
 if p_kind not in ('comment','reaction') or length(trim(coalesce(p_message,''))) not between 1 and 500 then raise exception 'Invalid room message.'; end if;
 insert into public.fellowship_room_messages(room_id,user_id,message,message_kind)
 values(p_room_id,auth.uid(),trim(p_message),p_kind) returning id into v_id;
 return v_id;
end $$;

create or replace function public.queue_fellowship_challenge(p_room_id uuid,p_game_code text,p_challenged_id uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_pos integer;
begin
 if auth.uid() is null then raise exception 'Sign in to request a match.'; end if;
 if not exists(select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=auth.uid() and left_at is null) then raise exception 'Join the room before requesting a match.'; end if;
 if p_challenged_id=auth.uid() then raise exception 'You cannot challenge yourself.'; end if;
 if p_challenged_id is not null and not exists(select 1 from public.fellowship_room_members where room_id=p_room_id and user_id=p_challenged_id and left_at is null) then raise exception 'That player is not in this room.'; end if;
 if not exists(select 1 from public.fellowship_rooms where id=p_room_id and status='social') then raise exception 'Challenges can only be queued during the social break.'; end if;
 select coalesce(max(queue_position),0)+1 into v_pos from public.fellowship_challenges where room_id=p_room_id and status in ('queued','offered');
 insert into public.fellowship_challenges(room_id,challenger_id,challenged_id,game_code,queue_position)
 values(p_room_id,auth.uid(),p_challenged_id,lower(trim(p_game_code)),v_pos) returning id into v_id;
 return v_id;
end $$;

create or replace function public.respond_fellowship_challenge(p_challenge_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path='' as $$
declare v_ch public.fellowship_challenges%rowtype;
begin
 select * into v_ch from public.fellowship_challenges where id=p_challenge_id for update;
 if not found then raise exception 'Challenge not found.'; end if;
 if auth.uid() is null or (v_ch.challenged_id is not null and v_ch.challenged_id<>auth.uid()) then raise exception 'You are not authorised to respond to this challenge.'; end if;
 if v_ch.status not in ('queued','offered') then raise exception 'This challenge is no longer active.'; end if;
 if not exists(select 1 from public.fellowship_room_members where room_id=v_ch.room_id and user_id=auth.uid() and left_at is null) then raise exception 'Join the room before responding.'; end if;
 update public.fellowship_challenges set status=case when p_accept then 'accepted'::public.fellowship_challenge_status else 'declined'::public.fellowship_challenge_status end,
 responded_at=now() where id=p_challenge_id;
end $$;

revoke all on function public.create_fellowship_room(uuid,text,integer) from public,anon;
revoke all on function public.join_fellowship_room(uuid) from public,anon;
revoke all on function public.leave_fellowship_room(uuid) from public,anon;
revoke all on function public.post_fellowship_message(uuid,text,text) from public,anon;
revoke all on function public.queue_fellowship_challenge(uuid,text,uuid) from public,anon;
revoke all on function public.respond_fellowship_challenge(uuid,boolean) from public,anon;
grant execute on function public.create_fellowship_room(uuid,text,integer) to authenticated;
grant execute on function public.join_fellowship_room(uuid) to authenticated;
grant execute on function public.leave_fellowship_room(uuid) to authenticated;
grant execute on function public.post_fellowship_message(uuid,text,text) to authenticated;
grant execute on function public.queue_fellowship_challenge(uuid,text,uuid) to authenticated;
grant execute on function public.respond_fellowship_challenge(uuid,boolean) to authenticated;
