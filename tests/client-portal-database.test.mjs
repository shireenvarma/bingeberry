import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const admin='10000000-0000-0000-0000-000000000001',manager='10000000-0000-0000-0000-000000000002';
const team='10000000-0000-0000-0000-000000000003',client='10000000-0000-0000-0000-000000000004';
const second='10000000-0000-0000-0000-000000000005',pending='10000000-0000-0000-0000-000000000006';
const brand='20000000-0000-0000-0000-000000000001',other='20000000-0000-0000-0000-000000000002';
const publication='30000000-0000-0000-0000-000000000001';
const legacy='b1000000-0000-4000-8000-000000000001';
const fields='id,client_id,kind,title,body,links,revision,shared_at';
const read=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');

test('external clients have a deny-by-default portal boundary, including direct API calls and legacy RPCs',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema cron;create table cron.job(jobname text);
   create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1);return 1;end$$;`);
  await db.exec((await read('schema.sql')).replace(/^create extension.*;$/gm,''));
  await db.exec(`insert into auth.users(id,email) values('${admin}','admin@test.com'),('${manager}','manager@test.com'),
   ('${team}','team@test.com'),('${client}','client@test.com'),('${second}','second@test.com');
   update profiles set role='manager' where id='${manager}';
   insert into clients(id,name,brief,guidelines,drive,fee) values('${brand}','Client A','Secret brief','Private guidelines','https://secret.test',500),('${other}','Client B','','','',100);
   insert into client_assignments(user_id,client_id) values('${manager}','${brand}'),('${team}','${brand}');
   insert into tasks(name,due_date,assigned_user_ids) values('Internal task',current_date,array['${team}']::uuid[]);
   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,anon,service_role;
   grant execute on all functions in schema public,auth to authenticated,anon,service_role;`);
  await db.exec(await read('migrations/20261113_reliability.sql'));
  await db.exec(await read('migrations/20261113_reminders.sql'));
  await db.exec(await read('migrations/20261113_task_retention.sql'));
  await db.exec(await read('migrations/20261123_client_onboarding.sql'));
  const migration=await read('migrations/20261123_client_portal.sql');
  const before=(await db.query('select * from tasks')).rows;
  await db.exec(migration);await db.exec(migration);
  assert.deepEqual((await db.query('select * from tasks')).rows,before);
  const asUser=async(id,sql,params=[])=>{
   await db.exec(`set role authenticated;set request.jwt.claim.sub='${id}';`);
   try{return await db.query(sql,params);}finally{await db.exec('reset role;reset request.jwt.claim.sub;');}
  };
  const profile=async(id)=>{
   const row=(await db.query('select * from profiles where id=$1',[id])).rows[0];
   return {...row,role:'client',expected_version:new Date(row.updated_at).toISOString(),permissions:{viewGoals:true},email_reminders:true};
  };
  const grant=async(id,clients)=>asUser(admin,'select save_client_account($1,$2,$3)',[id,JSON.stringify(await profile(id)),clients]);
  await grant(client,[brand]);await grant(second,[other]);
  const granted=(await db.query('select role,permissions,email_reminders from profiles where id=$1',[client])).rows[0];
  assert.deepEqual(granted,{role:'client',permissions:{viewGoals:false},email_reminders:false});
  assert.equal((await db.query('select * from agency_memberships where user_id=$1',[client])).rows.length,0);
  for(const table of ['tasks','clients','client_assignments','workspace_documents','client_onboardings','client_onboarding_resources','agency_clients','agency_memberships','agency_workspaces','client_portal_access']) {
   const projection=table==='clients'?'id,name,brief,guidelines,drive':'*';
   assert.equal((await asUser(client,`select ${projection} from ${table}`)).rows.length,0,table);
  }
  await assert.rejects(asUser(client,'select * from reminder_deliveries'),/permission denied/);
  assert.deepEqual((await asUser(client,'select id,name from client_portal_clients()')).rows,[{id:brand,name:'Client A'}]);
  assert.equal((await asUser(client,'select id from profiles')).rows.length,1);
  assert.equal((await asUser(client,'select id from client_finances()')).rows.length,0);
  await assert.rejects(asUser(client,'update profiles set role=\'admin\' where id=$1',[client]),/Only admins/);
  await asUser(client,'update profiles set email_reminders=true where id=$1',[client]);
  assert.equal((await db.query('select email_reminders from profiles where id=$1',[client])).rows[0].email_reminders,false);
  await assert.rejects(asUser(client,'select set_checklist_item(\'stolen\',true)'),/row-level security/);
  await assert.rejects(asUser(client,'insert into tasks(name,due_date,assigned_user_ids) values(\'Forbidden\',current_date,array[$1]::uuid[])',[client]),/row-level security/);
  assert.equal((await asUser(client,"update tasks set status='done' returning id")).rows.length,0);
  assert.equal((await asUser(client,'delete from tasks returning id')).rows.length,0);
  await assert.rejects(asUser(client,'select generate_recurring_tasks()'),/Not permitted/);
  await assert.rejects(asUser(client,'select * from claim_task_reminders()'),/permission denied/);
  await assert.rejects(asUser(client,'select purge_expired_completed_tasks()'),/permission denied/);
  await assert.rejects(asUser(client,'select save_client_account($1,$2,$3)',[client,JSON.stringify(await profile(client)),[other]]),/Only admins/);
  await assert.rejects(asUser(manager,'select save_client_account($1,$2,$3)',[client,JSON.stringify(await profile(client)),[other]]),/Only admins/);
  await assert.rejects(grant(client,[]),/at least one/);
  await assert.rejects(grant(client,['20000000-0000-0000-0000-999999999999']),/cannot grant/);
  const publish=(user,id,expected,document,clientId=brand)=>asUser(user,'select publish_client_portal($1,$2,$3,$4) value',[clientId,id,expected,JSON.stringify(document)]);
  const document={kind:'onboarding',title:'Welcome',body:'Client-facing objectives',links:['https://pin.it/concept']};
  await publish(manager,publication,0,document);
  assert.equal((await asUser(client,`select ${fields} from client_portal_publications`)).rows.length,1);
  assert.equal((await asUser(second,`select ${fields} from client_portal_publications`)).rows.length,0);
  await assert.rejects(asUser(client,'select * from client_portal_publications'),/permission denied/);
  await assert.rejects(asUser(client,'select updated_by from client_portal_publications'),/permission denied/);
  await assert.rejects(asUser(client,'update client_portal_publications set title=\'bad\''),/permission denied/);
  await assert.rejects(publish(client,publication,1,document),/Not permitted/);
  await assert.rejects(publish(team,publication,1,document),/Not permitted/);
  await assert.rejects(publish(manager,crypto.randomUUID(),0,document,other),/Not permitted/);
  await assert.rejects(publish(manager,publication,0,document),/changed/);
  for(const links of [['javascript:alert(1)'],['https://user:password@example.com'],[null],['https://example.com/white space']])
   await assert.rejects(publish(manager,publication,1,{...document,links}),/valid http/);
  assert.equal((await asUser(client,`select revision from client_portal_publications`)).rows[0].revision,1);
  await publish(manager,publication,1,{...document,body:'Updated copy'});
  await assert.rejects(asUser(admin,'select unpublish_client_portal($1,1)',[publication]),/changed/);
  // Revocation takes effect immediately with an unchanged JWT/session.
  await grant(client,[other]);
  assert.equal((await asUser(client,`select ${fields} from client_portal_publications`)).rows.length,0);
  await grant(client,[brand]);
  await db.query('update profiles set approved=false where id=$1',[client]);
  assert.equal((await asUser(client,'select * from client_portal_clients()')).rows.length,0);
  assert.equal((await asUser(client,`select ${fields} from client_portal_publications`)).rows.length,0);
  await db.exec(`update profiles set approved=true where id='${client}';insert into auth.users(id,email,raw_user_meta_data) values('${pending}','pending@test.com','{"role":"admin","client_id":"${brand}"}');`);
  assert.equal((await db.query('select role,approved from profiles where id=$1',[pending])).rows[0].role,'team');
  assert.equal((await asUser(pending,'select id from tasks')).rows.length,0);
  assert.equal((await asUser(team,'select id from tasks')).rows.length,1);
  await asUser(admin,'select unpublish_client_portal($1,2)',[publication]);
  assert.equal((await asUser(client,`select ${fields} from client_portal_publications`)).rows.length,0);
  await assert.rejects(grant(admin,[brand]),/at least one approved administrator/);
  // Converting back to staff removes portal memberships; source ownership blocks
  // accidental conversion of an onboarding owner into an external account.
  const staff={...await profile(second),role:'team',permissions:{viewGoals:false}};
  await asUser(admin,'select save_team_member($1,$2,$3)',[second,JSON.stringify(staff),[other]]);
  assert.equal((await db.query('select * from client_portal_access where user_id=$1',[second])).rows.length,0);
  assert.equal((await db.query('select role from agency_memberships where user_id=$1',[second])).rows[0].role,'team');
  await db.query('insert into client_onboardings(workspace_id,client_id,owner_id) values($1,$2,$3)',[legacy,brand,manager]);
  await assert.rejects(grant(manager,[brand]),/Reassign/);
  assert.deepEqual((await db.query('select * from tasks')).rows,before);
  assert.equal((await db.query('select * from agency_memberships where workspace_id=$1 and user_id=$2',[legacy,admin])).rows.length,1);
 } finally {await db.close();}
});
