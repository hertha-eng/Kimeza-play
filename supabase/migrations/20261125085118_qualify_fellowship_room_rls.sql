
drop policy if exists "Room members can view fellowship rooms" on public.fellowship_rooms;
create policy "Room members can view fellowship rooms" on public.fellowship_rooms for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=fellowship_rooms.id and mine.user_id=(select auth.uid()) and mine.left_at is null));

drop policy if exists "Room members can view room participants" on public.fellowship_room_members;
create policy "Room members can view room participants" on public.fellowship_room_members for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=fellowship_room_members.room_id and mine.user_id=(select auth.uid()) and mine.left_at is null));

drop policy if exists "Room members can view social messages" on public.fellowship_room_messages;
create policy "Room members can view social messages" on public.fellowship_room_messages for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=fellowship_room_messages.room_id and mine.user_id=(select auth.uid()) and mine.left_at is null));

drop policy if exists "Room members can view challenge queue" on public.fellowship_challenges;
create policy "Room members can view challenge queue" on public.fellowship_challenges for select to authenticated
using (exists(select 1 from public.fellowship_room_members mine where mine.room_id=fellowship_challenges.room_id and mine.user_id=(select auth.uid()) and mine.left_at is null));
