begin;

-- Additive ownership foundation. Legacy tasks remain single-agency; do not enable
-- external agency registration until their separate tenancy migration is complete.
create table if not exists public.agency_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  legacy_bootstrapped boolean not null default false,
  created_at timestamptz not null default now()
);
insert into public.agency_workspaces(id,name)
values ('b1000000-0000-4000-8000-000000000001','BingeBerry') on conflict do nothing;

create table if not exists public.agency_memberships (
  workspace_id uuid not null references public.agency_workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'team' check(role in ('admin','manager','team')),
  primary key(workspace_id,user_id)
);
create index if not exists agency_memberships_user_idx on public.agency_memberships(user_id,workspace_id);

create table if not exists public.agency_clients (
  workspace_id uuid not null references public.agency_workspaces(id) on delete cascade,
  client_id uuid not null unique references public.clients(id) on delete cascade,
  primary key(workspace_id,client_id)
);
do $$ begin
  if not (select legacy_bootstrapped from public.agency_workspaces where id='b1000000-0000-4000-8000-000000000001') then
    insert into public.agency_memberships(workspace_id,user_id,role)
    select 'b1000000-0000-4000-8000-000000000001',id,role from public.profiles on conflict do nothing;
    insert into public.agency_clients(workspace_id,client_id)
    select 'b1000000-0000-4000-8000-000000000001',id from public.clients on conflict do nothing;
    update public.agency_workspaces set legacy_bootstrapped=true where id='b1000000-0000-4000-8000-000000000001';
  end if;
end; $$;

-- Preserve today's signup/client creation workflow without changing existing RPCs.
create or replace function public.attach_legacy_agency()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_table_name='profiles' then
    if tg_op='INSERT' then
      insert into agency_memberships(workspace_id,user_id,role) values('b1000000-0000-4000-8000-000000000001',new.id,new.role) on conflict do nothing;
    else
      update agency_memberships set role=new.role where workspace_id='b1000000-0000-4000-8000-000000000001' and user_id=new.id;
    end if;
  else
    insert into agency_clients values('b1000000-0000-4000-8000-000000000001',new.id) on conflict do nothing;
  end if;
  return new;
end; $$;
drop trigger if exists profiles_attach_legacy_agency on public.profiles;
create trigger profiles_attach_legacy_agency after insert or update of role on public.profiles for each row execute function public.attach_legacy_agency();
drop trigger if exists clients_attach_legacy_agency on public.clients;
create trigger clients_attach_legacy_agency after insert on public.clients for each row execute function public.attach_legacy_agency();

create or replace function public.onboarding_member(p_workspace uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from agency_memberships m join profiles p on p.id=m.user_id
    where m.workspace_id=p_workspace and m.user_id=auth.uid() and p.approved);
$$;
create or replace function public.can_access_onboarding(p_workspace uuid,p_client uuid,p_write boolean default false)
returns boolean language sql stable security definer set search_path=public as $$
  select public.onboarding_member(p_workspace)
    and exists(select 1 from agency_clients where workspace_id=p_workspace and client_id=p_client)
    and exists(select 1 from agency_memberships m where m.workspace_id=p_workspace and m.user_id=auth.uid() and
      (m.role='admin' or (exists(select 1 from client_assignments a where a.client_id=p_client and a.user_id=m.user_id)
        and (not p_write or m.role='manager'))));
$$;

