begin;

alter table public.planner_entries add column if not exists meeting_url text;
alter table public.planner_entries add column if not exists meeting_revision integer not null default 0;
alter table public.planner_entries drop constraint if exists planner_meeting_url_check;
alter table public.planner_entries add constraint planner_meeting_url_check check (
  meeting_url is null or (kind='meeting' and meeting_url ~ '^https://meet\.google\.com/[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3}$')
);

alter table public.work_guest_deliveries
  add column if not exists meeting_revision integer not null default 0,
  add column if not exists cancelled_meeting_id uuid,
  add column if not exists recipient_name text,
  alter column settings_id drop not null;
alter table public.work_guest_deliveries drop constraint if exists work_guest_deliveries_stage_check;
alter table public.work_guest_deliveries add constraint work_guest_deliveries_stage_check check (
  (stage in ('invite','reminder') and settings_id is not null and cancelled_meeting_id is null)
  or (stage='cancel' and kind='meeting' and settings_id is null and cancelled_meeting_id is not null)
);
do $$
declare old_name text;
begin
  select conname into old_name from pg_constraint where conrelid='public.work_guest_deliveries'::regclass
    and contype='u' and pg_get_constraintdef(oid)='UNIQUE (settings_id, email, stage, title, kind, starts_at, lead_hours)';
  if old_name is not null then
    execute format('alter table public.work_guest_deliveries drop constraint %I',old_name);
  end if;
end;
$$;
create unique index if not exists work_guest_delivery_version on public.work_guest_deliveries
  (settings_id,email,stage,title,kind,starts_at,lead_hours,meeting_revision);
create unique index if not exists work_guest_cancellation_once on public.work_guest_deliveries
  (cancelled_meeting_id,email,meeting_revision) where stage='cancel';

create or replace function public.track_planner_meeting_revision()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if new.kind<>'meeting' then new.meeting_url:=null; end if;
  if new.kind='meeting' and (old.kind,old.title,old.scheduled_on,old.starts_at,old.meeting_url)
    is distinct from (new.kind,new.title,new.scheduled_on,new.starts_at,new.meeting_url) then
    new.meeting_revision:=old.meeting_revision+1;
  end if;
  return new;
end;
$$;
drop trigger if exists planner_track_meeting_revision on public.planner_entries;
create trigger planner_track_meeting_revision before update on public.planner_entries
  for each row execute function public.track_planner_meeting_revision();

create or replace function public.stamp_guest_meeting_revision()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  select e.meeting_revision into new.meeting_revision
  from public.work_guest_settings g join public.planner_entries e on e.id=g.planner_id where g.id=new.settings_id;
  return new;
end;
$$;
drop trigger if exists work_guest_stamp_meeting_revision on public.work_guest_deliveries;
create trigger work_guest_stamp_meeting_revision before insert on public.work_guest_deliveries for each row
  when (new.kind='meeting' and new.stage<>'cancel') execute function public.stamp_guest_meeting_revision();

create or replace function public.refresh_work_guests_after_edit()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_argv[0]='planner' then
    delete from public.work_guest_deliveries d using public.work_guest_settings g,public.planner_entries e
    where e.id=new.id and g.planner_id=e.id and d.settings_id=g.id and d.kind='meeting'
      and d.sent_at is null and d.meeting_revision<>e.meeting_revision;
  end if;
  perform public.sync_work_guest_deliveries(tg_argv[0],new.id);
  return null;
end;
$$;
drop trigger if exists sync_planner_guest_emails on public.planner_entries;
create constraint trigger sync_planner_guest_emails after update on public.planner_entries
  deferrable initially deferred for each row when ((old.title,old.kind,old.scheduled_on,old.starts_at,old.assigned_ids,old.meeting_url)
    is distinct from (new.title,new.kind,new.scheduled_on,new.starts_at,new.assigned_ids,new.meeting_url))
  execute function public.refresh_work_guests_after_edit('planner');

