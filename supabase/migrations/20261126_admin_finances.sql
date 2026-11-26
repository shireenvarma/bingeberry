begin;

-- The existing financial read RPC and Business Goals RLS both use this check.
create or replace function public.can_view_finance()
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.is_admin(auth.uid());
$$;

revoke select on table public.clients from public,anon,authenticated;
revoke select(fee,paper_fee,actual_fee) on public.clients from public,anon,authenticated;

create or replace function public.update_client_finances(p_client uuid,p_expected jsonb,p_amounts jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  new_fee numeric := (p_amounts->>'fee')::numeric;
  new_paper numeric := (p_amounts->>'paper_fee')::numeric;
  new_actual numeric := (p_amounts->>'actual_fee')::numeric;
begin
  if not public.can_view_finance() then
    raise exception 'Only admins can manage client finances' using errcode='42501';
  end if;
  if not coalesce(new_fee < 'Infinity'::numeric and new_fee > '-Infinity'::numeric
      and new_paper < 'Infinity'::numeric and new_paper > '-Infinity'::numeric
      and new_actual < 'Infinity'::numeric and new_actual > '-Infinity'::numeric,false) then
    raise exception 'Enter valid amounts for all three fields';
  end if;
  update public.clients set fee=new_fee,paper_fee=new_paper,actual_fee=new_actual
    where id=p_client and (fee,paper_fee,actual_fee) =
      ((p_expected->>'fee')::numeric,(p_expected->>'paper_fee')::numeric,(p_expected->>'actual_fee')::numeric);
  if not found then raise exception 'Client finances changed or the client was removed. Refresh before saving.'; end if;
end;
$$;
revoke all on function public.update_client_finances(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.update_client_finances(uuid,jsonb,jsonb) to authenticated;

commit;
notify pgrst,'reload schema';
