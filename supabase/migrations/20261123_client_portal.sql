begin;

-- Requires 20261113_reliability.sql and 20261123_client_onboarding.sql first.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check(role in ('admin','manager','team','client'));

-- An external account is never a member of the internal work application.
create or replace function public.is_member()
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from profiles where id=auth.uid() and approved and role in ('admin','manager','team'));
$$;
create or replace function public.is_admin(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from profiles where id=uid and approved and role='admin');
$$;
create or replace function public.is_manager(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from profiles where id=uid and approved and role='manager');
$$;
create or replace function public.can_view_finance()
returns boolean language sql stable security definer set search_path=public as $$
  select public.is_member() and exists(select 1 from profiles where id=auth.uid()
    and (role='admin' or coalesce((permissions->>'viewGoals')::boolean,false)));
$$;
create or replace function public.onboarding_member(p_workspace uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select public.is_member() and exists(select 1 from agency_memberships m
    where m.workspace_id=p_workspace and m.user_id=auth.uid());
$$;

-- Separate from staff assignments: assigning a brand to a colleague must not
-- accidentally invite that person into the external portal, or vice versa.
create table if not exists public.client_portal_access (
  workspace_id uuid not null,
  client_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key(workspace_id,client_id,user_id),
  foreign key(workspace_id,client_id) references public.agency_clients(workspace_id,client_id) on delete cascade
);
create index if not exists portal_access_user_idx on public.client_portal_access(user_id,client_id);

-- Published snapshots only. Internal source documents, authors and drafts are
-- never granted to clients. A future calendar can publish through this boundary.
create table if not exists public.client_portal_publications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  kind text not null check(kind in ('onboarding','content')),
  title text not null check(length(btrim(title)) between 1 and 160),
  body text not null check(length(body)<=30000),
  links jsonb not null default '[]' check(jsonb_typeof(links)='array' and jsonb_array_length(links)<=30),
  revision integer not null default 1,
  shared_at timestamptz not null default clock_timestamp(),
  updated_by uuid references public.profiles(id) on delete set null,
  foreign key(workspace_id,client_id) references public.agency_clients(workspace_id,client_id) on delete cascade
);
create index if not exists portal_publication_page_idx on public.client_portal_publications(client_id,kind,shared_at desc,id);

create or replace function public.has_portal_access(p_workspace uuid,p_client uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from client_portal_access a join profiles p on p.id=a.user_id
    where a.workspace_id=p_workspace and a.client_id=p_client and p.id=auth.uid() and p.role='client' and p.approved);
$$;
alter table public.client_portal_access enable row level security;
alter table public.client_portal_publications enable row level security;
drop policy if exists portal_access_read on public.client_portal_access;
create policy portal_access_read on public.client_portal_access for select to authenticated
  using(public.is_admin() and public.can_access_onboarding(workspace_id,client_id,true));
drop policy if exists portal_publications_read on public.client_portal_publications;
create policy portal_publications_read on public.client_portal_publications for select to authenticated
  using(public.has_portal_access(workspace_id,client_id) or public.can_access_onboarding(workspace_id,client_id,true));

-- Profiles themselves remain private to external accounts except for self.
-- All legacy work tables keep their existing staff rules AND this restriction.
do $$ declare tab text; begin
  foreach tab in array array['clients','tasks','workspace_documents','client_assignments','task_occurrences','timeline_occurrences','reminder_deliveries'] loop
    if to_regclass('public.'||tab) is not null then
      execute format('drop policy if exists internal_accounts_only on public.%I',tab);
      execute format('create policy internal_accounts_only on public.%I as restrictive for all to authenticated using(public.is_member()) with check(public.is_member())',tab);
    end if;
  end loop;
end; $$;
drop policy if exists external_profiles_private on public.profiles;
create policy external_profiles_private on public.profiles as restrictive for select to authenticated
  using(id=auth.uid() or (public.is_member() and (role<>'client' or public.is_admin())));

create or replace function public.guard_external_account()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.role='client' then
    if exists(select 1 from client_onboardings where owner_id=new.id) then
      raise exception 'Reassign this person as onboarding owner before granting client-only access.';
    end if;
    new.permissions:='{"viewGoals":false}'::jsonb;
    new.email_reminders:=false;
  end if;
  return new;
