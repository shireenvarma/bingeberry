begin;

alter table public.tasks add column if not exists social_format text
  check(social_format in ('post','reel','carousel'));
alter table public.studio_posts
  add column if not exists drive_url text,
  add column if not exists source_task_id uuid,
  add column if not exists production_assignees uuid[] not null default '{}';
-- This link is retained when the completed Work task expires.
create unique index if not exists studio_posts_source_task_idx
  on public.studio_posts(source_task_id) where source_task_id is not null;
create index if not exists studio_posts_deliverable_date_idx on public.studio_posts(planned_on,id)
  where drive_url is not null and archived_at is null;
create index if not exists studio_posts_production_assignees_idx on public.studio_posts using gin(production_assignees)
  where drive_url is not null and archived_at is null;

create or replace function public.guard_social_brief()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op='UPDATE' and old.social_format is not null then
    if new.social_format is distinct from old.social_format then
      raise exception 'The format of an existing social brief is locked. Choose the final format in Studio.';
    end if;
    if exists(select 1 from public.studio_posts where source_task_id=old.id) and
        (new.client_id is distinct from old.client_id or new.status<>'done') then
      raise exception 'This brief has already been delivered to Studio.';
    end if;
  end if;
  if new.social_format is null then return new; end if;
  if new.client_id is null or new.client_ids is distinct from array[new.client_id] or new.recurring or new.repeat_type<>'none' then
    raise exception 'A social brief needs exactly one brand and cannot repeat.';
  end if;
  if (tg_op='INSERT' or old.social_format is null or new.client_id is distinct from old.client_id
        or new.assigned_user_ids is distinct from old.assigned_user_ids) and (cardinality(new.assigned_user_ids)=0 or exists(
    select 1 from unnest(new.assigned_user_ids) assigned(id)
    where not exists(
      select 1 from public.profiles p where p.id=assigned.id and p.approved and
        (p.role='admin' or (p.role in ('manager','team') and exists(
          select 1 from public.client_assignments a where a.user_id=p.id and a.client_id=new.client_id
        )))
    )
  )) then raise exception 'Assign the brief to active staff with access to this brand.'; end if;
  if new.status='done' and not exists(
    select 1 from public.studio_posts p where p.source_task_id=new.id and p.client_id=new.client_id
  ) then raise exception 'Submit the cover and Google Drive link to complete this social brief.'; end if;
  return new;
end;
$$;
drop trigger if exists tasks_guard_social_brief on public.tasks;
create trigger tasks_guard_social_brief before insert or update on public.tasks
  for each row execute function public.guard_social_brief();

create or replace function public.create_social_brief(p_task jsonb,p_format text)
returns uuid language plpgsql security invoker set search_path=pg_catalog,public as $$
declare task_id uuid;
begin
  if not public.is_member() or p_format is null or p_format not in ('post','reel','carousel') then
    raise exception 'Choose a format for this social brief.';
  end if;
  -- Use the ordinary task RPC and its row policies; both statements commit together.
  task_id:=public.save_task(p_task,null,null);
  update public.tasks set social_format=p_format where id=task_id;
  if not found then raise exception 'Could not save the social brief.'; end if;
  return task_id;
end;
$$;

create or replace function public.valid_studio_drive_url(p_url text)
returns boolean language sql immutable set search_path=pg_catalog as $$
  select coalesce(length(p_url)<=2000 and strpos(p_url,chr(92))=0 and
    p_url ~* '^https://drive[.]google[.]com/[^[:space:]]+$',false);
$$;

-- Check at commit because the existing versioned Studio RPC writes the post
-- before the wrapper adds its Drive link. Legacy posts remain readable/editable.
create or replace function public.require_studio_deliverable_assets()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts;
begin
  select * into item from public.studio_posts where id=new.id;
  if found and (item.artwork is null or not public.valid_studio_drive_url(item.drive_url)) then
    raise exception 'A cover image and valid Google Drive link are required.';
  end if;
  return null;
