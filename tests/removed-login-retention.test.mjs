import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {JSDOM} from 'jsdom';
import {canReviewLogin,createPeopleDirectory} from '../features/access/directory.js';
import {loadAccountProfiles} from '../features/access/repository.js';

const id=n=>`10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [admin,legacy,staff,contact,restored,blocked,newUser]=[1,2,3,4,5,6,7].map(id);
const brand='20000000-0000-0000-0000-000000000001';
const workspace='b1000000-0000-4000-8000-000000000001';
const read=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
const days30=30*24*60*60*1000;

test('the hourly purge only deletes due Auth logins and keeps profiles, task attribution and client history',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text unique,raw_user_meta_data jsonb default '{}');
   create table auth.sessions(user_id uuid references auth.users(id) on delete cascade);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema cron;create table cron.job(jobname text primary key,schedule text,command text);
   create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1,$2,$3);return 1;end$$;`);
  await db.exec((await read('schema.sql')).replace(/^create extension.*;$/gm,''));
  for(const [n,person] of [admin,legacy,staff,contact,restored,blocked].entries())await db.query('insert into auth.users(id,email) values($1,$2)',[person,`person${n}@test.example`]);
  await db.exec(`insert into auth.sessions select id from auth.users;
   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,anon,service_role;
   grant execute on all functions in schema public,auth to authenticated,anon,service_role;`);
  for(const name of ['reliability','client_onboarding','client_portal','account_offboarding']) {
   await db.exec(await read(`migrations/${name==='reliability'?'20261113':'20261123'}_${name}.sql`));
  }
  const asUser=async(person,sql,params=[])=>{
   await db.exec(`set role authenticated;set request.jwt.claim.sub='${person}';`);
   try{return await db.query(sql,params);}finally{await db.exec('reset role;reset request.jwt.claim.sub;');}
  };
  const row=async(person)=>(await db.query('select *,updated_at::text as version from profiles where id=$1',[person])).rows[0];
  const count=async(table,person)=>(await db.query(`select count(*)::int as n from ${table} where ${table==='auth.users'?'id':'user_id'}=$1`,[person])).rows[0].n;
  const runPurge=async()=>(await db.query('select public.purge_removed_logins() as n')).rows[0].n;
  const remove=async(person)=>asUser(admin,'select remove_workspace_account($1,$2)',[person,(await row(person)).version]);
  const restore=async(person)=>{
   const profile=await row(person);
   return asUser(admin,'select save_team_member($1,$2,$3)',[person,JSON.stringify({...profile,expected_version:profile.version,approved:true}),[]]);
  };
  await db.query("update profiles set approved=false,removed_at=now()-interval '90 days' where id=$1",[legacy]);
  const oldRemoved=(await row(legacy)).removed_at;
  const migration=await read('migrations/20261123_removed_login_retention.sql');
  await db.exec(migration);
  const deadline=(await row(legacy)).login_purge_at;
  assert.deepEqual((await row(legacy)).removed_at,oldRemoved);
  const now=(await db.query('select now() as time')).rows[0].time;
  assert.ok(deadline-now<=days30&&deadline-now>days30-60000,'legacy removals receive a full rollout grace period');
  await db.exec(migration);
  assert.deepEqual((await row(legacy)).login_purge_at,deadline);
  assert.deepEqual((await db.query("select schedule,command from cron.job where jobname='bingeberry-purge-removed-logins'")).rows,[{schedule:'20 * * * *',command:'select public.purge_removed_logins()'}]);
  assert.equal(await runPurge(),0);
  assert.equal(await count('auth.users',legacy),1);

  await db.query("update profiles set role='client' where id=$1",[contact]);
  await db.query("insert into clients(id,name) values($1,'Demo brand')",[brand]);
  await db.query('insert into client_portal_access values($1,$2,$3)',[workspace,brand,contact]);
  await db.query("insert into tasks(name,brief,due_date,client_id,client_ids,assigned_user_id,assigned_user_ids,updated_by) values('Historical task','Retain this brief',current_date,$1::uuid,array[$1::uuid],$2::uuid,array[$2::uuid],$2::uuid)",[brand,staff]);
  await db.query("insert into client_onboardings(workspace_id,client_id,welcome_message,updated_by) values($1,$2,'Client history',$3)",[workspace,brand,staff]);
  await db.query("insert into client_portal_publications(workspace_id,client_id,kind,title,body,updated_by) values($1,$2,'content','Published copy','Keep this',$3)",[workspace,brand,staff]);
  const history=async()=>Promise.all(['tasks','clients','client_onboardings','client_portal_publications'].map(async table=>(await db.query(`select * from ${table} order by 1`)).rows));
  const before=await history();
  const staffEmail=(await row(staff)).email;
  for(const person of [staff,contact,restored,blocked])await remove(person);
  const removed=await row(staff);
  assert.equal(removed.login_purge_at-removed.removed_at,days30);
  assert.equal(await runPurge(),0);
  assert.equal((await asUser(staff,'select id from tasks')).rows.length,0);
  assert.equal((await asUser(contact,'select id from client_portal_publications')).rows.length,0);
  await restore(restored);
  assert.equal((await row(restored)).login_purge_at,null);
  await assert.rejects(asUser(admin,"update profiles set login_purge_at=now() where id=$1",[staff]),/managed by the database/);
  await assert.rejects(asUser(admin,'select purge_removed_logins()'),/permission denied/);
  await assert.rejects(db.query('delete from auth.users where id=$1',[staff]),/foreign key/);

  // Time travel in the disposable database only. Simulate an Auth FK blocking one deletion.
  await db.query("update profiles set login_purge_at=now()-interval '1 minute' where id=any($1::uuid[])",[[staff,contact,blocked]]);
  await db.exec('create table auth.protected_logins(user_id uuid references auth.users(id) on delete restrict)');
  await db.query('insert into auth.protected_logins values($1)',[blocked]);
  await assert.rejects(restore(staff),/30-day recovery window has ended/);
  assert.equal(await runPurge(),2);
  for(const person of [staff,contact]) {
   assert.equal(await count('auth.users',person),0);
   assert.equal(await count('auth.sessions',person),0);
   const retained=await row(person);
   assert.equal(retained.id,person);assert.ok(retained.login_deleted_at);
   assert.equal(retained.auth_user_id,null);assert.equal(retained.approved,false);assert.equal(retained.email,null);
  }
  await assert.rejects(restore(staff),/cannot be restored|login was deleted/);
  assert.equal((await asUser(staff,'select id from tasks')).rows.length,0);
  assert.equal((await asUser(contact,'select id from client_portal_publications')).rows.length,0);
  assert.equal(await count('auth.users',legacy),1);
  assert.equal(await count('auth.users',admin),1);
  assert.equal(await count('auth.users',restored),1);
  const pending=await row(blocked);
  assert.equal(await count('auth.users',blocked),1);assert.equal(pending.login_deleted_at,null);
  assert.ok(pending.login_purge_retry_at);assert.equal(await runPurge(),0);
  await db.query('delete from auth.protected_logins where user_id=$1',[blocked]);
  await db.query("update profiles set login_purge_retry_at=now()-interval '1 minute' where id=$1",[blocked]);
  assert.equal(await runPurge(),1);
  assert.deepEqual(await history(),before);

  await db.query('insert into auth.users(id,email) values($1,$2)',[newUser,staffEmail]);
  assert.equal((await row(newUser)).approved,false);
  assert.equal((await row(newUser)).auth_user_id,newUser);
  assert.equal((await asUser(newUser,'select id from tasks')).rows.length,0);
  assert.equal(await runPurge(),0);
 } finally {await db.close();}
});