end; $$;
drop trigger if exists profiles_guard_external on public.profiles;
create trigger profiles_guard_external before insert or update on public.profiles
for each row execute function public.guard_external_account();

create or replace function public.attach_legacy_agency()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_table_name='profiles' then
    if new.role='client' then
      delete from agency_memberships where user_id=new.id;
      delete from client_assignments where user_id=new.id;
    else
      delete from client_portal_access where user_id=new.id;
      if tg_op='INSERT' or (tg_op='UPDATE' and old.role='client') then
        insert into agency_memberships(workspace_id,user_id,role)
        values('b1000000-0000-4000-8000-000000000001',new.id,new.role) on conflict do nothing;
      else
        update agency_memberships set role=new.role where workspace_id='b1000000-0000-4000-8000-000000000001' and user_id=new.id;
      end if;
    end if;
  else
    insert into agency_clients values('b1000000-0000-4000-8000-000000000001',new.id) on conflict do nothing;
  end if;
  return new;
end; $$;

create or replace function public.save_team_member(p_id uuid,p_profile jsonb,p_clients uuid[])
returns void language plpgsql security invoker set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can manage account access'; end if;
  if p_profile->>'role'='client' then
    raise exception 'Use the client account access operation to grant portal access.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('team_roles',0));
  perform 1 from profiles where id=p_id for update;
  if not found then raise exception 'Account no longer exists'; end if;
  if (select updated_at from profiles where id=p_id) is distinct from (p_profile->>'expected_version')::timestamptz then
    raise exception 'Account changed. Refresh before saving.';
  end if;
  update profiles set full_name=p_profile->>'full_name',username=p_profile->>'username',role=p_profile->>'role',
    color=p_profile->>'color',email_reminders=(p_profile->>'email_reminders')::boolean,
    permissions=p_profile->'permissions',approved=(p_profile->>'approved')::boolean where id=p_id;
  delete from client_assignments where user_id=p_id;
  insert into client_assignments select p_id,unnest(p_clients);
end; $$;

create or replace function public.save_client_account(p_id uuid,p_profile jsonb,p_clients uuid[])
returns void language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can manage client access'; end if;
  if p_profile->>'role' is distinct from 'client' then raise exception 'Choose the Client role.'; end if;
  if p_clients is null or cardinality(p_clients)>100 or cardinality(p_clients)<>(select count(distinct id) from unnest(p_clients) id)
    or array_position(p_clients,null) is not null then raise exception 'Invalid client access list.'; end if;
  if coalesce((p_profile->>'approved')::boolean,false) and cardinality(p_clients)=0 then
    raise exception 'Choose at least one client before approving portal access.';
  end if;
  if exists(select 1 from unnest(p_clients) id where not exists(select 1 from agency_clients c
    join agency_memberships m on m.workspace_id=c.workspace_id and m.user_id=auth.uid() and m.role='admin'
    where c.client_id=id)) then raise exception 'You cannot grant access to that client.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('team_roles',0));
  perform 1 from profiles where id=p_id for update;
  if not found then raise exception 'Account no longer exists'; end if;
  if (select updated_at from profiles where id=p_id) is distinct from (p_profile->>'expected_version')::timestamptz then
    raise exception 'Account changed. Refresh before saving.';
  end if;
  update profiles set full_name=p_profile->>'full_name',username=p_profile->>'username',role='client',color=p_profile->>'color',
    approved=(p_profile->>'approved')::boolean,permissions='{"viewGoals":false}',email_reminders=false where id=p_id;
  delete from client_portal_access where user_id=p_id;
  insert into client_portal_access(workspace_id,client_id,user_id)
    select workspace_id,client_id,p_id from agency_clients where client_id=any(p_clients);
end; $$;

-- Deliberately not a view over clients: only the public-facing name and color
-- cross this boundary, never internal briefs, fees, contacts, or drive folders.
create or replace function public.client_portal_clients()
returns table(id uuid,name text,color text) language sql stable security definer set search_path=public as $$
  select c.id,c.name,c.color from clients c join agency_clients a on a.client_id=c.id
  where public.has_portal_access(a.workspace_id,c.id)
  order by c.name,c.id;
