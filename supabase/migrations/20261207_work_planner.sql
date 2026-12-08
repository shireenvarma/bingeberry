begin;

-- A single record is projected into both Tasks Calendar and Studio Work schedule.
create table if not exists public.planner_entries (
  id uuid primary key,
  client_id uuid references public.clients(id) on delete cascade,
  scheduled_on date not null check (scheduled_on between date '1901-01-01' and date '9998-12-31'),
  starts_at time without time zone,
  kind text not null check (kind in ('shoot','meeting','event','reminder','social')),
  format text,
  title text not null check (length(btrim(title)) between 1 and 180),
  brief text not null default '' check (length(brief)<=20000),
  refs text not null default '' check (length(refs)<=6000),
  assigned_ids uuid[] not null check (cardinality(assigned_ids) between 1 and 50),
  created_by uuid not null references public.profiles(id),
  version integer not null default 1,
  constraint planner_entry_format check (case when kind='social'
    then format is not null and format in ('post','reel','carousel') else format is null end)
);

create index if not exists planner_entries_day_idx on public.planner_entries(scheduled_on,id);
create index if not exists planner_entries_client_day_idx on public.planner_entries(client_id,scheduled_on,id);
create index if not exists planner_entries_assigned_idx on public.planner_entries using gin(assigned_ids);
alter table public.planner_entries enable row level security;
revoke all on public.planner_entries from public,anon,authenticated;
grant select on public.planner_entries to authenticated;
drop policy if exists planner_entries_staff_read on public.planner_entries;
create policy planner_entries_staff_read on public.planner_entries for select to authenticated using (
  public.is_member() and (public.is_admin() or assigned_ids @> array[(select auth.uid())])
);

create or replace function public.save_planner_entry(p_id uuid,p_expected integer,p_entry jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  actor uuid := auth.uid();
  admin boolean := public.is_admin(actor);
  prior public.planner_entries;
  item public.planner_entries;
begin
  if not public.is_member() then raise exception 'Staff access required' using errcode='42501'; end if;
  item := jsonb_populate_record(null::public.planner_entries,p_entry);
  if not admin and item.client_id is not null and not exists (
    select 1 from public.client_assignments where user_id=actor and client_id=item.client_id
  ) then raise exception 'Brand access required' using errcode='42501'; end if;
  item.assigned_ids := array(select distinct id from unnest(coalesce(item.assigned_ids,array[actor])) id order by id);
  if not admin and not (public.is_manager(actor) and item.client_id is not null)
    and item.assigned_ids<>array[actor] then raise exception 'You can only schedule for yourself' using errcode='42501'; end if;
  if exists (select 1 from unnest(item.assigned_ids) a(assignee) where not exists (
    select 1 from public.profiles p where p.id=a.assignee and p.approved and p.role in ('admin','manager','team')
  )) then raise exception 'Select active staff as assignees'; end if;

  select * into prior from public.planner_entries where id=p_id for update;
  if found then
    if not admin and (prior.created_by<>actor or not (prior.assigned_ids @> array[actor]) or (
      prior.client_id is not null and not exists (
        select 1 from public.client_assignments where user_id=actor and client_id=prior.client_id)
    )) then raise exception 'You cannot edit this entry' using errcode='42501'; end if;
    if prior.version is distinct from p_expected then raise exception 'Entry changed. Refresh the calendar and try again'; end if;
    update public.planner_entries set client_id=item.client_id, scheduled_on=item.scheduled_on,
      starts_at=item.starts_at, kind=item.kind, format=item.format, title=btrim(item.title),
      brief=coalesce(item.brief,''), refs=coalesce(item.refs,''), assigned_ids=item.assigned_ids,
      version=prior.version+1 where id=p_id;
  else
    if p_expected is not null then raise exception 'Entry no longer exists'; end if;
    insert into public.planner_entries(id,client_id,scheduled_on,starts_at,kind,format,title,brief,refs,assigned_ids,created_by)
      values(p_id,item.client_id,item.scheduled_on,item.starts_at,item.kind,item.format,btrim(item.title),
      coalesce(item.brief,''),coalesce(item.refs,''),item.assigned_ids,actor);
  end if;
  return p_id;
end;
$$;

create or replace function public.delete_planner_entry(p_id uuid,p_expected integer)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not public.is_member() then raise exception 'Staff access required' using errcode='42501'; end if;
  delete from public.planner_entries e where e.id=p_id and e.version=p_expected and
    (public.is_admin() or (e.created_by=auth.uid() and e.assigned_ids @> array[auth.uid()] and
      (e.client_id is null or exists(select 1 from public.client_assignments a where a.client_id=e.client_id and a.user_id=auth.uid()))));
  if not found then raise exception 'Entry changed, was removed, or is not editable'; end if;
end;
$$;

revoke all on function public.save_planner_entry(uuid,integer,jsonb),public.delete_planner_entry(uuid,integer) from public,anon,authenticated;
grant execute on function public.save_planner_entry(uuid,integer,jsonb),public.delete_planner_entry(uuid,integer) to authenticated;
commit;
notify pgrst,'reload schema';
