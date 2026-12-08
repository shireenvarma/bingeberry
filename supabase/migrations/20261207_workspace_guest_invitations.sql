begin;

-- Private delivery settings and a transactional outbox for scheduled work.
create table if not exists public.work_guest_settings (
  id uuid primary key default gen_random_uuid(),
  planner_id uuid unique references public.planner_entries(id) on delete cascade,
  task_id uuid unique references public.tasks(id) on delete cascade,
  organizer uuid not null references public.profiles(id),
  recipients text[] not null default '{}' check(cardinality(recipients)<=10),
  include_assignees boolean not null default false,
  reminder_hours integer not null default 24 check(reminder_hours in (0,3,24)),
  check(num_nonnulls(planner_id,task_id)=1)
);
create table if not exists public.work_guest_deliveries (
  id uuid primary key default gen_random_uuid(),
  settings_id uuid not null references public.work_guest_settings(id) on delete cascade,
  email text not null,
  stage text not null check(stage in ('invite','reminder')),
  title text not null,
  kind text not null,
  starts_at timestamptz not null,
  due_at timestamptz not null,
  expires_at timestamptz not null,
  lead_hours integer not null,
  reply_to text,
  attempts integer not null default 0,
  lease_until timestamptz,
  sent_at timestamptz,
  last_error text,
  unique(settings_id,email,stage,title,kind,starts_at,lead_hours)
);
create index if not exists work_guest_deliveries_due on public.work_guest_deliveries(due_at,id)
  where sent_at is null and attempts<5;
create table if not exists public.work_guest_daily_limits (
  user_id uuid not null references public.profiles(id),
  utc_day date not null,
  invites integer not null check(invites between 0 and 50),
  primary key(user_id,utc_day)
);
alter table public.work_guest_settings enable row level security;
alter table public.work_guest_deliveries enable row level security;
alter table public.work_guest_daily_limits enable row level security;
revoke all on public.work_guest_settings,public.work_guest_deliveries,public.work_guest_daily_limits from public,anon,authenticated;