test('removed directory exposes the restore deadline and makes expired or purged profiles read-only',()=>{
 const dom=new JSDOM('<main></main>'),root=dom.window.document.querySelector('main');
 const users=[
  {id:'window',name:'Recoverable',role:'team',removedAt:'2000-01-01',loginPurgeAt:'2099-01-01T00:00:00Z'},
  {id:'due',name:'Overdue',role:'team',removedAt:'2000-01-01',loginPurgeAt:'2000-02-01T00:00:00Z'},
  {id:'deleted',name:'Historical',role:'team',removedAt:'2000-01-01',loginDeletedAt:'2000-02-01T00:00:00Z'},
 ];
 const directory=createPeopleDirectory({root,getContext:()=>({users,isAdmin:true,userId:'admin'})});directory.show();
 const filter=root.querySelector('[data-people-status]');filter.value='removed';filter.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.match(root.textContent,/Restore before/);assert.match(root.textContent,/Login deletion due/);assert.match(root.textContent,/Login deleted/);
 assert.deepEqual([...root.querySelectorAll('[data-person-edit]')].map(node=>node.dataset.personEdit),['window']);
 assert.equal(canReviewLogin(users[0],Date.parse(users[0].loginPurgeAt)),false);
 dom.window.close();
});

test('a pre-retention database loads offboarding data without promising a deletion deadline',async()=>{
 const profile={id:'person',removed_at:'2026-11-23'};
 const client={from:()=>({select:fields=>({order:()=>({range:async()=>fields.includes('login_purge_at')
   ?{error:{code:'42703',message:'column profiles.login_purge_at does not exist'}}:{data:[profile]}})})})};
 assert.deepEqual((await loadAccountProfiles(client)).data,[profile]);
});
