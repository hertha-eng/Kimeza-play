
create or replace function private.is_active_fellowship_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path=''
as $$
  select exists(
    select 1 from public.fellowship_room_members rm
    where rm.room_id=p_room_id
      and rm.user_id=(select auth.uid())
      and rm.left_at is null
  );
$$;
revoke all on function private.is_active_fellowship_member(uuid) from public,anon,authenticated;

drop policy if exists "Room members can view fellowship rooms" on public.fellowship_rooms;
create policy "Room members can view fellowship rooms" on public.fellowship_rooms
for select to authenticated using (private.is_active_fellowship_member(id));

drop policy if exists "Room members can view room participants" on public.fellowship_room_members;
create policy "Room members can view room participants" on public.fellowship_room_members
for select to authenticated using (private.is_active_fellowship_member(room_id));

drop policy if exists "Room members can view social messages" on public.fellowship_room_messages;
create policy "Room members can view social messages" on public.fellowship_room_messages
for select to authenticated using (private.is_active_fellowship_member(room_id));

drop policy if exists "Room members can view challenge queue" on public.fellowship_challenges;
create policy "Room members can view challenge queue" on public.fellowship_challenges
for select to authenticated using (private.is_active_fellowship_member(room_id));