create or replace function public.is_work_guest_email(value text)
returns boolean language sql immutable set search_path=pg_catalog as $$
  select coalesce(length(value)<=254 and value ~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$',false);
$$;

create or replace function public.can_manage_work_guests(p_type text,p_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.is_member() and case p_type when 'planner' then exists (
    select 1 from public.planner_entries e where e.id=p_id and (
      public.is_admin() or (e.created_by=auth.uid() and auth.uid()=any(e.assigned_ids) and
        (e.client_id is null or public.has_any_client_assignment(array[e.client_id]))))
  ) when 'task' then exists (
    select 1 from public.tasks t where t.id=p_id and (
      public.is_admin() or (
        (auth.uid()=any(t.assigned_user_ids) or t.assigned_user_id=auth.uid() or
          (public.is_manager() and public.has_any_client_assignment(t.client_ids || array[t.client_id]))) and
        not exists(select 1 from unnest(t.client_ids || array[t.client_id]) c(id)
          where c.id is not null and not public.has_any_client_assignment(array[c.id]))))
  ) else false end;
$$;

create or replace function public.get_work_guests(p_type text,p_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('recipients',g.recipients,'includeAssignees',g.include_assignees,'reminderHours',g.reminder_hours)
  from public.work_guest_settings g
  where ((p_type='planner' and g.planner_id=p_id) or (p_type='task' and g.task_id=p_id))
    and public.can_manage_work_guests(p_type,p_id);
$$;

create or replace function public.sync_work_guest_deliveries(p_type text,p_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  settings public.work_guest_settings;
  subject text; entry_kind text; assignees uuid[]; active boolean;
  appointment timestamptz; deadline timestamptz; remind_at timestamptz;
  audience text[]; reply text; queued integer;
  stamp timestamptz:=statement_timestamp();
  today_utc date:=(stamp at time zone 'UTC')::date;
begin
  if p_type='planner' then
    select e.title,e.kind,e.assigned_ids,e.kind in ('meeting','shoot','event') and e.starts_at is not null,
      (e.scheduled_on+e.starts_at) at time zone 'Asia/Kolkata'
    into subject,entry_kind,assignees,active,appointment from public.planner_entries e where e.id=p_id;
    deadline:=appointment;
    select g.* into settings from public.work_guest_settings g where g.planner_id=p_id for update;
  else
    select t.name,'task',t.assigned_user_ids||array[t.assigned_user_id],t.status<>'done' and t.repeat_type='none',
      (t.due_date+time '09:00') at time zone 'Asia/Kolkata',
      (t.due_date+1)::timestamp at time zone 'Asia/Kolkata'
    into subject,entry_kind,assignees,active,appointment,deadline from public.tasks t where t.id=p_id;
    select g.* into settings from public.work_guest_settings g where g.task_id=p_id for update;
  end if;
  if not found then return; end if;
  if not coalesce(active,false) or deadline<=stamp then
    delete from public.work_guest_deliveries d where d.settings_id=settings.id and d.sent_at is null;
    return;
  end if;

  select array_agg(distinct addr order by addr) into audience from (
    select unnest(settings.recipients) as addr
    union
    select lower(u.email) from auth.users u join public.profiles p on p.id=u.id
      where settings.include_assignees and p.id=any(assignees) and p.approved
        and p.role in ('admin','manager','team') and u.email_confirmed_at is not null
        and public.is_work_guest_email(u.email)
  ) emails;
  audience:=coalesce(audience,'{}');
  if cardinality(audience)>10 then raise exception 'You can email up to 10 people per entry.'; end if;
  select u.email into reply from auth.users u where u.id=settings.organizer
    and u.email_confirmed_at is not null and public.is_work_guest_email(u.email);

  delete from public.work_guest_deliveries d where d.settings_id=settings.id and d.sent_at is null and (
    not(d.email=any(audience)) or d.starts_at<>appointment or d.title<>subject or d.kind<>entry_kind
    or (d.stage='reminder' and d.lead_hours<>settings.reminder_hours)
  );
  insert into public.work_guest_deliveries(settings_id,email,stage,title,kind,starts_at,due_at,expires_at,lead_hours,reply_to)
    select settings.id,addr,'invite',subject,entry_kind,appointment,stamp,least(deadline,stamp+interval '23 hours'),0,reply
    from unnest(audience) addr on conflict do nothing;
  get diagnostics queued=row_count;
  if queued>0 then
    insert into public.work_guest_daily_limits values(coalesce(auth.uid(),settings.organizer),today_utc,queued)
    on conflict(user_id,utc_day) do update set invites=public.work_guest_daily_limits.invites+excluded.invites
      where public.work_guest_daily_limits.invites+excluded.invites<=50;
    if not found then raise exception 'The daily limit of 50 invitation emails has been reached.'; end if;
  end if;

  if settings.reminder_hours=0 then return; end if;
  remind_at:=appointment-make_interval(hours=>settings.reminder_hours);
  if remind_at<=stamp and settings.reminder_hours=24 then remind_at:=appointment-interval '3 hours'; end if;
  if remind_at<=stamp then return; end if;
  insert into public.work_guest_deliveries(settings_id,email,stage,title,kind,starts_at,due_at,expires_at,lead_hours,reply_to)
    select settings.id,addr,'reminder',subject,entry_kind,appointment,remind_at,deadline,settings.reminder_hours,reply
    from unnest(audience) addr where not exists (
      select 1 from public.work_guest_deliveries d where d.settings_id=settings.id and d.email=addr and
        d.stage='reminder' and d.starts_at=appointment and d.title=subject and d.sent_at is not null
    ) on conflict do nothing;
end;
$$;

create or replace function public.set_work_guests(p_type text,p_id uuid,p_guests jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  emails text[]; remember boolean:=coalesce((p_guests->>'remember')::boolean,false);
  include_staff boolean:=coalesce((p_guests->>'includeAssignees')::boolean,false);
  hours integer:=coalesce((p_guests->>'reminderHours')::integer,24);
  brand uuid; contacts text[]; next_contacts text[];
  kind text; timing timestamptz; repeating boolean;
begin
  if not public.can_manage_work_guests(p_type,p_id) then raise exception 'You cannot manage recipients for this entry.' using errcode='42501'; end if;
  if p_type='planner' then
    select e.client_id,e.kind,(e.scheduled_on+e.starts_at) at time zone 'Asia/Kolkata'
    into brand,kind,timing from public.planner_entries e where e.id=p_id for update;
  else
    select case when cardinality(t.client_ids)<=1 then t.client_id end,t.status,
      (t.due_date+1)::timestamp at time zone 'Asia/Kolkata',t.repeat_type<>'none'
    into brand,kind,timing,repeating from public.tasks t where t.id=p_id for update;
  end if;
  if not public.can_manage_work_guests(p_type,p_id) then raise exception 'You cannot manage recipients for this entry.' using errcode='42501'; end if;
  if jsonb_typeof(coalesce(p_guests->'recipients','[]'))<>'array' or hours not in (0,3,24) then raise exception 'Invalid email settings.'; end if;
  if jsonb_array_length(coalesce(p_guests->'recipients','[]'))>10 then raise exception 'You can email up to 10 people per entry.'; end if;
  emails:=array(select distinct lower(btrim(addr)) from jsonb_array_elements_text(coalesce(p_guests->'recipients','[]')) addr order by 1);
  if exists(select 1 from unnest(emails) addr where not public.is_work_guest_email(addr)) then raise exception 'Enter valid email addresses.'; end if;
  if cardinality(emails)>0 or include_staff then
    if p_type='planner' and (timing is null or kind not in ('meeting','event','shoot')) then
      raise exception 'Choose a time for the meeting, event, or shoot before emailing members.';
    elsif p_type='task' and (kind='done' or repeating) then
      raise exception 'Guest emails are available for open, one-time tasks only.';
    end if;
    if timing<=statement_timestamp() then raise exception 'Choose a future time before emailing members.'; end if;
  end if;

  if remember and cardinality(emails)>0 then
    if brand is null or not (public.is_admin() or (public.is_manager() and public.has_any_client_assignment(array[brand]))) then
      raise exception 'Only admins and assigned managers can save brand contacts.' using errcode='42501';
    end if;
    select regexp_split_to_array(c.email,'[,;[:space:]]+') into contacts from public.clients c where c.id=brand for update;
    next_contacts:=array(select distinct lower(addr) from unnest(contacts||emails) addr where public.is_work_guest_email(addr) order by 1);
    if cardinality(next_contacts)>30 then raise exception 'A brand can have up to 30 contact email addresses.'; end if;
    update public.clients set email=array_to_string(next_contacts,', ') where id=brand
      and email is distinct from array_to_string(next_contacts,', ');
  end if;

  if p_type='planner' then
    insert into public.work_guest_settings(planner_id,organizer,recipients,include_assignees,reminder_hours)
    values(p_id,auth.uid(),emails,include_staff,hours) on conflict(planner_id) do update set
      recipients=excluded.recipients,include_assignees=excluded.include_assignees,reminder_hours=excluded.reminder_hours;
  else
    insert into public.work_guest_settings(task_id,organizer,recipients,include_assignees,reminder_hours)
    values(p_id,auth.uid(),emails,include_staff,hours) on conflict(task_id) do update set
      recipients=excluded.recipients,include_assignees=excluded.include_assignees,reminder_hours=excluded.reminder_hours;
  end if;
  perform public.sync_work_guest_deliveries(p_type,p_id);
end;
$$;

create or replace function public.save_invited_planner_entry(p_id uuid,p_expected integer,p_entry jsonb,p_color text,p_guests jsonb)
returns uuid language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
  perform public.save_colored_planner_entry(p_id,p_expected,p_entry,p_color);
  perform public.set_work_guests('planner',p_id,p_guests);
  return p_id;
end;
$$;

create or replace function public.save_invited_task(p_task jsonb,p_expected timestamptz,p_template jsonb,p_color text,p_social text,p_guests jsonb)
returns uuid language plpgsql security invoker set search_path=pg_catalog,public as $$
declare saved_id uuid;
begin
  saved_id:=public.save_calendar_task(p_task,p_expected,p_template,p_color,p_social);
  perform public.set_work_guests('task',saved_id,p_guests);
  return saved_id;
end;
$$;

-- Refresh at commit so other task editors use the same settings and the final row.
create or replace function public.refresh_work_guests_after_edit()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform public.sync_work_guest_deliveries(tg_argv[0],new.id);
  return null;
end;
$$;
drop trigger if exists sync_planner_guest_emails on public.planner_entries;
create constraint trigger sync_planner_guest_emails after update on public.planner_entries
  deferrable initially deferred for each row when ((old.title,old.kind,old.scheduled_on,old.starts_at,old.assigned_ids)
    is distinct from (new.title,new.kind,new.scheduled_on,new.starts_at,new.assigned_ids))
  execute function public.refresh_work_guests_after_edit('planner');
drop trigger if exists sync_task_guest_emails on public.tasks;
create constraint trigger sync_task_guest_emails after update on public.tasks
  deferrable initially deferred for each row when ((old.name,old.due_date,old.assigned_user_ids,old.assigned_user_id,old.status,old.repeat_type)
    is distinct from (new.name,new.due_date,new.assigned_user_ids,new.assigned_user_id,new.status,new.repeat_type))
  execute function public.refresh_work_guests_after_edit('task');

create or replace function public.claim_work_guest_deliveries()
returns table(id uuid,email text,stage text,title text,kind text,starts_at timestamptz,reply_to text,attempt integer)
language sql security definer set search_path=pg_catalog,public as $$
  with picked as (
    select d.id from public.work_guest_deliveries d
    join public.work_guest_settings g on g.id=d.settings_id
    join public.profiles p on p.id=g.organizer and p.approved and p.role in ('admin','manager','team')
    where d.sent_at is null and d.attempts<5 and d.due_at<=now() and d.expires_at>now()
      and coalesce(d.lease_until,'-infinity')<now()
    order by d.due_at,d.id for update of d skip locked limit 10
  ), claimed as (
    update public.work_guest_deliveries d set attempts=d.attempts+1,lease_until=now()+interval '5 minutes'
    from picked where d.id=picked.id returning d.*
  ) select c.id,c.email,c.stage,c.title,c.kind,c.starts_at,c.reply_to,c.attempts from claimed c;
$$;

create or replace function public.finish_work_guest_delivery(p_id uuid,p_attempt integer,p_error text default null)
returns void language sql security definer set search_path=pg_catalog,public as $$
  update public.work_guest_deliveries set sent_at=case when p_error is null then now() else null end,
    last_error=left(p_error,500),lease_until=now()+interval '5 minutes'
  where id=p_id and attempts=p_attempt and sent_at is null;
$$;

revoke all on function public.can_manage_work_guests(text,uuid),public.sync_work_guest_deliveries(text,uuid),
  public.refresh_work_guests_after_edit(),public.get_work_guests(text,uuid),public.set_work_guests(text,uuid,jsonb),
  public.save_invited_planner_entry(uuid,integer,jsonb,text,jsonb),
  public.save_invited_task(jsonb,timestamptz,jsonb,text,text,jsonb),public.claim_work_guest_deliveries(),
  public.finish_work_guest_delivery(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.get_work_guests(text,uuid),public.set_work_guests(text,uuid,jsonb),
  public.save_invited_planner_entry(uuid,integer,jsonb,text,jsonb),
  public.save_invited_task(jsonb,timestamptz,jsonb,text,text,jsonb) to authenticated;
grant execute on function public.claim_work_guest_deliveries(),public.finish_work_guest_delivery(uuid,integer,text) to service_role;
commit;
notify pgrst,'reload schema';
