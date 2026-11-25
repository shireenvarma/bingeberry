begin;

-- Remove the superseded draft scheduling API without discarding any saved data.
drop function if exists public.schedule_content_idea(uuid,uuid,integer,date);

-- Editorial content is separate from tasks and Idea Station. Never auto-publish.
create table if not exists public.studio_posts (
  id uuid primary key,
  workspace_id uuid not null,
  client_id uuid not null,
  created_by uuid references public.profiles(id) on delete set null,
  title text not null check(length(btrim(title)) between 1 and 140),
  kind text not null check(kind in ('post','story')),
  planned_on date not null check(planned_on between date '0001-01-01' and date '9999-12-31'),
  caption text not null default '' check(length(caption)<=5000),
  artwork text unique,
  status text not null default 'draft' check(status in ('draft','in_review','changes_requested','approved','posted')),
  version integer not null default 1,
  creative_revision integer not null default 1,
  posted_at timestamptz,
  foreign key(workspace_id,client_id) references public.agency_clients(workspace_id,client_id) on delete cascade
);
create index if not exists studio_posts_date_idx on public.studio_posts(client_id,planned_on,id);
create index if not exists studio_posts_feed_idx on public.studio_posts(client_id,planned_on desc,id desc) where kind='post';
create index if not exists studio_posts_review_idx on public.studio_posts(client_id,planned_on,id) where status='in_review';

