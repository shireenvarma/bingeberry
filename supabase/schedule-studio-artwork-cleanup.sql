-- Deploy studio-artwork-cleanup and set these secrets in Supabase Vault first:
-- bingeberry_studio_cleanup_url: https://PROJECT.supabase.co/functions/v1/studio-artwork-cleanup
-- bingeberry_studio_cleanup_token: the same value as STUDIO_CLEANUP_CRON_SECRET
begin;
create extension if not exists pg_net with schema extensions;
do $$ begin
  if not exists(select 1 from vault.decrypted_secrets where name='bingeberry_studio_cleanup_url' and decrypted_secret<>'')
    or not exists(select 1 from vault.decrypted_secrets where name='bingeberry_studio_cleanup_token' and length(decrypted_secret)>=32) then
    raise exception 'Configure both Studio cleanup secrets in Supabase Vault first.';
  end if;
end; $$;

select cron.schedule('bingeberry-studio-artwork-cleanup','*/15 * * * *',$job$
 select net.http_post(
   url := (select decrypted_secret from vault.decrypted_secrets where name='bingeberry_studio_cleanup_url'),
   headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' ||
     (select decrypted_secret from vault.decrypted_secrets where name='bingeberry_studio_cleanup_token')),
   body := '{}'::jsonb,
   timeout_milliseconds := 30000
 )
 where exists(
   select 1 from public.studio_artwork_cleanup q where q.available_at<=statement_timestamp()
     and not exists(select 1 from public.studio_posts p where p.artwork=q.path)
 );
$job$)
where not exists(select 1 from cron.job where jobname='bingeberry-studio-artwork-cleanup');
commit;
