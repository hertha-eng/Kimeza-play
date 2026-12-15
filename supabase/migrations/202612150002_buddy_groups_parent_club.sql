-- Every Buddy Group is a sub-group of exactly one Club.
-- This migration fails closed if a group without a parent Club appeared
-- before deployment; it never guesses a parent from creator/member history.

alter table public.buddy_groups
  add column if not exists club_id uuid;

do $migration$
begin
  if exists (
    select 1 from public.buddy_groups
    where club_id is null
  ) then
    raise exception
      'Buddy Group parent Club is unresolved. Assign a valid club_id to every Buddy Group before applying this migration.';
  end if;
end;
$migration$;

alter table public.buddy_groups
  alter column club_id set not null;

do $migration$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.buddy_groups'::regclass
      and conname='buddy_groups_club_id_fkey'
  ) then
    alter table public.buddy_groups
      add constraint buddy_groups_club_id_fkey
      foreign key (club_id) references public.clubs(id)
      on delete restrict;
  end if;
end;
$migration$;

create index if not exists buddy_groups_club_id_idx
  on public.buddy_groups(club_id);

create index if not exists buddy_group_members_group_status_user_idx
  on public.buddy_group_members(buddy_group_id,status,user_id);

comment on column public.buddy_groups.club_id is
  'Mandatory parent Club. Buddy Groups are never independent organisations.';

-- The creator must be an active member of the parent Club. Once created,
-- the parent Club is immutable; a Buddy Group is not transferable.
create or replace function private.enforce_buddy_group_parent_club()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_active_membership_id uuid;
begin
  if tg_op = 'UPDATE'
     and new.club_id is distinct from old.club_id then
    raise exception 'A Buddy Group cannot be moved to another Club.';
  end if;

  select cm.id
    into v_active_membership_id
    from public.club_memberships cm
   where cm.club_id=new.club_id
     and cm.user_id=new.created_by
     and cm.status='active'::public.membership_status
   for share;

  if not found then
    raise exception 'The Buddy Group creator must be an active member of its parent Club.';
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_buddy_group_parent_club()
  from public, anon, authenticated;

drop trigger if exists buddy_groups_parent_club_guard
  on public.buddy_groups;
create trigger buddy_groups_parent_club_guard
before insert or update of club_id, created_by
on public.buddy_groups
for each row
execute function private.enforce_buddy_group_parent_club();

-- Invitations and active membership are both restricted to active members
-- of the exact parent Club. Historical declined/left rows remain readable.
create or replace function private.enforce_buddy_group_member_parent_club()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_parent_club_id uuid;
  v_active_membership_id uuid;
begin
  select bg.club_id
    into v_parent_club_id
    from public.buddy_groups bg
   where bg.id=new.buddy_group_id;

  if not found then
    raise exception 'Buddy Group not found.';
  end if;

  if new.status in ('invited','active') then
    select cm.id
      into v_active_membership_id
      from public.club_memberships cm
     where cm.club_id=v_parent_club_id
       and cm.user_id=new.user_id
       and cm.status='active'::public.membership_status
     for share;

    if not found then
      raise exception 'Buddy Group members must have active membership in the parent Club.';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_buddy_group_member_parent_club()
  from public, anon, authenticated;

drop trigger if exists buddy_group_members_parent_club_guard
  on public.buddy_group_members;
create trigger buddy_group_members_parent_club_guard
before insert or update of buddy_group_id, user_id, status
on public.buddy_group_members
for each row
execute function private.enforce_buddy_group_member_parent_club();

-- Leaving or transferring away from a Club ends all invited/active Buddy
-- Group memberships under that Club. Rejoining later requires a fresh action.
create or replace function private.end_buddy_group_membership_on_club_exit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
  v_club_id uuid;
  v_membership_ended boolean := false;
begin
  if tg_op='DELETE' then
    v_user_id := old.user_id;
    v_club_id := old.club_id;
    v_membership_ended := old.status='active'::public.membership_status;
  elsif old.status='active'::public.membership_status
     and (new.status <> 'active'::public.membership_status
          or new.club_id is distinct from old.club_id) then
    v_user_id := old.user_id;
    v_club_id := old.club_id;
    v_membership_ended := true;
  end if;

  if v_membership_ended then
    update public.buddy_group_members bgm
       set status='left'
      from public.buddy_groups bg
     where bg.id=bgm.buddy_group_id
       and bg.club_id=v_club_id
       and bgm.user_id=v_user_id
       and bgm.status in ('invited','active');
  end if;

  if tg_op='DELETE' then return old; end if;
  return new;
end;
$function$;

revoke all on function private.end_buddy_group_membership_on_club_exit()
  from public, anon, authenticated;

drop trigger if exists club_memberships_end_buddy_groups
  on public.club_memberships;
create trigger club_memberships_end_buddy_groups
after update of club_id,status or delete
on public.club_memberships
for each row
execute function private.end_buddy_group_membership_on_club_exit();

-- RLS helper now validates both the explicit Buddy Group membership and
-- active membership in its mandatory parent Club.
create or replace function private.is_active_buddy_group_member(
  p_group_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
      from public.buddy_group_members bgm
      join public.buddy_groups bg
        on bg.id=bgm.buddy_group_id
      join public.club_memberships cm
        on cm.club_id=bg.club_id
       and cm.user_id=bgm.user_id
       and cm.status='active'::public.membership_status
     where bgm.buddy_group_id=p_group_id
       and bgm.user_id=p_user_id
       and bgm.status='active'
  );
$function$;

revoke all on function private.is_active_buddy_group_member(uuid,uuid)
  from public;
grant execute on function private.is_active_buddy_group_member(uuid,uuid)
  to authenticated;


-- The creator is automatically a member of the new Buddy Group. This lets
-- group visibility and later room-host authority rely on active membership,
-- rather than a permanent creator bypass after someone leaves the Club.
create or replace function private.add_buddy_group_creator_as_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.buddy_group_members(
    buddy_group_id,user_id,status,joined_at
  )
  values(new.id,new.created_by,'active',clock_timestamp());

  return new;
end;
$function$;

revoke all on function private.add_buddy_group_creator_as_member()
  from public, anon, authenticated;

drop trigger if exists buddy_groups_add_creator_membership
  on public.buddy_groups;
create trigger buddy_groups_add_creator_membership
after insert on public.buddy_groups
for each row
execute function private.add_buddy_group_creator_as_member();

-- The creator is not a permanent visibility exception. The automatic
-- membership row keeps access while they remain a member of the parent Club.
drop policy if exists "Members can view own buddy groups"
  on public.buddy_groups;
create policy "Members can view own buddy groups"
  on public.buddy_groups
  for select to authenticated
  using (
    private.is_active_buddy_group_member(id,(select auth.uid()))
  );

drop policy if exists "Members can view own buddy group memberships"
  on public.buddy_group_members;
create policy "Members can view own buddy group memberships"
  on public.buddy_group_members
  for select to authenticated
  using (
    user_id=(select auth.uid())
    or private.is_active_buddy_group_member(buddy_group_id,(select auth.uid()))
  );
