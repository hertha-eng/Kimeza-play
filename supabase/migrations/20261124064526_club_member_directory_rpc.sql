create or replace function private.list_club_members(p_club_id uuid)
returns table (
  membership_id uuid,
  user_id uuid,
  display_name text,
  avatar_url text,
  status public.membership_status,
  joined_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_club_admin(p_club_id, auth.uid()) then
    raise exception 'You are not authorised to view members of this club';
  end if;

  return query
  select m.id, m.user_id, p.display_name, p.avatar_url, m.status, m.joined_at, m.created_at
  from public.club_memberships m
  join public.profiles p on p.id = m.user_id
  where m.club_id = p_club_id
    and m.status in ('active'::public.membership_status, 'pending'::public.membership_status)
  order by case when m.status = 'pending'::public.membership_status then 0 else 1 end,
           coalesce(m.joined_at, m.created_at) desc;
end;
$$;

revoke all on function private.list_club_members(uuid) from public, anon;
grant execute on function private.list_club_members(uuid) to authenticated;

create or replace function public.list_club_members(p_club_id uuid)
returns table (
  membership_id uuid,
  user_id uuid,
  display_name text,
  avatar_url text,
  status public.membership_status,
  joined_at timestamptz,
  created_at timestamptz
)
language sql
security invoker
set search_path = ''
as $$ select * from private.list_club_members(p_club_id); $$;

revoke all on function public.list_club_members(uuid) from public, anon;
grant execute on function public.list_club_members(uuid) to authenticated;