create or replace function public.save_planner_meeting_link(p_id uuid,p_expected integer,p_entry jsonb,p_color text,p_meeting_url text,p_guests jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare link text:=nullif(btrim(p_meeting_url),'');
begin
  if link is not null and (p_entry->>'kind' is distinct from 'meeting' or
    link !~ '^https://meet\.google\.com/[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3}$') then
    raise exception 'Paste a valid Google Meet link.';
  end if;
  perform public.save_colored_planner_entry(p_id,p_expected,p_entry,p_color);
  update public.planner_entries set meeting_url=link where id=p_id and meeting_url is distinct from link;
  if p_guests is not null then perform public.set_work_guests('planner',p_id,p_guests); end if;
  return p_id;
end;
$$;

create or replace function public.work_guest_contact_name(p_client uuid,p_email text)
returns text language sql stable security definer set search_path=pg_catalog,public as $$
  select case when lower(btrim(c.email))=lower(p_email) then
    coalesce(nullif(btrim(c.contact),''),c.name||' team')
  when lower(p_email)=any(regexp_split_to_array(lower(c.email),'[,;[:space:]]+')) then c.name||' team'
  end from public.clients c where c.id=p_client;
$$;

create or replace function public.cancel_planner_meeting_guests()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz:=statement_timestamp();
begin
  if pg_trigger_depth()>1 then return old; end if;
  if old.starts_at is null or (old.scheduled_on+old.starts_at) at time zone 'Asia/Kolkata'<=stamp then return old; end if;
  -- Cancellation jobs have no parent setting, so deleting the meeting drops
  -- reminders and invites but leaves the cancellation deliverable.
  insert into public.work_guest_deliveries
    (email,stage,title,kind,starts_at,due_at,expires_at,lead_hours,reply_to,meeting_revision,cancelled_meeting_id,recipient_name)
  select distinct on (d.email) d.email,'cancel',d.title,'meeting',d.starts_at,stamp,stamp+interval '23 hours',0,
    d.reply_to,old.meeting_revision+1,old.id,public.work_guest_contact_name(old.client_id,d.email)
  from public.work_guest_deliveries d join public.work_guest_settings g on g.id=d.settings_id
  where g.planner_id=old.id and d.kind='meeting'
    and (d.sent_at is not null or (d.attempts>0 and d.lease_until>stamp and d.last_error is null))
  order by d.email,d.meeting_revision desc,d.due_at desc
  on conflict do nothing;
  return old;
end;
$$;
drop trigger if exists planner_cancel_meeting_guests on public.planner_entries;
create trigger planner_cancel_meeting_guests before delete on public.planner_entries for each row
  when (old.kind='meeting') execute function public.cancel_planner_meeting_guests();

-- Keep the old claim RPC available while the worker and frontend roll out.
create or replace function public.claim_work_guest_deliveries_v2()
returns table(id uuid,email text,stage text,title text,kind text,starts_at timestamptz,reply_to text,attempt integer,
  meeting_id uuid,meeting_revision integer,meeting_url text,recipient_name text,meeting_updated boolean)
language sql security definer set search_path=pg_catalog,public as $$
  with picked as (
    select d.id from public.work_guest_deliveries d
    left join public.work_guest_settings g on g.id=d.settings_id
    left join public.profiles p on p.id=g.organizer
    where d.sent_at is null and d.attempts<5 and d.due_at<=now() and d.expires_at>now()
      and coalesce(d.lease_until,'-infinity')<now()
      and (d.stage='cancel' or (p.approved and p.role in ('admin','manager','team')))
    order by d.due_at,d.id for update of d skip locked limit 10
  ), claimed as (
    update public.work_guest_deliveries d set attempts=d.attempts+1,lease_until=now()+interval '5 minutes'
    from picked where d.id=picked.id returning d.*
  ) select c.id,c.email,c.stage,c.title,c.kind,c.starts_at,c.reply_to,c.attempts,
    case when c.kind='meeting' then coalesce(c.cancelled_meeting_id,e.id) end,
    c.meeting_revision,
    case when c.kind='meeting' and c.stage<>'cancel' then e.meeting_url end,
    case when c.kind='meeting' then coalesce(c.recipient_name,public.work_guest_contact_name(e.client_id,c.email)) end,
    c.kind='meeting' and exists(select 1 from public.work_guest_deliveries prior where prior.settings_id=c.settings_id
      and prior.email=c.email and prior.stage='invite' and prior.sent_at is not null and prior.meeting_revision<c.meeting_revision)
  from claimed c left join public.work_guest_settings g on g.id=c.settings_id
  left join public.planner_entries e on e.id=g.planner_id;
$$;

revoke all on function public.track_planner_meeting_revision(),public.stamp_guest_meeting_revision(),
  public.work_guest_contact_name(uuid,text),public.cancel_planner_meeting_guests(),
  public.save_planner_meeting_link(uuid,integer,jsonb,text,text,jsonb),public.claim_work_guest_deliveries_v2()
  from public,anon,authenticated;
grant execute on function public.save_planner_meeting_link(uuid,integer,jsonb,text,text,jsonb) to authenticated;
grant execute on function public.claim_work_guest_deliveries_v2() to service_role;
commit;
notify pgrst,'reload schema';