$$;

create or replace function public.publish_client_portal(p_client uuid,p_id uuid,p_expected integer,p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare agency uuid; current_revision integer; saved client_portal_publications; link jsonb;
begin
  select workspace_id into agency from agency_clients where client_id=p_client;
  if agency is null or not public.can_access_onboarding(agency,p_client,true) then raise exception 'Not permitted to publish for this client.'; end if;
  if p_id is null then raise exception 'A publication ID is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal:'||p_id::text,0));
  select revision into current_revision from client_portal_publications where id=p_id for update;
  if coalesce(current_revision,0) is distinct from p_expected then raise exception 'Shared content changed. Your draft is preserved; reload before publishing.'; end if;
  if exists(select 1 from client_portal_publications where id=p_id and (client_id<>p_client or workspace_id<>agency)) then
    raise exception 'Publication belongs to a different client.';
  end if;
  if jsonb_typeof(p_document) is distinct from 'object'
    or jsonb_typeof(p_document->'title') is distinct from 'string'
    or jsonb_typeof(p_document->'body') is distinct from 'string'
    or jsonb_typeof(p_document->'kind') is distinct from 'string'
    or jsonb_typeof(p_document->'links') is distinct from 'array' then raise exception 'Invalid shared content.'; end if;
  if jsonb_array_length(p_document->'links')>30 then raise exception 'Use at most 30 links.'; end if;
  for link in select value from jsonb_array_elements(p_document->'links') loop
    if jsonb_typeof(link) is distinct from 'string' or length(link#>>'{}')>2048
      or link#>>'{}' !~* '^https?://[^[:space:]/?#@]+[^[:space:]]*$'
      or link#>>'{}' ~* '^https?://[^/]*@' then raise exception 'Use valid http(s) links without credentials.'; end if;
  end loop;
  insert into client_portal_publications(id,workspace_id,client_id,kind,title,body,links,revision,updated_by)
    values(p_id,agency,p_client,p_document->>'kind',btrim(p_document->>'title'),p_document->>'body',p_document->'links',coalesce(current_revision,0)+1,auth.uid())
    on conflict(id) do update set kind=excluded.kind,title=excluded.title,body=excluded.body,links=excluded.links,
      revision=excluded.revision,shared_at=clock_timestamp(),updated_by=auth.uid() returning * into saved;
  return to_jsonb(saved)-'workspace_id'-'updated_by';
end; $$;
create or replace function public.unpublish_client_portal(p_id uuid,p_expected integer)
returns void language plpgsql security definer set search_path=public as $$
declare item client_portal_publications;
begin
  perform pg_advisory_xact_lock(hashtextextended('portal:'||p_id::text,0));
  select * into item from client_portal_publications where id=p_id for update;
  if not found or not public.can_access_onboarding(item.workspace_id,item.client_id,true) then raise exception 'Publication is no longer available.'; end if;
  if item.revision is distinct from p_expected then raise exception 'Shared content changed. Reload before unpublishing.'; end if;
  delete from client_portal_publications where id=p_id;
end; $$;

revoke all on public.client_portal_access,public.client_portal_publications from public,anon,authenticated;
grant select on public.client_portal_access to authenticated;
grant select(id,client_id,kind,title,body,links,revision,shared_at) on public.client_portal_publications to authenticated;
grant all on public.client_portal_access,public.client_portal_publications to service_role;
revoke all on function public.guard_external_account(),public.has_portal_access(uuid,uuid),public.save_client_account(uuid,jsonb,uuid[]),
  public.client_portal_clients(),public.publish_client_portal(uuid,uuid,integer,jsonb),public.unpublish_client_portal(uuid,integer) from public,anon;
grant execute on function public.has_portal_access(uuid,uuid),public.save_client_account(uuid,jsonb,uuid[]),
  public.client_portal_clients(),public.publish_client_portal(uuid,uuid,integer,jsonb),public.unpublish_client_portal(uuid,integer) to authenticated;

commit;
notify pgrst,'reload schema';