create table if not exists public.client_onboardings (
  workspace_id uuid not null,
  client_id uuid not null,
  welcome_message text not null default '' check(length(welcome_message)<=5000),
  objectives text not null default '' check(length(objectives)<=10000),
  audience text not null default '' check(length(audience)<=10000),
  tone text not null default '' check(length(tone)<=5000),
  channels text[] not null default '{}',
  owner_id uuid references public.profiles(id) on delete set null,
  kickoff_date date,
  checklist jsonb not null default '{}' check(jsonb_typeof(checklist)='object'),
  status text not null default 'not_started' check(status in ('not_started','in_progress','ready')),
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key(workspace_id,client_id),
  foreign key(workspace_id,client_id) references public.agency_clients(workspace_id,client_id) on delete cascade,
  foreign key(workspace_id,owner_id) references public.agency_memberships(workspace_id,user_id)
);
create table if not exists public.client_onboarding_resources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  label text not null check(length(btrim(label)) between 1 and 120),
  url text not null check(length(url)<=2048 and url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  kind text not null check(kind in ('folder','logo','guidelines','reference','other')),
  position integer not null,
  foreign key(workspace_id,client_id) references public.client_onboardings(workspace_id,client_id) on delete cascade
);
create index if not exists onboarding_client_lookup_idx on public.client_onboardings(client_id);
create index if not exists onboarding_resource_client_idx on public.client_onboarding_resources(workspace_id,client_id,position);

alter table public.agency_workspaces enable row level security;
alter table public.agency_memberships enable row level security;
alter table public.agency_clients enable row level security;
alter table public.client_onboardings enable row level security;
alter table public.client_onboarding_resources enable row level security;
drop policy if exists onboarding_workspace_read on public.agency_workspaces;
create policy onboarding_workspace_read on public.agency_workspaces for select to authenticated using(public.onboarding_member(id));
drop policy if exists onboarding_membership_read on public.agency_memberships;
create policy onboarding_membership_read on public.agency_memberships for select to authenticated using(user_id=auth.uid() and public.onboarding_member(workspace_id));
drop policy if exists onboarding_client_read on public.agency_clients;
create policy onboarding_client_read on public.agency_clients for select to authenticated using(public.can_access_onboarding(workspace_id,client_id));
drop policy if exists onboarding_read on public.client_onboardings;
create policy onboarding_read on public.client_onboardings for select to authenticated using(public.can_access_onboarding(workspace_id,client_id));
drop policy if exists onboarding_resource_read on public.client_onboarding_resources;
create policy onboarding_resource_read on public.client_onboarding_resources for select to authenticated using(public.can_access_onboarding(workspace_id,client_id));

