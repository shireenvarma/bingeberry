begin;

-- Planning can start with no artwork. Review needs artwork; posting also needs
-- a valid handoff file. Existing posted content is not rewritten.
drop trigger if exists studio_require_new_assets on public.studio_posts;
drop trigger if exists studio_keep_deliverable_assets on public.studio_posts;
drop function if exists public.require_studio_deliverable_assets();

create or replace function public.guard_studio_review_assets()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if new.drive_url is not null and not public.valid_studio_drive_url(new.drive_url) then
    raise exception 'Enter a valid Google Drive link, or leave it blank until posting.';
  end if;
  if tg_op='UPDATE' and new.status=old.status and new.artwork is not distinct from old.artwork then
    return new;
  end if;
  if new.status in ('in_review','ready_to_send','awaiting_client','approved','posted') and new.artwork is null then
    raise exception 'Add a cover image before review.';
  end if;
  if new.status='posted' and not public.valid_studio_drive_url(new.drive_url) then
    raise exception 'Add the final Google Drive link before marking this content posted.';
  end if;
  return new;
end;
$$;
drop trigger if exists studio_guard_review_assets on public.studio_posts;
create trigger studio_guard_review_assets before insert or update of status,artwork,drive_url on public.studio_posts
  for each row execute function public.guard_studio_review_assets();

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
  drive text:=nullif(btrim(p_drive),'');
  actor uuid:=auth.uid();
begin
  if p_id is null or p_version is null or p_version<0 then raise exception 'Invalid content version.'; end if;
  if p_version=0 and (p_kind is null or p_kind not in ('post','reel','carousel')) then
    raise exception 'Choose Post, Reel, or Carousel.';
  end if;
  select workspace_id into agency from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(agency,p_client,false) then raise exception 'You do not have access to this brand.'; end if;
  reviewer:=public.can_access_content_client(agency,p_client,true);
  if drive is not null and not public.valid_studio_drive_url(drive) then
    raise exception 'Enter a valid Google Drive link, or leave it blank until posting.';
  end if;
  if p_stage in ('approval','final') and nullif(p_artwork,'') is null then
    raise exception 'Add a cover image before review.';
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
  update public.studio_posts set drive_url=drive, status=stage,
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

-- The final delivery link is logistics, not a change to the approved creative.
create or replace function public.set_studio_final_drive_link(p_id uuid,p_version integer,p_drive text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts; drive text:=btrim(p_drive);
begin
  select * into item from public.studio_posts p where p.id=p_id and p.archived_at is null
    and public.can_access_content_client(p.workspace_id,p.client_id,false) for update;
  if not found then raise exception 'Content not found.'; end if;
  if item.version is distinct from p_version then raise exception 'This content changed. Refresh before editing it.'; end if;
  if item.status<>'approved' or (item.created_by is distinct from auth.uid()
    and not public.can_access_content_client(item.workspace_id,item.client_id,true)) then
    raise exception 'Only the creator or a brand manager can add the final link to approved content.';
  end if;
  if not public.valid_studio_drive_url(drive) then raise exception 'Enter a valid Google Drive link.'; end if;
  update public.studio_posts set drive_url=drive,version=version+1 where id=item.id;
end;
$$;

-- Reuse the normal per-post permission/state checks. Any stale or ineligible
-- selection rolls the whole batch back, including its review history.
create or replace function public.submit_studio_review_batch(p_client uuid,p_ids uuid[],p_versions integer[])
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare chosen record;
begin
  if coalesce(cardinality(p_ids),0) not between 1 and 50 or cardinality(p_ids) is distinct from cardinality(p_versions)
    or (select count(distinct id) from unnest(p_ids) ids(id))<>cardinality(p_ids) then
    raise exception 'Select 1 to 50 different drafts for review.';
  end if;
  for chosen in select id,version from unnest(p_ids,p_versions) as selected(id,version) order by id loop
    if not exists(select 1 from public.studio_posts p where p.id=chosen.id and p.client_id=p_client and p.archived_at is null
      and public.can_access_content_client(p.workspace_id,p.client_id,false)) then
      raise exception 'This selection changed. Refresh and try again.';
    end if;
    perform public.act_on_studio_post_internal(chosen.id,chosen.version,'submit_review','');
  end loop;
end;
$$;

create index if not exists studio_posts_work_schedule_date_idx on public.studio_posts(planned_on,id)
  where production_assignees<>'{}'::uuid[] and archived_at is null;

revoke all on function public.guard_studio_review_assets(),
  public.set_studio_final_drive_link(uuid,integer,text),public.submit_studio_review_batch(uuid,uuid[],integer[])
  from public,anon,authenticated;
grant execute on function public.set_studio_final_drive_link(uuid,integer,text),
  public.submit_studio_review_batch(uuid,uuid[],integer[]) to authenticated;

commit;
notify pgrst,'reload schema';