create table if not exists public.studio_feedback (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.studio_posts(id) on delete cascade,
  creative_revision integer not null,
  created_by uuid references public.profiles(id) on delete set null,
  from_client boolean not null,
  action text not null check(action in ('comment','changes_requested','approved')),
  body text not null check(length(body)<=2000),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists studio_feedback_thread_idx on public.studio_feedback(post_id,created_at,id);

alter table public.studio_posts enable row level security;
alter table public.studio_feedback enable row level security;
drop policy if exists studio_posts_read on public.studio_posts;
create policy studio_posts_read on public.studio_posts for select to authenticated using (
  public.can_access_content_client(workspace_id,client_id,false) or
  (status<>'draft' and public.has_portal_access(workspace_id,client_id))
);
drop policy if exists studio_feedback_read on public.studio_feedback;
create policy studio_feedback_read on public.studio_feedback for select to authenticated
  using(exists(select 1 from public.studio_posts p where p.id=post_id));
revoke all on public.studio_posts,public.studio_feedback from public,anon,authenticated;
grant select on public.studio_posts,public.studio_feedback to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('studio-artwork','studio-artwork',false,6291456,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.studio_upload_scope(p_name text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$'
    and split_part(p_name,'/',3)=auth.uid()::text
    and exists(select 1 from public.agency_clients c
      where c.client_id::text=split_part(p_name,'/',1) and public.can_access_content_client(c.workspace_id,c.client_id,false));
$$;
create or replace function public.studio_artwork_unused(p_name text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.studio_upload_scope(p_name) and not exists(select 1 from public.studio_posts p where p.artwork=p_name);
$$;
revoke all on function public.studio_upload_scope(text),public.studio_artwork_unused(text) from public,anon,authenticated;
grant execute on function public.studio_upload_scope(text),public.studio_artwork_unused(text) to authenticated;

drop policy if exists studio_artwork_read on storage.objects;
create policy studio_artwork_read on storage.objects for select to authenticated using (
  bucket_id='studio-artwork' and (public.studio_artwork_unused(name) or exists(select 1 from public.studio_posts p where p.artwork=name))
);
drop policy if exists studio_artwork_insert on storage.objects;
create policy studio_artwork_insert on storage.objects for insert to authenticated with check (
  bucket_id='studio-artwork' and public.studio_upload_scope(name)
);
drop policy if exists studio_artwork_discard on storage.objects;
create policy studio_artwork_discard on storage.objects for delete to authenticated using (
  bucket_id='studio-artwork' and public.studio_artwork_unused(name)
);

create or replace function public.save_studio_post(
  p_client uuid,p_id uuid,p_version integer,p_title text,p_kind text,p_date date,p_caption text,p_artwork text
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare agency uuid; item public.studio_posts; art text:=nullif(p_artwork,'');
begin
  select workspace_id into agency from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(agency,p_client,false) then raise exception 'You do not have access to this brand.'; end if;
  if p_version<>0 then
    select * into item from public.studio_posts where id=p_id and client_id=p_client and workspace_id=agency for update;
    if not found then raise exception 'Content not found.'; end if;
    if item.created_by is distinct from auth.uid() and not public.can_access_content_client(agency,p_client,true) then
      raise exception 'Only the creator or a brand manager can edit this content.';
    end if;
    if item.version is distinct from p_version then raise exception 'This content changed. Refresh before editing it.'; end if;
    if item.status='posted' then raise exception 'Posted content is locked.'; end if;
  end if;
  if art is not null and art is distinct from item.artwork then
    if not public.studio_upload_scope(art) or split_part(art,'/',1)<>p_client::text or split_part(art,'/',2)<>p_id::text
      or not exists(select 1 from storage.objects o where o.bucket_id='studio-artwork' and o.name=art) then
      raise exception 'Upload a valid image for this post.';
    end if;
  end if;
  if p_version=0 then
    insert into public.studio_posts(id,workspace_id,client_id,created_by,title,kind,planned_on,caption,artwork)
      values(p_id,agency,p_client,auth.uid(),btrim(p_title),p_kind,p_date,coalesce(p_caption,''),art);
  else
    update public.studio_posts set title=btrim(p_title),kind=p_kind,planned_on=p_date,caption=coalesce(p_caption,''),artwork=art,
      status='draft',version=version+1,creative_revision=creative_revision+1 where id=item.id;
  end if;
end;
$$;

create or replace function public.act_on_studio_post(p_id uuid,p_version integer,p_action text,p_body text default '')
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts; reviewer boolean; writer boolean; next_status text; body_text text:=btrim(coalesce(p_body,''));
begin
  select * into item from public.studio_posts where id=p_id for update;
  if not found then raise exception 'Content not found.'; end if;
  reviewer:=item.status<>'draft' and public.has_portal_access(item.workspace_id,item.client_id);
  writer:=public.can_access_content_client(item.workspace_id,item.client_id,false)
    and (item.created_by=auth.uid() or public.can_access_content_client(item.workspace_id,item.client_id,true));
  if not reviewer and not coalesce(writer,false) and not public.can_access_content_client(item.workspace_id,item.client_id,false) then
    raise exception 'Content not found.';
  end if;
  if item.version is distinct from p_version then raise exception 'This content changed. Refresh before reviewing it.'; end if;
  if p_action='send' and writer and item.status='draft' then
    if item.artwork is null then raise exception 'Add artwork before requesting approval.'; end if;
    next_status:='in_review';
  elsif p_action='approve' and reviewer and item.status='in_review' then
    next_status:='approved';
  elsif p_action='request_changes' and reviewer and item.status='in_review' then
    if body_text='' then raise exception 'Describe the changes you want made.'; end if;
    next_status:='changes_requested';
  elsif p_action='mark_posted' and writer and item.status='approved' then
    next_status:='posted';
  elsif p_action='comment' and item.status<>'draft' then
    if body_text='' then raise exception 'Enter a comment first.'; end if;
  else
    raise exception 'This action is not available for this content.';
  end if;
  if p_action in ('approve','request_changes','comment') then
    insert into public.studio_feedback(post_id,creative_revision,created_by,from_client,action,body)
      values(item.id,item.creative_revision,auth.uid(),reviewer,coalesce(next_status,'comment'),body_text);
  end if;
  if next_status is not null then
    update public.studio_posts set status=next_status,version=version+1,
      posted_at=case when next_status='posted' then clock_timestamp() else null end where id=item.id;
  end if;
end;
$$;

revoke all on function public.save_studio_post(uuid,uuid,integer,text,text,date,text,text),
  public.act_on_studio_post(uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.save_studio_post(uuid,uuid,integer,text,text,date,text,text),
  public.act_on_studio_post(uuid,integer,text,text) to authenticated;

commit;
notify pgrst,'reload schema';
