begin;

-- Apply after the Work Planner and Social Deliverables migrations.
-- Full client records are for admins and assigned staff. Shared Work can keep
-- a brand label without taking a copy of the client's notes or contact data.
drop policy if exists clients_select_authenticated on public.clients;
create policy clients_select_authenticated on public.clients for select to authenticated using (
  public.is_member() and (public.is_admin() or public.has_any_client_assignment(array[id]))
);
create or replace function public.client_work_labels()
returns table(id uuid,name text,type text,color text,sort_order integer)
language sql stable security definer set search_path=pg_catalog,public as $$
  select c.id,c.name,c.type,c.color,c.sort_order from public.clients c
  where public.is_member() and (public.is_admin() or public.has_any_client_assignment(array[c.id]) or exists (
    select 1 from public.tasks t where t.client_id=c.id or t.client_ids @> array[c.id]
  ));
$$;

create or replace function public.enforce_client_management_scope()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if not (public.is_member() and public.is_manager()) then raise exception 'Brand management access required.' using errcode='42501'; end if;
    if tg_op='INSERT' then
      insert into public.client_assignments(user_id,client_id) values(auth.uid(),new.id) on conflict do nothing;
    elsif not public.has_any_client_assignment(array[old.id]) then
      raise exception 'You can only manage assigned brands.' using errcode='42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists clients_scope_update on public.clients;
create trigger clients_scope_update before update on public.clients for each row execute function public.enforce_client_management_scope();
drop trigger if exists clients_scope_insert on public.clients;
create trigger clients_scope_insert after insert on public.clients for each row execute function public.enforce_client_management_scope();

alter table public.tasks add column if not exists calendar_color text
  check(calendar_color in ('sage','sky','amber','rose','plum','slate'));
alter table public.planner_entries add column if not exists calendar_color text
  check(calendar_color in ('sage','sky','amber','rose','plum','slate'));
alter table public.studio_posts add column if not exists calendar_color text
  check(calendar_color in ('sage','sky','amber','rose','plum','slate'));

create or replace function public.save_calendar_task(p_task jsonb,p_expected timestamptz,p_template jsonb,p_color text,p_social text default null)
returns uuid language plpgsql security invoker set search_path=pg_catalog,public as $$
declare task_id uuid;
begin
  if not public.is_member() then raise exception 'Staff access required.'; end if;
  if p_social is not null then
    task_id:=public.create_social_brief(p_task,p_social);
  else
    task_id:=public.save_task(p_task,p_expected,p_template);
  end if;
  update public.tasks set calendar_color=p_color where id=task_id;
  if not found then raise exception 'Task is not editable.'; end if;
  return task_id;
end;
$$;

create or replace function public.save_colored_planner_entry(p_id uuid,p_expected integer,p_entry jsonb,p_color text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform public.save_planner_entry(p_id,p_expected,p_entry);
  update public.planner_entries set calendar_color=p_color where id=p_id;
  return p_id;
end;
$$;

create or replace function public.copy_social_brief_color()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.source_task_id is not null and new.source_task_id is distinct from old.source_task_id then
    select calendar_color into new.calendar_color from public.tasks where id=new.source_task_id;
  end if;
  return new;
end;
$$;
drop trigger if exists studio_copy_brief_color on public.studio_posts;
create trigger studio_copy_brief_color before update of source_task_id on public.studio_posts
  for each row execute function public.copy_social_brief_color();

create table if not exists public.planner_reminder_checks (
  entry_id uuid not null references public.planner_entries(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key(entry_id,user_id)
);
alter table public.planner_reminder_checks enable row level security;
revoke all on public.planner_reminder_checks from public,anon,authenticated;
grant select on public.planner_reminder_checks to authenticated;
drop policy if exists planner_own_reminder_checks on public.planner_reminder_checks;
create policy planner_own_reminder_checks on public.planner_reminder_checks for select to authenticated
  using (public.is_member() and user_id=(select auth.uid()));
create or replace function public.set_planner_reminder_checked(p_id uuid,p_checked boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=auth.uid();
begin
  if not public.is_member() then raise exception 'Staff access required.'; end if;
  perform 1 from public.planner_entries e where e.id=p_id and e.kind='reminder' and e.assigned_ids @> array[actor] for share;
  if not found then raise exception 'This reminder is not assigned to you.' using errcode='42501'; end if;
  if p_checked then
    insert into public.planner_reminder_checks(entry_id,user_id) values(p_id,actor) on conflict do nothing;
  else
    delete from public.planner_reminder_checks where entry_id=p_id and user_id=actor;
  end if;
end;
$$;

-- Reserve past/saved occurrence identities so completed/deleted work does not
-- get resurrected as a projected recurrence.
create or replace function public.calendar_occurrence_keys(p_first date,p_last date)
returns table(template_id text,due_date date) language sql stable security definer set search_path=pg_catalog,public as $$
  select o.template_id,o.due_date from public.task_occurrences o
  where public.is_member() and p_last-p_first between 0 and 42 and o.due_date between p_first and p_last;
$$;
create index if not exists task_occurrences_due_lookup_idx on public.task_occurrences(due_date,template_id);

revoke all on function public.client_work_labels(),public.save_calendar_task(jsonb,timestamptz,jsonb,text,text),
  public.save_colored_planner_entry(uuid,integer,jsonb,text),public.set_planner_reminder_checked(uuid,boolean),
  public.calendar_occurrence_keys(date,date) from public,anon,authenticated;
grant execute on function public.client_work_labels(),public.save_calendar_task(jsonb,timestamptz,jsonb,text,text),
  public.save_colored_planner_entry(uuid,integer,jsonb,text),public.set_planner_reminder_checked(uuid,boolean),
  public.calendar_occurrence_keys(date,date) to authenticated;
commit;
notify pgrst,'reload schema';
