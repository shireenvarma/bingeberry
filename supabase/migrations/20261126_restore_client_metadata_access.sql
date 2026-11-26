begin;

-- Run after 20261126_admin_finances.sql. Its table-level REVOKE removed column grants too.
-- Restore only workspace metadata; existing row policies still gate access.
grant select(id,name,type,billing_model,industry,category,color,brief,guidelines,strat_day,
  drive,contact,email,project_start_date,project_end_date,timeline,sort_order,created_at,updated_at)
on public.clients to authenticated;

commit;
notify pgrst,'reload schema';
