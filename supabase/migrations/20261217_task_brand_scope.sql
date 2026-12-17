begin;

-- Keep existing admin/manager permissions. Team members may create personal
-- tasks or use only brands explicitly assigned to them.
drop policy if exists team_task_brand_scope on public.tasks;
create policy team_task_brand_scope on public.tasks as restrictive
for insert to authenticated
with check (
  public.is_admin() or public.is_manager() or (
    public.is_member()
    and (assigned_user_id is null or assigned_user_id = auth.uid())
    and not exists (
      select 1
      from unnest(coalesce(client_ids, '{}'::uuid[]) || array[client_id]) as brand(id)
      where brand.id is not null
        and not public.has_client_assignment(brand.id)
    )
  )
);

commit;
