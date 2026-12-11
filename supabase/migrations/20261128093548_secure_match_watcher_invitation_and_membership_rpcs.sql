create or replace function public.invite_match_watcher(p_match_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_match public.matches%rowtype;
  v_watcher public.match_watchers%rowtype;
begin
  if v_uid is null then raise exception 'Sign in to invite a watcher.'; end if;
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'Choose another member to invite.';
  end if;

  select * into v_match
  from public.matches
  where id = p_match_id
  for update;

  if not found or v_match.status not in ('open'::public.match_status, 'in_progress'::public.match_status) then
    raise exception 'This room is not accepting watchers.';
  end if;

  if not exists (
    select 1 from public.match_participants
    where match_id = p_match_id and user_id = v_uid
  ) then
    raise exception 'Only a player in this room can invite a watcher.';
  end if;

  if exists (
    select 1 from public.match_participants
    where match_id = p_match_id and user_id = p_user_id
  ) then
    raise exception 'That member is already a player in this room.';
  end if;

  if not exists (
    select 1 from public.club_memberships
    where user_id = p_user_id and status = 'active'::public.membership_status
  ) then
    raise exception 'Only members with an active club membership can be invited.';
  end if;

  insert into public.match_watchers(match_id, user_id, invited_by, status, invited_at, joined_at, left_at)
  values (p_match_id, p_user_id, v_uid, 'invited', clock_timestamp(), null, null)
  on conflict (match_id, user_id) do update
    set invited_by = excluded.invited_by,
        status = 'invited',
        invited_at = clock_timestamp(),
        joined_at = null,
        left_at = null
  returning * into v_watcher;

  return jsonb_build_object(
    'id', v_watcher.id,
    'match_id', v_watcher.match_id,
    'user_id', v_watcher.user_id,
    'status', v_watcher.status,
    'invited_at', v_watcher.invited_at
  );
end;
$function$;

create or replace function public.join_match_as_watcher(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_match public.matches%rowtype;
  v_watcher public.match_watchers%rowtype;
begin
  if v_uid is null then raise exception 'Sign in to join as a watcher.'; end if;

  select * into v_match
  from public.matches
  where id = p_match_id
  for update;

  if not found or v_match.status not in ('open'::public.match_status, 'in_progress'::public.match_status) then
    raise exception 'This room is no longer accepting watchers.';
  end if;

  if exists (
    select 1 from public.match_participants
    where match_id = p_match_id and user_id = v_uid
  ) then
    raise exception 'You are already a player in this room.';
  end if;

  if not exists (
    select 1 from public.club_memberships
    where user_id = v_uid and status = 'active'::public.membership_status
  ) then
    raise exception 'An active club membership is required to watch Kimeza games.';
  end if;

  update public.match_watchers
  set status = 'watching', joined_at = clock_timestamp(), left_at = null
  where match_id = p_match_id and user_id = v_uid and status = 'invited'
  returning * into v_watcher;

  if not found then
    if exists (
      select 1 from public.match_watchers
      where match_id = p_match_id and user_id = v_uid and status = 'watching'
    ) then
      raise exception 'You are already watching this room.';
    end if;
    raise exception 'You need an active invitation to watch this room.';
  end if;

  return jsonb_build_object(
    'id', v_watcher.id,
    'match_id', v_watcher.match_id,
    'user_id', v_watcher.user_id,
    'status', v_watcher.status,
    'joined_at', v_watcher.joined_at
  );
end;
$function$;

create or replace function public.leave_match_watcher(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in to leave the room.'; end if;

  update public.match_watchers
  set status = 'left', left_at = clock_timestamp()
  where match_id = p_match_id
    and user_id = v_uid
    and status in ('invited', 'watching');

  if not found then raise exception 'You do not have an active watcher invitation or session.'; end if;
end;
$function$;

create or replace function public.revoke_match_watcher_invitation(p_match_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_creator uuid;
begin
  if v_uid is null then raise exception 'Sign in to manage watcher invitations.'; end if;

  select created_by into v_creator
  from public.matches
  where id = p_match_id;

  if not found then raise exception 'Room not found.'; end if;

  update public.match_watchers
  set status = 'revoked', left_at = case when status = 'watching' then clock_timestamp() else left_at end
  where match_id = p_match_id
    and user_id = p_user_id
    and status in ('invited', 'watching')
    and (invited_by = v_uid or v_creator = v_uid);

  if not found then raise exception 'You cannot revoke this invitation, or it is no longer active.'; end if;
end;
$function$;

revoke all on function public.invite_match_watcher(uuid, uuid) from public, anon;
revoke all on function public.join_match_as_watcher(uuid) from public, anon;
revoke all on function public.leave_match_watcher(uuid) from public, anon;
revoke all on function public.revoke_match_watcher_invitation(uuid, uuid) from public, anon;

grant execute on function public.invite_match_watcher(uuid, uuid) to authenticated;
grant execute on function public.join_match_as_watcher(uuid) to authenticated;
grant execute on function public.leave_match_watcher(uuid) to authenticated;
grant execute on function public.revoke_match_watcher_invitation(uuid, uuid) to authenticated;

