begin;

-- Pause the client-facing product without removing accounts, grants, or content history.
create or replace function public.has_portal_access(p_workspace uuid,p_client uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select false;
$$;

revoke all on table public.client_portal_access,public.client_portal_publications,
  public.client_onboardings,public.client_onboarding_resources from public,anon,authenticated;
revoke select(id,client_id,kind,title,body,links,revision,shared_at)
  on public.client_portal_publications from public,anon,authenticated;
revoke execute on function public.save_client_account(uuid,jsonb,uuid[]),public.client_portal_clients(),
  public.publish_client_portal(uuid,uuid,integer,jsonb),public.unpublish_client_portal(uuid,integer),
  public.save_client_onboarding(uuid,integer,jsonb,jsonb),
  public.act_on_studio_post(uuid,integer,text,text) from public,anon,authenticated;

-- Retain the legacy role as a non-staff marker. No account changes role through the pause.
create or replace function public.guard_external_account()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op='INSERT' then
    if new.role='client' then raise exception 'Client accounts are paused.'; end if;
  elsif new.role is distinct from old.role and (old.role='client' or new.role='client') then
    raise exception 'Client accounts are paused and cannot be reassigned.';
  end if;
  if new.role='client' then
    new.permissions:='{"viewGoals":false}'::jsonb;
    new.email_reminders:=false;
  end if;
  return new;
end;
$$;

-- An archived onboarding owner should not prevent normal staff offboarding.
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
    if old.removed_at is null and new.removed_at is not null and new.id=auth.uid() then
      raise exception 'You cannot remove your own account.';
    end if;
  end if;
  if new.removed_at is not null then new.approved:=false;new.email_reminders:=false; end if;
  return new;
end;
$$;

drop policy if exists studio_posts_read on public.studio_posts;
create policy studio_posts_read on public.studio_posts for select to authenticated
  using(public.can_access_content_client(workspace_id,client_id,false));

alter table public.studio_posts drop constraint if exists studio_posts_status_check;
alter table public.studio_posts add constraint studio_posts_status_check
  check(status in ('draft','in_review','changes_requested','ready_to_send','awaiting_client','approved','posted'));
alter table public.studio_feedback drop constraint if exists studio_feedback_action_check;
alter table public.studio_feedback add constraint studio_feedback_action_check
  check(action in ('comment','changes_requested','approved','submitted_internal','approved_internal','sent_to_client',
    'client_changes_recorded','client_approval_recorded','marked_posted'));

create or replace function public.act_on_studio_post_internal(p_id uuid,p_version integer,p_action text,p_body text default '')
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item public.studio_posts; reviewer boolean; writer boolean; next_status text; activity text;
  body_text text:=btrim(coalesce(p_body,''));
begin
  select * into item from public.studio_posts p where p.id=p_id
    and public.can_access_content_client(p.workspace_id,p.client_id,false) for update;
  if not found then raise exception 'Content not found.'; end if;
  if item.version is distinct from p_version then raise exception 'This content changed. Refresh before reviewing it.'; end if;
  if length(body_text)>2000 then raise exception 'Keep the review note within 2,000 characters.'; end if;
  reviewer:=public.can_access_content_client(item.workspace_id,item.client_id,true);
  writer:=item.created_by is not distinct from auth.uid() or reviewer;

  if p_action='submit_review' and writer and item.status='draft' then
    if item.artwork is null and btrim(item.caption)='' then raise exception 'Add artwork or a caption before submitting for review.'; end if;
    next_status:='in_review';activity:='submitted_internal';
  elsif p_action='approve_internal' and reviewer and item.status='in_review' then
    next_status:='ready_to_send';activity:='approved_internal';
  elsif p_action='request_changes' and reviewer and item.status='in_review' then
    if body_text='' then raise exception 'Describe the changes needed.'; end if;
    next_status:='changes_requested';activity:='changes_requested';
  elsif p_action='record_sent' and writer and item.status='ready_to_send' then
    if body_text<>'' and (body_text !~* '^https?://[^[:space:]/?#@]+[^[:space:]]*$'
      or body_text ~* '^https?://[^/?#]*@' or strpos(body_text,chr(92))>0) then
      raise exception 'Use a valid http(s) link without credentials.';
    end if;
    next_status:='awaiting_client';activity:='sent_to_client';
  elsif p_action in ('record_approval','record_changes') and writer and item.status='awaiting_client' then
    if body_text='' then raise exception 'Record who replied and what they said.'; end if;
    if p_action='record_approval' then next_status:='approved';activity:='client_approval_recorded';
    else next_status:='changes_requested';activity:='client_changes_recorded'; end if;
  elsif p_action='mark_posted' and writer and item.status='approved' then
    next_status:='posted';activity:='marked_posted';
  elsif p_action='comment' and item.status<>'draft' then
    if body_text='' then raise exception 'Enter a comment first.'; end if;
    activity:='comment';
  else
    raise exception 'This action is not available for this content or your role.';
  end if;

  insert into public.studio_feedback(post_id,creative_revision,created_by,from_client,action,body)
    values(item.id,item.creative_revision,auth.uid(),false,activity,body_text);
  if next_status is not null then
    update public.studio_posts set status=next_status,version=version+1,
      posted_at=case when next_status='posted' then clock_timestamp() else null end where id=item.id;
  end if;
end;
$$;

revoke all on function public.act_on_studio_post_internal(uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.act_on_studio_post_internal(uuid,integer,text,text) to authenticated;

commit;
notify pgrst,'reload schema';
