begin;

create table if not exists public.studio_artwork_cleanup (
  path text primary key,
  available_at timestamptz not null default (statement_timestamp()+interval '24 hours'),
  lease_id uuid,
  last_error text
);
alter table public.studio_artwork_cleanup enable row level security;
revoke all on public.studio_artwork_cleanup from public,anon,authenticated,service_role;
create index if not exists studio_artwork_cleanup_due_idx on public.studio_artwork_cleanup(available_at,path);
create index if not exists studio_artwork_cleanup_lease_idx on public.studio_artwork_cleanup(lease_id) where lease_id is not null;

create or replace function public.track_studio_artwork_changes()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op='UPDATE' and new.artwork is not distinct from old.artwork then return null; end if;
  if tg_op<>'INSERT' and old.artwork is not null then
    insert into public.studio_artwork_cleanup(path) values(old.artwork) on conflict do nothing;
  end if;
  -- Once queued, an old path cannot be reattached during a worker's Storage call.
  if tg_op<>'DELETE' and new.artwork is not null and not exists (
    select 1 from storage.objects o where o.bucket_id='studio-artwork' and o.name=new.artwork
      and not exists(select 1 from public.studio_artwork_cleanup q where q.path=o.name)
  ) then
    raise exception 'This artwork is no longer available. Upload it again.';
  end if;
  return null;
end;
$$;
drop trigger if exists studio_posts_track_artwork on public.studio_posts;
create trigger studio_posts_track_artwork after insert or update of artwork or delete on public.studio_posts
  for each row execute function public.track_studio_artwork_changes();

-- Include old orphan uploads, but do not queue a recent upload still being saved.
-- Archived posts still hold their references and are included in both checks.
insert into public.studio_artwork_cleanup(path)
select o.name from storage.objects o
where o.bucket_id='studio-artwork' and o.created_at<=statement_timestamp()-interval '24 hours'
  and o.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$'
  and not exists(select 1 from public.studio_posts p where p.artwork=o.name)
on conflict do nothing;

create or replace function public.claim_studio_artwork_cleanup()
returns table(path text,lease_id uuid)
language sql security definer set search_path=pg_catalog,public as $$
  with ready as (
    select q.path from public.studio_artwork_cleanup q
    where q.available_at<=statement_timestamp()
      and not exists(select 1 from public.studio_posts p where p.artwork=q.path)
    order by q.available_at,q.path limit 50 for update of q skip locked
  ), batch as (select gen_random_uuid() as id)
  update public.studio_artwork_cleanup q
  set available_at=statement_timestamp()+interval '5 minutes',lease_id=batch.id
  from ready,batch where q.path=ready.path
  returning q.path,q.lease_id;
$$;

create or replace function public.finish_studio_artwork_cleanup(p_lease uuid,p_error text)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare completed integer:=0;
begin
  if p_error is null then
    delete from public.studio_artwork_cleanup q where q.lease_id=p_lease
      and not exists(select 1 from storage.objects o where o.bucket_id='studio-artwork' and o.name=q.path);
    get diagnostics completed=row_count;
  end if;
  update public.studio_artwork_cleanup set lease_id=null,available_at=statement_timestamp()+interval '1 hour',
    last_error=left(coalesce(p_error,'Artwork still exists after Storage API removal.'),200) where lease_id=p_lease;
  return completed;
end;
$$;

revoke execute on function public.track_studio_artwork_changes(),public.claim_studio_artwork_cleanup(),
  public.finish_studio_artwork_cleanup(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_studio_artwork_cleanup(),public.finish_studio_artwork_cleanup(uuid,text) to service_role;

commit;
notify pgrst,'reload schema';
