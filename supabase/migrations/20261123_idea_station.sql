begin;

-- Content is independent of tasks. Future scheduling will use these same IDs.
create table if not exists public.content_items (
  id uuid primary key,
  workspace_id uuid not null,
  client_id uuid not null,
  title text not null check (char_length(title)<=180 and title ~ '[^[:space:]]'),
  note text not null default '' check (char_length(note)<=4000),
  reference_url text not null default '' check (char_length(reference_url)<=2048),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  revision integer not null default 1 check (revision>0),
  foreign key(workspace_id,client_id) references public.agency_clients(workspace_id,client_id) on delete cascade
);
create index if not exists content_items_client_feed_idx on public.content_items(client_id,updated_at desc,id desc);

create or replace function public.can_access_content_client(p_workspace uuid,p_client uuid,p_manage boolean default false)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.is_member() and exists(
    select 1 from public.agency_clients c
    join public.agency_memberships m on m.workspace_id=c.workspace_id and m.user_id=auth.uid()
    where c.workspace_id=p_workspace and c.client_id=p_client
    and (m.role='admin' or ((not p_manage or m.role='manager') and exists(
      select 1 from public.client_assignments a where a.client_id=c.client_id and a.user_id=m.user_id
    )))
  );
$$;

alter table public.content_items enable row level security;
drop policy if exists internal_content_read on public.content_items;
create policy internal_content_read on public.content_items for select to authenticated
  using(public.can_access_content_client(workspace_id,client_id,false));

create or replace function public.save_content_idea(p_client uuid,p_id uuid,p_revision integer,p_title text,p_note text,p_reference_url text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare workspace uuid; item public.content_items; title_text text:=btrim(p_title); link_text text:=btrim(coalesce(p_reference_url,''));
begin
  select workspace_id into workspace from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(workspace,p_client,false) then raise exception 'You do not have access to this client.'; end if;
  if title_text is null or title_text !~ '[^[:space:]]' or char_length(title_text)>180 then
    raise exception 'Enter a title or hook of up to 180 characters.';
  end if;
  if char_length(coalesce(p_note,''))>4000 then raise exception 'Keep notes within 4,000 characters.'; end if;
  if link_text<>'' and (char_length(link_text)>2048 or strpos(link_text,chr(92))>0
    or link_text !~* '^https?://[^/[:space:]@?#]+([/?#][^[:space:]]*)?$') then
    raise exception 'Enter a valid http or https link without credentials.';
  end if;
  if p_revision=0 then
    insert into public.content_items(id,workspace_id,client_id,title,note,reference_url,created_by)
      values(p_id,workspace,p_client,title_text,coalesce(p_note,''),link_text,auth.uid()) on conflict(id) do nothing;
    if not found then raise exception 'This idea already exists. Refresh before trying again.'; end if;
    return;
  end if;
  select * into item from public.content_items where id=p_id and workspace_id=workspace and client_id=p_client for update;
  if not found then raise exception 'Idea not found for this client.'; end if;
  if item.created_by is distinct from auth.uid() and not public.can_access_content_client(workspace,p_client,true) then
    raise exception 'Only the author or a client manager can edit this idea.';
  end if;
  if item.revision is distinct from p_revision then raise exception 'This idea changed. Refresh before editing it again.'; end if;
  update public.content_items set title=title_text,note=coalesce(p_note,''),reference_url=link_text,
    updated_at=clock_timestamp(),revision=revision+1 where id=item.id;
end; $$;

create or replace function public.delete_content_idea(p_client uuid,p_id uuid,p_revision integer)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare workspace uuid; item public.content_items;
begin
  select workspace_id into workspace from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(workspace,p_client,false) then raise exception 'You do not have access to this client.'; end if;
  select * into item from public.content_items where id=p_id and workspace_id=workspace and client_id=p_client for update;
  if not found then raise exception 'Idea not found for this client.'; end if;
  if item.created_by is distinct from auth.uid() and not public.can_access_content_client(workspace,p_client,true) then
    raise exception 'Only the author or a client manager can delete this idea.';
  end if;
  if item.revision is distinct from p_revision then raise exception 'This idea changed. Refresh before deleting it.'; end if;
  delete from public.content_items where id=item.id;
end; $$;

revoke all on public.content_items from public,anon,authenticated;
grant select on public.content_items to authenticated;
revoke all on function public.can_access_content_client(uuid,uuid,boolean),
  public.save_content_idea(uuid,uuid,integer,text,text,text),public.delete_content_idea(uuid,uuid,integer)
  from public,anon,authenticated;
grant execute on function public.can_access_content_client(uuid,uuid,boolean),
  public.save_content_idea(uuid,uuid,integer,text,text,text),public.delete_content_idea(uuid,uuid,integer) to authenticated;

commit;
notify pgrst,'reload schema';
