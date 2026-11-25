begin;

-- Apply after 20261123_account_offboarding.sql. Installing does not purge anything.
do $$ begin
  if not has_table_privilege(current_user,'auth.users','DELETE') or
    not has_column_privilege(current_user,'auth.users','id','SELECT') then
    raise exception 'Run this migration as the database administrator so the cron job can delete Auth logins.';
  end if;
end; $$;
alter table public.profiles add column if not exists login_purge_at timestamptz;
alter table public.profiles add column if not exists login_deleted_at timestamptz;
alter table public.profiles add column if not exists login_purge_retry_at timestamptz;
alter table public.profiles add column if not exists auth_user_id uuid
  generated always as (case when login_deleted_at is null then id end) stored;

-- Keep the profile ID (and all history FKs). Only the purge can detach a login;
-- direct Auth deletion must not cascade into workspace profiles.
alter table public.profiles drop constraint if exists profiles_id_fkey;
do $$ begin
  if exists(select 1 from pg_constraint where conrelid='public.profiles'::regclass
    and confrelid='auth.users'::regclass and confdeltype='c') then
    raise exception 'Unexpected cascading profile-to-Auth foreign key. No retention changes were applied.';
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.profiles'::regclass
    and conname='profiles_auth_user_id_fkey') then
    alter table public.profiles add constraint profiles_auth_user_id_fkey
      foreign key(auth_user_id) references auth.users(id) on delete restrict;
    alter table public.profiles add constraint profiles_deleted_login_remains_removed
      check(login_deleted_at is null or (removed_at is not null and login_purge_at is not null and not approved));
  end if;
end; $$;
create unique index if not exists profiles_auth_user_id_idx on public.profiles(auth_user_id);
create index if not exists profiles_login_purge_due_idx on public.profiles(login_purge_at,id)
  where login_deleted_at is null and removed_at is not null and not approved;

-- Start a full grace period at rollout, not at the old removal date. Reruns
-- leave existing deadlines intact and preserve the actual removal timestamp.
update public.profiles set login_purge_at=statement_timestamp()+interval '720 hours'
  where removed_at is not null and login_purge_at is null and login_deleted_at is null;

create or replace function public.manage_profile_login_retention()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if tg_op='INSERT' then
    if new.login_deleted_at is not null or new.login_purge_retry_at is not null or new.login_purge_at is not null then
      raise exception 'Login retention fields are managed by the database.';
    end if;
    if new.removed_at is not null then new.login_purge_at:=statement_timestamp()+interval '720 hours'; end if;
    return new;
  end if;

  if auth.uid() is not null then
    if (new.login_purge_at,new.login_deleted_at,new.login_purge_retry_at) is distinct from
        (old.login_purge_at,old.login_deleted_at,old.login_purge_retry_at) then
      raise exception 'Login retention fields are managed by the database.';
    end if;
    if old.login_deleted_at is not null then
      raise exception 'This login was deleted. The person must create a new account.';
    end if;
  end if;

  if new.removed_at is null and old.removed_at is not null then
    if old.login_deleted_at is not null or old.login_purge_at<=clock_timestamp() then
      raise exception 'The 30-day recovery window has ended. This login cannot be restored.';
    end if;
    new.login_purge_at:=null;
    new.login_purge_retry_at:=null;
  elsif new.removed_at is not null and old.removed_at is null then
    new.login_purge_at:=new.removed_at+interval '720 hours';
    new.login_purge_retry_at:=null;
  end if;
  return new;
end; $$;
-- Run after profiles_guard_offboarding, which clears removed_at on restoration.
drop trigger if exists profiles_manage_login_retention on public.profiles;
create trigger profiles_manage_login_retention before insert or update on public.profiles
for each row execute function public.manage_profile_login_retention();

create or replace function public.purge_removed_logins()
returns integer language plpgsql security invoker set search_path=pg_catalog,public set lock_timeout='2s' as $$
declare account_id uuid; purged integer:=0; cutoff timestamptz:=statement_timestamp();
begin
  -- Serialize with the account-management RPCs; row locks also protect against
  -- concurrent direct profile edits. A later run picks up skipped accounts.
  if not pg_try_advisory_xact_lock(hashtextextended('team_roles',0)) then return 0; end if;
  for account_id in
    select id from public.profiles
    where login_purge_at<=cutoff and removed_at is not null and not approved and login_deleted_at is null
      and (login_purge_retry_at is null or login_purge_retry_at<=cutoff)
    order by login_purge_at,id limit 50 for update skip locked
  loop
    begin
      -- Both changes succeed together. Clear the retained email to allow a new
      -- signup without reusing this profile or inheriting its old grants.
      update public.profiles set login_deleted_at=clock_timestamp(),email=null,login_purge_retry_at=null where id=account_id;
      delete from auth.users where id=account_id;
      if not found then raise exception 'Expected an Auth login for removed profile %.',account_id; end if;
      purged:=purged+1;
    exception when foreign_key_violation or lock_not_available then
      -- A blocked login must not starve the rest of the queue or be marked deleted.
      update public.profiles set login_purge_retry_at=cutoff+interval '24 hours' where id=account_id;
      raise warning 'Removed login % could not be deleted (SQLSTATE %); retry deferred for 24 hours.',account_id,sqlstate;
    end;
  end loop;
  return purged;
end; $$;

revoke all on function public.manage_profile_login_retention(),public.purge_removed_logins()
  from public,anon,authenticated,service_role;

select cron.schedule('bingeberry-purge-removed-logins','20 * * * *','select public.purge_removed_logins()')
where not exists(select 1 from cron.job where jobname='bingeberry-purge-removed-logins');

commit;
notify pgrst,'reload schema';
