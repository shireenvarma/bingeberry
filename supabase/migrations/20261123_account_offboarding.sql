begin;

-- Apply after 20261123_client_portal.sql. Removing access is not Auth deletion.
alter table public.profiles add column if not exists removed_at timestamptz;
create index if not exists portal_publication_feed_idx on public.client_portal_publications(client_id,shared_at desc,id);

create or replace function public.guard_account_offboarding()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op='INSERT' then
    if new.removed_at is not null and auth.uid() is not null and not public.is_admin() then
      raise exception 'Only admins can remove workspace accounts.';
    end if;
  else
    if new.removed_at is distinct from old.removed_at and auth.uid() is not null and not public.is_admin() then
      raise exception 'Only admins can remove or restore workspace accounts.';
    end if;
    if old.removed_at is not null and new.approved then
      if auth.uid() is not null and not public.is_admin() then raise exception 'Only admins can restore access.'; end if;
      new.removed_at:=null;
    end if;
    if old.removed_at is null and new.removed_at is not null then
      if new.id=auth.uid() then raise exception 'You cannot remove your own account.'; end if;
      if exists(select 1 from client_onboardings where owner_id=new.id) then
        raise exception 'Reassign this person as brand brief owner before removing access.';
      end if;
    end if;
  end if;
  if new.removed_at is not null then new.approved:=false;new.email_reminders:=false; end if;
  return new;
end; $$;
drop trigger if exists profiles_guard_offboarding on public.profiles;
create trigger profiles_guard_offboarding before insert or update on public.profiles
for each row execute function public.guard_account_offboarding();

create or replace function public.remove_workspace_account(p_user uuid,p_expected timestamptz)
returns jsonb language plpgsql security definer set search_path=public as $$
declare person profiles;
begin
  if not public.is_admin() then raise exception 'Only admins can remove account access.'; end if;
  if p_user=auth.uid() then raise exception 'You cannot remove your own account.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('team_roles',0));
  select * into person from profiles where id=p_user for update;
  if not found then raise exception 'Account no longer exists.'; end if;
  if person.updated_at is distinct from p_expected then raise exception 'Account changed. Refresh People & access before removing it.'; end if;
  if person.removed_at is not null then raise exception 'Account access has already been removed.'; end if;
  -- Preserve task ownership and shared content history. Reassignment is explicit.
  update profiles set removed_at=clock_timestamp(),approved=false,email_reminders=false where id=p_user returning * into person;
  delete from client_assignments where user_id=p_user;
  delete from client_portal_access where user_id=p_user;
  return jsonb_build_object('id',person.id,'removed_at',person.removed_at,'updated_at',person.updated_at);
end; $$;

-- Validate array-based client references as well as the legacy primary FK.
-- Key-share locks serialize task edits against deletion of a referenced client.
create or replace function public.guard_task_client_references()
returns trigger language plpgsql security definer set search_path=public as $$
declare client uuid;
begin
  if auth.uid() is not null and not public.is_member() then raise exception 'Not permitted'; end if;
  for client in select distinct id from unnest(new.client_ids) id order by id loop
    perform 1 from clients where id=client for key share;
    if not found then raise exception 'A linked client was removed. Refresh before saving this task.'; end if;
  end loop;
  return new;
end; $$;
drop trigger if exists tasks_guard_client_references on public.tasks;
create trigger tasks_guard_client_references before insert or update of client_ids on public.tasks
for each row execute function public.guard_task_client_references();

create or replace function public.delete_workspace_client(p_client uuid,p_expected timestamptz)
returns void language plpgsql security definer set search_path=public as $$
declare target clients; work tasks; remaining uuid[]; template jsonb; templates jsonb:='[]'; ids jsonb;
begin
  if not public.is_admin() then raise exception 'Only admins can delete client records.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('generate_recurring_tasks',0));
  perform pg_advisory_xact_lock(hashtextextended('recurring_templates',0));
  select * into target from clients where id=p_client for update;
  if not found then raise exception 'Client no longer exists.'; end if;
  if target.updated_at is distinct from p_expected then raise exception 'Client changed. Reopen it before deleting.'; end if;
  -- Delete this client's exclusive tasks, but preserve work shared with others.
  for work in select * from tasks where client_id=p_client or client_ids @> array[p_client] for update loop
    remaining:=array(select distinct id from unnest(work.client_ids||coalesce(array[work.client_id],'{}'::uuid[])) id
      where id is not null and id<>p_client order by id);
    if cardinality(remaining)=0 then
      delete from tasks where id=work.id;
    else
      update tasks set client_ids=remaining,client_id=case when client_id=p_client then remaining[1] else client_id end,
        source_client_timeline_id=case when client_id=p_client then null else source_client_timeline_id end where id=work.id;
    end if;
  end loop;
  perform 1 from workspace_documents where key='recurring_templates' for update;
  for template in select e.value from workspace_documents d,lateral jsonb_array_elements(d.value) e(value)
    where d.key='recurring_templates' loop
    ids:=coalesce(template->'clientIds',case when nullif(template->>'client','') is not null then jsonb_build_array(template->>'client') else '[]'::jsonb end);
    if ids ? p_client::text then
      ids:=(select coalesce(jsonb_agg(value),'[]') from jsonb_array_elements(ids) where value#>>'{}'<>p_client::text);
      if jsonb_array_length(ids)=0 then
        -- Independently reassigned work remains, but its removed template cannot
        -- continue generating tasks for a deleted client.
        update tasks set recurring=false,repeat_type='none',recurring_template_id=null where recurring_template_id=template->>'id';
        continue;
      end if;
      template:=(template-'client')||jsonb_build_object('clientIds',ids);
    end if;
    templates:=templates||jsonb_build_array(template);
  end loop;
  update workspace_documents set value=templates where key='recurring_templates' and value is distinct from templates;
  delete from clients where id=p_client;
end; $$;

revoke all on function public.guard_account_offboarding(),public.remove_workspace_account(uuid,timestamptz) from public,anon;
grant execute on function public.remove_workspace_account(uuid,timestamptz) to authenticated;
revoke all on function public.guard_task_client_references(),public.delete_workspace_client(uuid,timestamptz) from public,anon;
grant execute on function public.delete_workspace_client(uuid,timestamptz) to authenticated;
commit;
notify pgrst,'reload schema';
