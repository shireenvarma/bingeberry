import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {JSDOM} from 'jsdom';
import {createPeopleDirectory} from '../features/access/directory.js';
import {loadAccountProfiles,removeWorkspaceAccount} from '../features/access/repository.js';

const admin='10000000-0000-0000-0000-000000000001',team='10000000-0000-0000-0000-000000000002';
const client='10000000-0000-0000-0000-000000000003',manager='10000000-0000-0000-0000-000000000004';
const brand='20000000-0000-0000-0000-000000000001',other='20000000-0000-0000-0000-000000000002';
const legacy='b1000000-0000-4000-8000-000000000001';
const read=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');

test('offboarding revokes current sessions, preserves work and Auth accounts, and only admins can restore access',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema cron;create table cron.job(jobname text);
   create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1);return 1;end$$;`);
  await db.exec((await read('schema.sql')).replace(/^create extension.*;$/gm,''));
  await db.exec(`insert into auth.users(id,email) values('${admin}','admin@test.com'),('${team}','team@test.com'),('${client}','client@test.com'),('${manager}','manager@test.com');
   update profiles set role='manager' where id='${manager}';
   insert into clients(id,name) values('${brand}','Client A'),('${other}','Client B');
   insert into client_assignments(user_id,client_id) values('${team}','${brand}'),('${manager}','${brand}');
   insert into tasks(name,due_date,client_id,client_ids,assigned_user_ids) values('Keep this task',current_date,'${brand}',array['${brand}']::uuid[],array['${team}']::uuid[]);
   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,anon,service_role;
   grant execute on all functions in schema public,auth to authenticated,anon,service_role;`);
  for(const name of ['20261113_reliability.sql','20261123_client_onboarding.sql','20261123_client_portal.sql','20261123_account_offboarding.sql','20261123_account_offboarding.sql'])await db.exec(await read('migrations/'+name));
  await db.exec(`update profiles set role='client' where id='${client}';
   insert into client_portal_access values('${legacy}','${brand}','${client}');
   insert into client_portal_publications(workspace_id,client_id,kind,title,body) values('${legacy}','${brand}','content','Client copy','Published deliverable');
   insert into client_onboardings(workspace_id,client_id,owner_id) values('${legacy}','${brand}','${manager}');`);
  const asUser=async(id,sql,params=[])=>{
   await db.exec(`set role authenticated;set request.jwt.claim.sub='${id}';`);
   try{return await db.query(sql,params);}finally{await db.exec('reset role;reset request.jwt.claim.sub;');}
  };
  const profile=async id=>(await db.query('select * from profiles where id=$1',[id])).rows[0];
  const remove=async(actor,id,version)=>asUser(actor,'select remove_workspace_account($1,$2)',[id,version||new Date((await profile(id)).updated_at).toISOString()]);
  const tasks=(await db.query('select * from tasks')).rows;
  await assert.rejects(remove(team,client),/Only admins/);await assert.rejects(remove(admin,admin),/own account/);
  await assert.rejects(remove(admin,manager),/Reassign/);
  assert.equal((await profile(manager)).approved,true);
  await assert.rejects(remove(admin,team,'2000-01-01T00:00:00Z'),/changed/);
  await remove(admin,team);await remove(admin,client);
  assert.ok((await profile(team)).removed_at);assert.equal((await profile(team)).approved,false);
  assert.equal((await asUser(team,'select id from tasks')).rows.length,0);
  assert.equal((await asUser(client,'select id from client_portal_publications')).rows.length,0);
  assert.equal((await db.query('select * from client_assignments where user_id=$1',[team])).rows.length,0);
  assert.equal((await db.query('select * from client_portal_access where user_id=$1',[client])).rows.length,0);
  assert.deepEqual((await db.query('select * from tasks')).rows,tasks);
  assert.equal((await db.query('select count(*)::int n from auth.users')).rows[0].n,4);
  assert.equal((await db.query('select count(*)::int n from client_portal_publications')).rows[0].n,1);
  await assert.rejects(asUser(team,'update profiles set removed_at=null where id=$1',[team]),/Only admins/);
  await assert.rejects(asUser(team,'update profiles set approved=true where id=$1',[team]),/Only admins/);
  const person=await profile(team);
  await asUser(admin,'select save_team_member($1,$2,$3)',[team,JSON.stringify({...person,expected_version:new Date(person.updated_at).toISOString(),approved:true}),[brand]]);
  assert.equal((await profile(team)).removed_at,null);assert.equal((await profile(team)).approved,true);
  assert.equal((await asUser(team,'select id from tasks')).rows.length,1);

  // Deleting a brand must not cascade away another brand's shared work.
  await db.exec(`insert into tasks(name,due_date,client_id,client_ids) values('Shared campaign',current_date,'${brand}',array['${brand}','${other}']::uuid[]);
   insert into workspace_documents(key,value) values('recurring_templates','[{"id":"exclusive","clientIds":["${brand}"]},{"id":"shared","clientIds":["${brand}","${other}"]}]');`);
  const safety=await read('migrations/20261125_workspace_release_safety.sql');
  await db.exec(safety);await db.exec(safety);
  const version=(await db.query('select updated_at from clients where id=$1',[brand])).rows[0].updated_at;
  await assert.rejects(asUser(admin,'delete from clients where id=$1',[brand]),/permission denied/);
  await assert.rejects(asUser(admin,'select reset_workspace()'),/does not exist/);
  assert.equal((await db.query('select count(*)::int n from tasks')).rows[0].n,2);
  await assert.rejects(asUser(team,'select delete_workspace_client($1,$2)',[brand,version]),/Only admins/);
  await assert.rejects(asUser(admin,'select delete_workspace_client($1,$2)',[brand,'2000-01-01T00:00:00Z']),/Client changed/);
  await asUser(admin,'select delete_workspace_client($1,$2)',[brand,version]);
  const retained=(await db.query('select name,client_id,client_ids from tasks')).rows;
  assert.deepEqual(retained,[{name:'Shared campaign',client_id:other,client_ids:[other]}]);
  const templates=(await db.query("select value from workspace_documents where key='recurring_templates'")).rows[0].value;
  assert.deepEqual(templates,[{id:'shared',clientIds:[other]}]);
  assert.equal((await db.query('select count(*)::int n from client_portal_publications')).rows[0].n,0);
  await assert.rejects(asUser(admin,"insert into tasks(name,due_date,client_ids) values('Stale',current_date,array[$1]::uuid[])",[brand]),/linked client was removed/);
 } finally {await db.close();}
});

test('people directory excludes legacy contacts, filters staff, and protects self',()=>{
 const dom=new JSDOM('<main></main>'),root=dom.window.document.querySelector('main'),calls=[];
 const context={userId:'self',isAdmin:true,users:[
  {id:'self',name:'Admin',email:'admin@test.com',role:'admin',approved:true},
  {id:'member',name:'Designer',email:'design@test.com',role:'team',approved:true},
  {id:'removed',name:'Former member',email:'old@test.com',role:'team',approved:false,removedAt:'2026-11-23'},
  {id:'client',name:'Contact',email:'contact@test.com',role:'client',approved:true}]};
 const directory=createPeopleDirectory({root,getContext:()=>context,onEdit:id=>calls.push(['edit',id]),onRemove:id=>calls.push(['remove',id])});
 directory.show();assert.doesNotMatch(root.querySelector('tbody').textContent,/Former member|Contact/);
 assert.equal(root.querySelector('[data-person-remove="self"]'),null);root.querySelector('[data-person-remove="member"]').click();assert.deepEqual(calls,[['remove','member']]);
 const input=root.querySelector('input');input.focus();input.value='design';input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 assert.equal(dom.window.document.activeElement,input);assert.match(root.querySelector('tbody').textContent,/Designer/);assert.doesNotMatch(root.querySelector('tbody').textContent,/Admin/);
 input.value='';input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 const status=root.querySelector('select');status.value='removed';status.dispatchEvent(new dom.window.Event('change',{bubbles:true}));assert.match(root.querySelector('tbody').textContent,/Former member/);
 assert.equal(root.querySelector('[data-people-type]'),null);assert.doesNotMatch(root.querySelector('tbody').textContent,/Contact/);
 status.value='current';status.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 context.isAdmin=false;directory.show();assert.equal(root.querySelector('[data-person-remove]'),null);assert.equal(root.querySelector('[data-people-type="clients"]'),null);
 context.users=Array.from({length:100},(_,index)=>({id:String(index),name:'Person '+index,role:'team',approved:true}));
 directory.show();assert.equal(root.querySelectorAll('tbody tr').length,50);
 root.querySelector('[data-people-more]').click();assert.equal(root.querySelectorAll('tbody tr').length,100);
 dom.window.close();
});

test('profile loading supports the pre-migration schema; removal checks identity and reports missing setup',async()=>{
 let columns;const client={from:()=>({select:value=>{columns=value;return {order:()=>({range:async()=>columns.includes('removed_at')?{error:{code:'42703',message:'column removed_at does not exist'}}:{data:[]}})};}}),rpc:async()=>({error:{code:'PGRST202'}})};
 assert.deepEqual((await loadAccountProfiles(client)).data,[]);assert.doesNotMatch(columns,/removed_at/);
 await assert.rejects(removeWorkspaceAccount(client,async()=>({user:{id:'other'}}),{id:'user'},'admin'),/account changed/);
 await assert.rejects(removeWorkspaceAccount(client,async()=>({user:{id:'admin'}}),{id:'user'},'admin'),/20261123_account_offboarding.sql/);
});
