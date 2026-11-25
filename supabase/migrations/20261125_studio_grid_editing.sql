begin;

alter table public.studio_posts
  add column if not exists feed_order bigint not null default 0,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references public.profiles(id) on delete set null;

create index if not exists studio_posts_active_feed_idx
  on public.studio_posts(client_id,planned_on desc,feed_order,id desc)
  where kind='post' and archived_at is null;

drop policy if exists studio_posts_read on public.studio_posts;
create policy studio_posts_read on public.studio_posts for select to authenticated using (
  archived_at is null and public.can_access_content_client(workspace_id,client_id,false)
);

alter table public.studio_feedback drop constraint if exists studio_feedback_action_check;
alter table public.studio_feedback add constraint studio_feedback_action_check
  check(action in ('comment','changes_requested','approved','submitted_internal','approved_internal','sent_to_client',
    'client_changes_recorded','client_approval_recorded','marked_posted','rescheduled'));

-- The existing edit and approval RPCs must also reject stale drawers for removed posts.
create or replace function public.guard_archived_studio_post()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_table_name='studio_posts' then
    if old.archived_at is not null then raise exception 'This content has been removed from the plan.'; end if;
  elsif exists(select 1 from public.studio_posts where id=new.post_id and archived_at is not null) then
    raise exception 'This content has been removed from the plan.';
  end if;
  return new;
end;
$$;
drop trigger if exists studio_posts_guard_archive on public.studio_posts;
create trigger studio_posts_guard_archive
  before update of title,kind,planned_on,caption,artwork,status,version,feed_order on public.studio_posts
  for each row execute function public.guard_archived_studio_post();
drop trigger if exists studio_feedback_guard_archive on public.studio_feedback;
create trigger studio_feedback_guard_archive before insert on public.studio_feedback
  for each row execute function public.guard_archived_studio_post();
revoke execute on function public.guard_archived_studio_post() from public,anon,authenticated;

create or replace function public.move_studio_feed_post(
  p_client uuid,p_id uuid,p_version integer,p_target uuid,p_target_version integer,p_after boolean
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts; target public.studio_posts; agency uuid; peers uuid[]; slot bigint; new_day boolean;
begin
  if p_id=p_target or p_after is null then raise exception 'Choose a different Instagram post to move beside.'; end if;
  select workspace_id into agency from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(agency,p_client,false) then raise exception 'You do not have access to this brand.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-feed:'||p_client::text,0));
  select * into item from public.studio_posts where id=p_id and client_id=p_client and workspace_id=agency
    and kind='post' and archived_at is null for update;
  if not found then raise exception 'Instagram post not found.'; end if;
  if item.created_by is distinct from auth.uid() and not public.can_access_content_client(agency,p_client,true) then
    raise exception 'Only the creator or a brand manager can move this post.';
  end if;
  if item.status='posted' then raise exception 'Posted content is locked.'; end if;
  select * into target from public.studio_posts where id=p_target and client_id=p_client and workspace_id=agency
    and kind='post' and archived_at is null for update;
  if not found then raise exception 'The destination post is no longer available.'; end if;
  if item.version is distinct from p_version or target.version is distinct from p_target_version then
    raise exception 'A post changed. Refresh the grid before moving it.';
  end if;

  -- Only the dragged post changes date. The destination day's other posts retain their relative order.
  select array_agg(id order by feed_order,id desc) into peers from public.studio_posts
    where workspace_id=agency and client_id=p_client and planned_on=target.planned_on
      and kind='post' and archived_at is null and id<>p_id;
  slot:=array_position(peers,p_target)+case when p_after then 1 else 0 end;
  update public.studio_posts p set feed_order=peer.position+case when peer.position>=slot then 1 else 0 end
    from unnest(peers) with ordinality as peer(id,position)
    where p.id=peer.id and p.planned_on=target.planned_on and p.kind='post' and p.archived_at is null
      and p.feed_order is distinct from peer.position+case when peer.position>=slot then 1 else 0 end;
  new_day:=item.planned_on<>target.planned_on;
  update public.studio_posts set planned_on=target.planned_on,feed_order=slot,version=version+1,
    status=case when new_day then 'draft' else status end,
    creative_revision=creative_revision+case when new_day then 1 else 0 end where id=p_id;
  if new_day then
    insert into public.studio_feedback(post_id,creative_revision,created_by,from_client,action,body)
      values(p_id,item.creative_revision+1,auth.uid(),false,'rescheduled',
        to_char(item.planned_on,'YYYY-MM-DD')||' to '||to_char(target.planned_on,'YYYY-MM-DD'));
  end if;
end;
$$;

create or replace function public.archive_studio_post(p_client uuid,p_id uuid,p_version integer)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts;
begin
  select * into item from public.studio_posts p where p.id=p_id and p.client_id=p_client and p.archived_at is null
    and public.can_access_content_client(p.workspace_id,p.client_id,false) for update;
  if not found then raise exception 'Content not found.'; end if;
  if item.created_by is distinct from auth.uid() and not public.can_access_content_client(item.workspace_id,p_client,true) then
    raise exception 'Only the creator or a brand manager can delete this content.';
  end if;
  if item.version is distinct from p_version then raise exception 'This content changed. Refresh before deleting it.'; end if;
  if item.status='posted' then raise exception 'Posted content is locked.'; end if;
  update public.studio_posts set archived_at=clock_timestamp(),archived_by=auth.uid(),version=version+1 where id=p_id;
end;
$$;

revoke execute on function public.move_studio_feed_post(uuid,uuid,integer,uuid,integer,boolean),
  public.archive_studio_post(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.move_studio_feed_post(uuid,uuid,integer,uuid,integer,boolean),
  public.archive_studio_post(uuid,uuid,integer) to authenticated;

commit;
notify pgrst,'reload schema';