-- All mutations go through one atomic, versioned operation; no browser-chosen tenant.
create or replace function public.save_client_onboarding(p_client uuid,p_expected integer,p_document jsonb,p_resources jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare agency uuid; current_revision integer; saved public.client_onboardings; resource jsonb; step text; owner uuid; field text;
begin
  select workspace_id into agency from agency_clients where client_id=p_client;
  if agency is null or not public.can_access_onboarding(agency,p_client,true) then raise exception 'You do not have permission to edit this onboarding.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('onboarding:'||p_client::text,0));
  select revision into current_revision from client_onboardings where client_id=p_client and workspace_id=agency for update;
  if coalesce(current_revision,0) is distinct from p_expected then raise exception 'Onboarding changed. Your draft is preserved; reload before saving again.'; end if;
  if jsonb_typeof(p_document) is distinct from 'object' or jsonb_typeof(p_resources) is distinct from 'array'
    or jsonb_array_length(p_resources)>50 then raise exception 'Invalid onboarding document or resource list.'; end if;
  foreach field in array array['welcome_message','objectives','audience','tone','owner_id','kickoff_date','status'] loop
    if jsonb_typeof(p_document->field) is distinct from 'string' then raise exception 'Invalid onboarding field: %',field; end if;
  end loop;
  if jsonb_typeof(p_document->'checklist') is distinct from 'object' or jsonb_typeof(p_document->'channels') is distinct from 'array'
    or jsonb_array_length(p_document->'channels')>10 then raise exception 'Invalid checklist or channels.'; end if;
  for step in select jsonb_object_keys(p_document->'checklist') loop
    if step not in ('brief_received','assets_received','access_confirmed','kickoff_done')
      or jsonb_typeof(p_document->'checklist'->step) is distinct from 'boolean' then raise exception 'Invalid checklist item.'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_document->'channels') c(value)
    where jsonb_typeof(value)<>'string' or value#>>'{}' not in ('Instagram','Facebook','LinkedIn','YouTube','TikTok','Other')) then raise exception 'Invalid channel.'; end if;
  owner:=nullif(p_document->>'owner_id','')::uuid;
  if owner is not null and not exists(select 1 from agency_memberships m join profiles p on p.id=m.user_id
    where m.workspace_id=agency and m.user_id=owner and p.approved and
    (m.role='admin' or exists(select 1 from client_assignments where client_id=p_client and user_id=owner)))
    then raise exception 'Choose an approved owner with client access.'; end if;
  if p_document->>'status'='ready' and (
    owner is null or btrim(coalesce(p_document->>'objectives',''))='' or btrim(coalesce(p_document->>'audience',''))=''
    or not coalesce((p_document->'checklist') @> '{"brief_received":true,"assets_received":true,"access_confirmed":true,"kickoff_done":true}',false)
    or not exists(select 1 from clients where id=p_client and btrim(contact)<>'' and btrim(email)<>'')
    or (jsonb_array_length(p_resources)=0 and not exists(select 1 from clients where id=p_client and drive ~* '^https?://'))
  ) then raise exception 'Finish the contact, objectives, audience, owner, asset links, and readiness checklist before marking ready.'; end if;

  insert into client_onboardings(workspace_id,client_id,welcome_message,objectives,audience,tone,channels,owner_id,kickoff_date,checklist,status,revision,updated_at,updated_by)
  values(agency,p_client,coalesce(p_document->>'welcome_message',''),coalesce(p_document->>'objectives',''),coalesce(p_document->>'audience',''),
    coalesce(p_document->>'tone',''),array(select distinct jsonb_array_elements_text(p_document->'channels')),owner,
    nullif(p_document->>'kickoff_date','')::date,p_document->'checklist',p_document->>'status',coalesce(current_revision,0)+1,clock_timestamp(),auth.uid())
  on conflict(workspace_id,client_id) do update set welcome_message=excluded.welcome_message,objectives=excluded.objectives,
    audience=excluded.audience,tone=excluded.tone,channels=excluded.channels,owner_id=excluded.owner_id,kickoff_date=excluded.kickoff_date,
    checklist=excluded.checklist,status=excluded.status,revision=excluded.revision,updated_at=excluded.updated_at,updated_by=excluded.updated_by
  returning * into saved;
  delete from client_onboarding_resources where workspace_id=agency and client_id=p_client;
  for resource in select value from jsonb_array_elements(p_resources) loop
    if jsonb_typeof(resource) is distinct from 'object' or jsonb_typeof(resource->'label') is distinct from 'string'
      or jsonb_typeof(resource->'url') is distinct from 'string' or jsonb_typeof(resource->'kind') is distinct from 'string'
      or btrim(resource->>'url') ~* '^https?://[^/]*@' then raise exception 'Invalid resource link. Do not include credentials.'; end if;
    insert into client_onboarding_resources(workspace_id,client_id,label,url,kind,position)
    values(agency,p_client,btrim(resource->>'label'),btrim(resource->>'url'),resource->>'kind',
      (select count(*) from client_onboarding_resources where workspace_id=agency and client_id=p_client));
  end loop;
  return to_jsonb(saved)||jsonb_build_object('resources',coalesce((select jsonb_agg(to_jsonb(r) order by position)
    from client_onboarding_resources r where r.workspace_id=agency and r.client_id=p_client),'[]'));
end; $$;

revoke all on public.agency_workspaces,public.agency_memberships,public.agency_clients,public.client_onboardings,public.client_onboarding_resources from public,anon,authenticated;
grant select on public.agency_workspaces,public.agency_memberships,public.agency_clients,public.client_onboardings,public.client_onboarding_resources to authenticated;
grant all on public.agency_workspaces,public.agency_memberships,public.agency_clients,public.client_onboardings,public.client_onboarding_resources to service_role;
revoke all on function public.onboarding_member(uuid),public.can_access_onboarding(uuid,uuid,boolean),public.save_client_onboarding(uuid,integer,jsonb,jsonb),public.attach_legacy_agency() from public;
grant execute on function public.onboarding_member(uuid),public.can_access_onboarding(uuid,uuid,boolean),public.save_client_onboarding(uuid,integer,jsonb,jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';
