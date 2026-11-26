begin;

-- Preserve existing stories without offering them for new content.
alter table public.studio_posts drop constraint if exists studio_posts_kind_check;
alter table public.studio_posts add constraint studio_posts_kind_check check(kind in ('post','story','reel','carousel'));
drop index if exists public.studio_posts_active_feed_idx;
create index studio_posts_active_feed_idx on public.studio_posts(client_id,planned_on desc,feed_order,id desc)
  where kind in ('post','reel','carousel') and archived_at is null;

create or replace function public.swap_studio_feed_posts(
  p_client uuid,p_id uuid,p_version integer,p_target uuid,p_target_version integer
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts; target public.studio_posts; agency uuid; changes_day boolean;
begin
  if p_id is null or p_target is null or p_id=p_target then
    raise exception 'Choose two different Instagram posts to swap.';
  end if;
  select workspace_id into agency from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(agency,p_client,false) then raise exception 'You do not have access to this brand.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-feed:'||p_client::text,0));
  select * into item from public.studio_posts where id=p_id and client_id=p_client and workspace_id=agency
    and kind in ('post','reel','carousel') and archived_at is null for update;
  if not found then raise exception 'Instagram post not found.'; end if;
  select * into target from public.studio_posts where id=p_target and client_id=p_client and workspace_id=agency
    and kind in ('post','reel','carousel') and archived_at is null for update;
  if not found then raise exception 'The destination post is no longer available.'; end if;
  if (item.created_by is distinct from auth.uid() or target.created_by is distinct from auth.uid())
     and not public.can_access_content_client(agency,p_client,true) then
    raise exception 'You need permission to edit both posts to swap them.';
  end if;
  if item.status='posted' or target.status='posted' then raise exception 'Posted content is locked.'; end if;
  if item.version is distinct from p_version or target.version is distinct from p_target_version then
    raise exception 'A post changed. Refresh the grid before swapping.';
  end if;

  changes_day:=item.planned_on<>target.planned_on;
  -- Rank both days before exchanging slots so tied feed orders do not shift neighboring posts.
  with slots as (
    select p.id,p.planned_on,
      case p.id when p_id then p_target when p_target then p_id else p.id end as holder,
      row_number() over(partition by p.planned_on order by p.feed_order,p.id desc) as position
    from public.studio_posts p
    where p.workspace_id=agency and p.client_id=p_client and p.kind in ('post','reel','carousel') and p.archived_at is null
      and p.planned_on in (item.planned_on,target.planned_on)
  )
  update public.studio_posts p set
    planned_on=slot.planned_on,feed_order=slot.position,
    version=p.version+case when p.id<>slot.id then 1 else 0 end,
    status=case when p.id<>slot.id and changes_day then 'draft' else p.status end,
    creative_revision=p.creative_revision+case when p.id<>slot.id and changes_day then 1 else 0 end
  from slots slot
  where p.id=slot.holder and p.kind in ('post','reel','carousel') and p.archived_at is null
    and (p.id<>slot.id or (p.planned_on=slot.planned_on and p.feed_order is distinct from slot.position));

  if changes_day then
    insert into public.studio_feedback(post_id,creative_revision,created_by,from_client,action,body)
      values
        (p_id,item.creative_revision+1,auth.uid(),false,'rescheduled',
          to_char(item.planned_on,'YYYY-MM-DD')||' to '||to_char(target.planned_on,'YYYY-MM-DD')),
        (p_target,target.creative_revision+1,auth.uid(),false,'rescheduled',
          to_char(target.planned_on,'YYYY-MM-DD')||' to '||to_char(item.planned_on,'YYYY-MM-DD'));
  end if;
end;
$$;

revoke execute on function public.swap_studio_feed_posts(uuid,uuid,integer,uuid,integer) from public,anon,authenticated;
grant execute on function public.swap_studio_feed_posts(uuid,uuid,integer,uuid,integer) to authenticated;

commit;
notify pgrst,'reload schema';
