import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { emptyOnboarding } from '../features/clients/onboarding/model.js';

const admin='10000000-0000-0000-0000-000000000001';
const manager='10000000-0000-0000-0000-000000000002';
const team='10000000-0000-0000-0000-000000000003';
const outsider='10000000-0000-0000-0000-000000000004';
const brand='20000000-0000-0000-0000-000000000001';
const otherBrand='20000000-0000-0000-0000-000000000002';
const legacy='b1000000-0000-4000-8000-000000000001';
const otherWorkspace='b1000000-0000-4000-8000-000000000002';

test('onboarding migration preserves tasks, enforces ownership, validates atomically and rejects stale saves',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema cron;create table cron.job(jobname text);
   create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1);return 1;end$$;`);
  const schema=(await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8')).replace(/^create extension.*;$/gm,'');
  await db.exec(schema);
  await db.exec(`insert into auth.users(id,email) values('${admin}','admin@example.com'),('${manager}','manager@example.com'),('${team}','team@example.com'),('${outsider}','outside@example.com');
   update profiles set role='manager' where id='${manager}';
   insert into clients(id,name,contact,email) values('${brand}','Existing brand','Client','client@example.com');
   insert into client_assignments(user_id,client_id) values('${manager}','${brand}'),('${team}','${brand}');
   insert into tasks(name,due_date) values('Must stay intact',current_date);
   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,anon,service_role;
   grant execute on all functions in schema public,auth to authenticated,anon,service_role;`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261113_reliability.sql',import.meta.url),'utf8'));
  const tasksBefore=(await db.query('select * from tasks')).rows;
  const migration=await readFile(new URL('../supabase/migrations/20261123_client_onboarding.sql',import.meta.url),'utf8');
  await db.exec(migration);await db.exec(migration);
  assert.deepEqual((await db.query('select * from tasks')).rows,tasksBefore);
  const asUser=async(id,sql,params=[])=>{
   await db.exec(`set role authenticated;set request.jwt.claim.sub='${id}';`);
   try{return await db.query(sql,params);}finally{await db.exec('reset role;reset request.jwt.claim.sub;');}
  };
  const save=async(id,client,expected,document,resources=[])=>
   (await asUser(id,'select save_client_onboarding($1,$2,$3,$4) value',[client,expected,JSON.stringify(document),JSON.stringify(resources)])).rows[0].value;
  const initial={...emptyOnboarding(),status:'in_progress',owner_id:manager,objectives:'Launch the campaign',audience:'Coffee lovers'};
  let result=await save(manager,brand,0,initial,[{label:'Pinterest',url:'https://pin.it/concept',kind:'reference'}]);
  assert.equal(result.revision,1);assert.equal(result.workspace_id,legacy);
  assert.equal((await asUser(team,'select * from client_onboardings')).rows.length,1);
  assert.equal((await asUser(outsider,'select * from client_onboardings')).rows.length,0);
  await assert.rejects(save(team,brand,1,initial),/permission/);
  await assert.rejects(save(outsider,brand,1,initial),/permission/);
  await assert.rejects(asUser(manager,'update client_onboardings set revision=20'),/permission denied/);
  await assert.rejects(save(manager,brand,0,initial),/changed/);
  await assert.rejects(save(manager,brand,1,{...initial,status:'ready'}),/Finish the contact/);
  await assert.rejects(save(manager,brand,1,{...initial,owner_id:outsider}),/approved owner/);
  await assert.rejects(save(manager,brand,1,{...initial,objectives:{malicious:'object'}}),/Invalid onboarding field/);
  await assert.rejects(save(manager,brand,1,{...initial,channels:[null]}),/Invalid channel/);
  await assert.rejects(save(manager,brand,1,initial,[{label:'Invalid',url:'javascript:alert(1)',kind:'reference'}]),/check constraint/);
  await assert.rejects(save(manager,brand,1,initial,[{label:'Credential',url:'https://user:password@example.com',kind:'reference'}]),/credentials/);
  assert.equal((await asUser(team,'select revision from client_onboardings')).rows[0].revision,1);
  assert.equal((await asUser(team,'select label from client_onboarding_resources')).rows[0].label,'Pinterest');
  const ready={...initial,status:'ready',checklist:{brief_received:true,assets_received:true,access_confirmed:true,kickoff_done:true}};
  result=await save(admin,brand,1,ready,[{label:'Brand folder',url:'https://example.com/assets',kind:'folder'}]);
  assert.equal(result.status,'ready');assert.equal(result.revision,2);
  await db.exec(`update profiles set role='team' where id='${manager}'`);
  await assert.rejects(save(manager,brand,2,initial),/permission/);
  await db.exec(`update profiles set approved=false where id='${team}'`);
  assert.equal((await asUser(team,'select * from client_onboardings')).rows.length,0);

  // New-module tenant boundaries: a foreign agency admin cannot override membership.
  await db.exec(`insert into agency_workspaces(id,name,legacy_bootstrapped) values('${otherWorkspace}','Other agency',true);
   delete from agency_memberships where user_id='${outsider}';
   insert into agency_memberships(workspace_id,user_id,role) values('${otherWorkspace}','${outsider}','admin');
   update profiles set role='admin' where id='${outsider}';
   insert into clients(id,name) values('${otherBrand}','Foreign brand');
   update agency_clients set workspace_id='${otherWorkspace}' where client_id='${otherBrand}';`);
  const foreign=await save(outsider,otherBrand,0,emptyOnboarding());
  assert.equal(foreign.workspace_id,otherWorkspace);
  await assert.rejects(save(outsider,brand,2,initial),/permission/);
  await assert.rejects(save(admin,otherBrand,1,initial),/permission/);
  assert.equal((await asUser(outsider,'select client_id from client_onboardings')).rows[0].client_id,otherBrand);
  assert.equal((await asUser(admin,'select client_id from client_onboardings')).rows[0].client_id,brand);
  await db.exec(`insert into agency_memberships(workspace_id,user_id,role) values('${otherWorkspace}','${admin}','team');
   insert into client_assignments(user_id,client_id) values('${admin}','${otherBrand}');`);
  await assert.rejects(save(admin,otherBrand,1,initial),/permission/);
  await assert.rejects(asUser(admin,'insert into agency_memberships values($1,$2)',[otherWorkspace,admin]),/permission denied/);
  await db.exec(migration);
  assert.equal((await db.query('select * from agency_memberships where workspace_id=$1 and user_id=$2',[legacy,outsider])).rows.length,0);
  assert.equal((await db.query('select workspace_id from agency_clients where client_id=$1',[otherBrand])).rows[0].workspace_id,otherWorkspace);
  assert.deepEqual((await db.query('select * from tasks')).rows,tasksBefore);
  await db.exec(`insert into auth.users(id,email) values('10000000-0000-0000-0000-000000000006','new-teammate@example.com')`);
  assert.equal((await db.query("select role from agency_memberships where user_id='10000000-0000-0000-0000-000000000006'")).rows[0].role,'team');
  // Expiring completed work must never remove the client's onboarding information.
  await db.exec(`update tasks set status='done';alter table tasks disable trigger tasks_set_completed_at;
   update tasks set completed_at=now()-interval '25 hours';alter table tasks enable trigger tasks_set_completed_at;`);
  assert.equal((await db.query('select purge_expired_completed_tasks() count')).rows[0].count,1);
  assert.equal((await db.query('select count(*)::int count from client_onboardings')).rows[0].count,2);
 } finally {await db.close();}
});
