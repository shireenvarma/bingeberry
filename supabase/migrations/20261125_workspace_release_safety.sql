begin;

-- Older dashboards deleted clients directly, bypassing shared-task preservation.
-- The existing admin-only delete_workspace_client RPC owns this operation.
drop policy if exists clients_delete_admin on public.clients;
revoke delete on table public.clients from public,anon,authenticated;

-- Retire the old reset RPC with the UI. The Work export is not a Studio backup.
drop function if exists public.reset_workspace();

commit;
notify pgrst,'reload schema';