end;
$$;
drop trigger if exists studio_require_new_assets on public.studio_posts;
create constraint trigger studio_require_new_assets after insert on public.studio_posts
  deferrable initially deferred for each row execute function public.require_studio_deliverable_assets();
drop trigger if exists studio_keep_deliverable_assets on public.studio_posts;
create constraint trigger studio_keep_deliverable_assets after update on public.studio_posts
  deferrable initially deferred for each row when (old.drive_url is not null or new.drive_url is not null)
  execute function public.require_studio_deliverable_assets();

create or replace function public.save_studio_deliverable(
  p_client uuid,p_id uuid,p_version integer,p_title text,p_kind text,p_date date,
  p_caption text,p_artwork text,p_drive text,p_stage text,
  p_task uuid default null,p_task_version timestamptz default null
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  agency uuid;
  brief public.tasks;
  stage text;
  reviewer boolean;
  actor uuid:=auth.uid();
begin
  if p_id is null or p_version is null or p_version<0 then raise exception 'Invalid content version.'; end if;
  if p_version=0 and (p_kind is null or p_kind not in ('post','reel','carousel')) then
    raise exception 'Choose Post, Reel, or Carousel.';
  end if;
  select workspace_id into agency from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(agency,p_client,false) then raise exception 'You do not have access to this brand.'; end if;
  reviewer:=public.can_access_content_client(agency,p_client,true);
  if nullif(p_artwork,'') is null or not public.valid_studio_drive_url(p_drive) then
    raise exception 'A cover image and valid Google Drive link are required.';
  end if;
  if p_stage is null or p_stage not in ('draft','approval','final') or (p_version<>0 and p_stage<>'draft') then
    raise exception 'Invalid content stage.';
  end if;
  if p_stage='final' and not reviewer then raise exception 'Only a brand manager or admin can mark content final.'; end if;
  if p_task is not null then
    select * into brief from public.tasks where id=p_task for update;
    if not found or brief.social_format is null or brief.client_id<>p_client or brief.status='done' or
        brief.updated_at is distinct from p_task_version or p_version<>0 or p_task<>p_id or p_stage<>'approval' then
      raise exception 'The social brief changed or has already been delivered. Refresh Work and try again.';
    end if;
    if not reviewer and not (actor=any(brief.assigned_user_ids)) then raise exception 'You cannot complete this brief.'; end if;
  end if;

  perform public.save_studio_post(p_client,p_id,p_version,p_title,p_kind,p_date,p_caption,p_artwork);
  stage:=case p_stage when 'approval' then 'in_review' when 'final' then 'ready_to_send' else 'draft' end;
  update public.studio_posts set drive_url=btrim(p_drive), status=stage,
    source_task_id=coalesce(p_task,source_task_id),
    production_assignees=case when p_task is not null then brief.assigned_user_ids
      when cardinality(production_assignees)=0 then array[created_by] else production_assignees end,
    feed_order=case when p_task is not null then 2147483647 else feed_order end
    where id=p_id;
  if stage<>'draft' then
    insert into public.studio_feedback(post_id,creative_revision,created_by,from_client,action,body)
      values(p_id,1,actor,false,case p_stage when 'approval' then 'submitted_internal' else 'approved_internal' end,'');
  end if;
  if p_task is not null then update public.tasks set status='done',updated_by=actor where id=p_task; end if;
end;
$$;

revoke all on function public.create_social_brief(jsonb,text),
  public.save_studio_deliverable(uuid,uuid,integer,text,text,date,text,text,text,text,uuid,timestamptz)
  from public,anon,authenticated;
grant execute on function public.create_social_brief(jsonb,text),
  public.save_studio_deliverable(uuid,uuid,integer,text,text,date,text,text,text,text,uuid,timestamptz)
  to authenticated;
commit;
notify pgrst,'reload schema';
