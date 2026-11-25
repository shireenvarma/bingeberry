begin;

alter table public.content_items add column if not exists reference_urls text[] not null default '{}'
  constraint content_items_reference_count check(cardinality(reference_urls)<=10);

-- Keep the original link byte-for-byte, including any comma within the URL.
-- The old read field remains a projection for clients that haven't refreshed.
do $$ begin
  if exists(select 1 from information_schema.columns where table_schema='public'
    and table_name='content_items' and column_name='reference_url' and is_generated='NEVER') then
    update public.content_items set reference_urls=array[reference_url] where reference_url<>'';
    alter table public.content_items drop column reference_url;
    alter table public.content_items add column reference_url text
      generated always as (coalesce(reference_urls[1],'')) stored;
  end if;
end; $$;

create or replace function public.save_content_idea_with_references(p_client uuid,p_id uuid,p_revision integer,p_title text,p_note text,p_reference_urls text[])
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare workspace uuid; item public.content_items; title_text text:=btrim(p_title); link_text text; links text[]:='{}';
begin
  select workspace_id into workspace from public.agency_clients where client_id=p_client;
  if not public.can_access_content_client(workspace,p_client,false) then raise exception 'You do not have access to this client.'; end if;
  if title_text is null or title_text !~ '[^[:space:]]' or char_length(title_text)>180 then
    raise exception 'Enter a title or hook of up to 180 characters.';
  end if;
  if char_length(coalesce(p_note,''))>4000 then raise exception 'Keep notes within 4,000 characters.'; end if;
  if cardinality(p_reference_urls)>10 or array_ndims(p_reference_urls)>1 then raise exception 'Add up to 10 reference links.'; end if;
  foreach link_text in array coalesce(p_reference_urls,'{}') loop
    link_text:=btrim(link_text);
    if link_text is null or char_length(link_text)>2048 or strpos(link_text,chr(92))>0
      or link_text !~* '^https?://[^/[:space:]@?#]+([/?#][^[:space:]]*)?$' then
      raise exception 'Enter valid http or https reference links without credentials.';
    end if;
    links:=array_append(links,link_text);
  end loop;
  if p_revision=0 then
    insert into public.content_items(id,workspace_id,client_id,title,note,reference_urls,created_by)
      values(p_id,workspace,p_client,title_text,coalesce(p_note,''),links,auth.uid()) on conflict(id) do nothing;
    if not found then raise exception 'This idea already exists. Refresh before trying again.'; end if;
    return;
  end if;
  select * into item from public.content_items where id=p_id and workspace_id=workspace and client_id=p_client for update;
  if not found then raise exception 'Idea not found for this client.'; end if;
  if item.created_by is distinct from auth.uid() and not public.can_access_content_client(workspace,p_client,true) then
    raise exception 'Only the author or a client manager can edit this idea.';
  end if;
  if item.revision is distinct from p_revision then raise exception 'This idea changed. Refresh before editing it again.'; end if;
  update public.content_items set title=title_text,note=coalesce(p_note,''),reference_urls=links,
    updated_at=clock_timestamp(),revision=revision+1 where id=item.id;
end; $$;

create or replace function public.save_content_idea(p_client uuid,p_id uuid,p_revision integer,p_title text,p_note text,p_reference_url text)
returns void language plpgsql security invoker set search_path=pg_catalog,public as $$
declare original text[]; link text:=btrim(coalesce(p_reference_url,''));
begin
  -- An older editor saving a title change must not silently erase the other links.
  select reference_urls into original from public.content_items where id=p_id and client_id=p_client and revision=p_revision;
  perform public.save_content_idea_with_references(p_client,p_id,p_revision,p_title,p_note,
    case when original[1] is not distinct from nullif(link,'') then coalesce(original,'{}')
      when link='' then coalesce(original[2:],'{}') else array[link]||coalesce(original[2:],'{}') end);
end; $$;

revoke all on function public.save_content_idea_with_references(uuid,uuid,integer,text,text,text[]) from public,anon,authenticated;
grant execute on function public.save_content_idea_with_references(uuid,uuid,integer,text,text,text[]) to authenticated;

commit;
notify pgrst,'reload schema';
