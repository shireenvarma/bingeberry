import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';

const source=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
const schedulerSecret='fixture-only-artwork-scheduler-secret';
const id=n=>`20000000-0000-0000-0000-${String(n).padStart(12,'0')}`;

test('the release migration order preserves Studio artwork and queues only unused files for the worker',async()=>{
 const db=new PGlite();
 const [admin,brand,other,post,archived,otherPost]=[1,2,3,20,21,22].map(id);
 const path=(client,item,file)=>`${client}/${item}/${admin}/${id(file)}.png`;
 const original=path(brand,post,30), replacement=path(brand,post,31), held=path(brand,archived,32);
 const otherArt=path(other,otherPost,33), orphan=path(brand,post,34), recent=path(brand,post,35);
 const stripExtensions=sql=>sql.replace(/^create extension.*;$/gm,'');
 const migrate=async file=>db.exec(stripExtensions(await source('migrations/'+file+'.sql')));
 const as=async(role,sql,params=[],actor='')=>{
  await db.exec(`set role ${role};set request.jwt.claim.sub='${actor}';`);
  try{return (await db.query(sql,params)).rows;}finally{await db.exec('reset role;reset request.jwt.claim.sub;');}
 };
 const save=(client,item,version,art)=>as('authenticated','select save_studio_post($1,$2,$3,$4,$5,$6,$7,$8)',
  [client,item,version,'Artwork draft','post','2026-12-06','Copy',art],admin);
 const queue=async()=>(await db.query('select path,lease_id,last_error,available_at from studio_artwork_cleanup order by path')).rows;
 const paths=async()=>(await queue()).map(row=>row.path).sort();
 const claim=()=>as('service_role','select * from claim_studio_artwork_cleanup()');
 const finish=async(lease,error=null)=>(await as('service_role','select finish_studio_artwork_cleanup($1,$2) as completed',[lease,error]))[0].completed;
 const makeDue=()=>db.exec("update studio_artwork_cleanup set available_at=now()-interval '1 minute'");
 try {
  await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
    create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create schema cron;create table cron.job(jobname text primary key,schedule text,command text);
    create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1,$2,$3);return 1;end$$;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,created_at timestamptz default now(),primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    create schema vault;create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
    create schema net;create table net.calls(url text,headers jsonb);
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint
      language sql as $$with request as (insert into net.calls values($1,$2) returning 1) select count(*) from request$$;
    grant usage on schema public,auth,storage to authenticated,anon,service_role;
    alter default privileges in schema public grant all on tables to authenticated,anon,service_role;`);
  await db.exec(stripExtensions(await source('schema.sql')));
  for(const name of [
   '20260923_task_completion_cleanup','20261113_reliability','20261113_reminders','20261113_shared_task_visibility',
   '20261113_task_board_archive','20261113_task_retention','20261123_client_onboarding','20261123_client_portal',
   '20261123_account_offboarding','20261123_removed_login_retention','20261123_idea_station','20261123_idea_station_references',
   '20261123_studio','20261125_internal_studio','20261125_studio_grid_editing','20261125_studio_grid_swaps','20261125_workspace_release_safety',
  ]) await migrate(name);
  await db.query("insert into auth.users(id,email) values($1,'admin@example.test')",[admin]);
  await db.query("insert into clients(id,name) values($1,'One'),($2,'Two')",[brand,other]);
  await db.query(`insert into storage.objects(bucket_id,name,created_at)
    select 'studio-artwork',name,now()-interval '2 days' from unnest($1::text[]) name`,[[original,held,otherArt,orphan]]);
  await db.query(`insert into storage.objects(bucket_id,name) values('studio-artwork',$1),('studio-artwork',$2),
    ('some-other-bucket',$3),('studio-artwork','unrelated.png')`,[replacement,recent,original]);
  await save(brand,post,0,original);await save(brand,archived,0,held);await save(other,otherPost,0,otherArt);
  await as('authenticated','select archive_studio_post($1,$2,$3)',[brand,archived,1],admin);
  await migrate('20261125_workspace_storage_cleanup');await migrate('20261125_workspace_storage_cleanup');
  assert.deepEqual(await paths(),[orphan]);
  assert.deepEqual(await claim(),[]);
  await assert.rejects(as('authenticated','select * from claim_studio_artwork_cleanup()',[],admin),/permission denied/);
  await assert.rejects(as('authenticated','select finish_studio_artwork_cleanup($1,null)',[id(100)],admin),/permission denied/);
  await assert.rejects(as('service_role','select * from studio_artwork_cleanup'),/permission denied/);

  await save(brand,post,1,replacement);
  assert.deepEqual(await paths(),[original,orphan].sort());
  assert.equal((await db.query(`select count(*)::int as delayed from studio_artwork_cleanup
    where available_at>now()+interval '23 hours'`)).rows[0].delayed,2);
  await assert.rejects(save(brand,post,2,original),/Upload it again/);
  await as('authenticated','select archive_studio_post($1,$2,$3)',[brand,post,2],admin);
  assert.deepEqual(await paths(),[original,orphan].sort());

  const schedule=stripExtensions(await source('schedule-studio-artwork-cleanup.sql'));
  await assert.rejects(db.exec(schedule),/Configure both Studio cleanup secrets/);
  await db.exec('rollback');
  await db.query(`insert into vault.decrypted_secrets values
    ('bingeberry_studio_cleanup_url','https://example.test/functions/v1/studio-artwork-cleanup'),
    ('bingeberry_studio_cleanup_token',$1)`,[schedulerSecret]);
  await db.exec(schedule);await db.exec(schedule);
  const scheduled=(await db.query("select schedule,command from cron.job where jobname='bingeberry-studio-artwork-cleanup'")).rows;
  assert.equal(scheduled.length,1);assert.equal(scheduled[0].schedule,'*/15 * * * *');
  const runCron=()=>db.exec(scheduled[0].command);
  const called=async()=>(await db.query('select count(*)::int as n from net.calls')).rows[0].n;
  await runCron();assert.equal(await called(),0);
  // A reference committed during a historical inventory scan must never be sent to Storage.
  await db.query('insert into studio_artwork_cleanup(path) values($1)',[held]);
  await makeDue();await runCron();assert.equal(await called(),1);
  assert.equal((await db.query("select headers->>'Authorization' as auth from net.calls")).rows[0].auth,`Bearer ${schedulerSecret}`);
  const batch=await claim();
  assert.deepEqual(batch.map(job=>job.path).sort(),[original,orphan].sort());
  const lease=batch[0].lease_id;
  assert.ok(batch.every(job=>job.lease_id===lease));
  assert.deepEqual(await claim(),[]);
  assert.equal(await finish(lease),0);
  const retry=(await queue()).find(job=>job.path===original);
  assert.match(retry.last_error,/still exists/);
  assert.equal(retry.lease_id,null);
  assert.deepEqual(await claim(),[]);
  await makeDue();
  const next=(await claim())[0].lease_id;
  assert.notEqual(next,lease);
  assert.equal(await finish(lease),0);
  // This in-memory table is the fake Storage API's inventory, not a production SQL delete.
  await db.query("delete from storage.objects where bucket_id='studio-artwork' and name=any($1::text[])",[[original,orphan]]);
  assert.equal(await finish(next),2);
  await runCron();assert.equal(await called(),1);
  assert.deepEqual(await paths(),[held]);
  await db.query('delete from studio_artwork_cleanup where path=$1',[held]);

  const [{updated_at}]=await db.query('select updated_at::text from clients where id=$1',[brand]).then(result=>result.rows);
  await as('authenticated','select delete_workspace_client($1,$2)',[brand,updated_at],admin);
  assert.deepEqual(await paths(),[held,replacement].sort());
  assert.deepEqual((await db.query('select artwork from studio_posts')).rows,[{artwork:otherArt}]);
  assert.equal((await db.query("select count(*)::int as n from storage.objects where bucket_id='studio-artwork' and name=$1",[held])).rows[0].n,1);
 } finally {await db.close();}
});

const workerSource=await source('functions/studio-artwork-cleanup/index.ts');
function worker({overrides={},storageStatus=200,completed=2,empty=false}={}) {
 const env={STUDIO_CLEANUP_CRON_SECRET:schedulerSecret,SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'fixture-service-key',...overrides};
 const calls=[];
 let handle;
 vm.runInNewContext(workerSource,{Deno:{env:{get:key=>env[key]},serve:fn=>{handle=fn;}},Response,AbortSignal,fetch:async(url,options)=>{
  calls.push({url,...options});
  if(url.endsWith('claim_studio_artwork_cleanup'))return Response.json(empty?[]:[{path:'obsolete-1',lease_id:'batch'},{path:'obsolete-2',lease_id:'batch'}]);
  if(url.endsWith('/storage/v1/object/studio-artwork'))return new Response(null,{status:storageStatus});
  return Response.json(completed);
 }});
 return {handle,calls};
}
const request=(secret=schedulerSecret,method='POST')=>new Request('https://example.test/function',{method,headers:{authorization:`Bearer ${secret}`}});

test('the artwork worker requires its scheduler secret and skips Storage when the queue is empty',async()=>{
 const {handle,calls}=worker({empty:true});
 assert.equal((await handle(request('incorrect'))).status,401);
 assert.equal((await handle(request(schedulerSecret,'GET'))).status,405);
 assert.deepEqual(calls,[]);
 const missing=worker({overrides:{SUPABASE_SERVICE_ROLE_KEY:null}});
 assert.equal((await missing.handle(request())).status,503);assert.equal(missing.calls.length,0);
 assert.deepEqual(await (await handle(request())).json(),{claimed:0,deleted:0});
 assert.equal(calls.length,1);
});

test('the artwork worker removes only leased paths through Storage and reports recoverable failures',async()=>{
 const ok=worker();
 assert.equal((await ok.handle(request())).status,200);
 assert.equal(ok.calls[1].method,'DELETE');
 assert.deepEqual(JSON.parse(ok.calls[1].body),{prefixes:['obsolete-1','obsolete-2']});
 assert.deepEqual(JSON.parse(ok.calls[2].body),{p_lease:'batch',p_error:null});
 const declined=worker({storageStatus:503,completed:0});
 assert.equal((await declined.handle(request())).status,502);
 assert.deepEqual(JSON.parse(declined.calls[2].body),{p_lease:'batch',p_error:'Storage API returned HTTP 503.'});
 const partial=worker({completed:1});
 assert.equal((await partial.handle(request())).status,502);
});
