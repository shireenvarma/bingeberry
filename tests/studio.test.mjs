import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {calendarMonth,isPlanningDate,shiftMonth} from '../features/studio/model.js';
import {createStudioRepository} from '../features/studio/repository.js';

const id=n=>`20000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [admin,author,teammate,reviewer,outsider,brand,other,post,story]=[1,2,3,4,5,10,11,20,21].map(id);
const [manager,otherManager]=[6,7].map(id);
const agency='b1000000-0000-4000-8000-000000000001';
const source=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');

test('Studio calendar uses civil dates and aligns Monday-first months',()=>{
 const leap=calendarMonth('2024-02');
 assert.equal(leap.prefix,3);assert.equal(leap.last,'2024-02-29');
 assert.equal(isPlanningDate(leap.last),true);assert.equal(isPlanningDate('2026-02-29'),false);
 assert.equal(shiftMonth('2026-12',1),'2027-01');
});

test('the Instagram grid loads nine posts at a time for one brand and month',async()=>{
 const requests=[],signed=[];
 let missingOrder=false;
 const sample=Array.from({length:11},(_,i)=>({id:id(i+100),artwork:`art-${i}`}));
 const supabase={
  from(table) {
   assert.equal(table,'studio_posts');
   const filters=[],sort=[];
   const addFilter=op=>(column,value)=>{filters.push([op,column,value]);return query;};
   const query={
    select:()=>query,eq:addFilter('eq'),in:addFilter('in'),gte:addFilter('gte'),lte:addFilter('lte'),
    order:(column,options)=>{sort.push([column,options]);return query;},
    range:async(start,end)=>{
     requests.push({filters,sort,start,end});
     if(missingOrder && sort.some(([name])=>name==='feed_order'))return {error:{code:'42703',message:'column studio_posts.feed_order does not exist'}};
     return {data:sample.slice(start,end+1)};
    },
   };
   return query;
  },
  storage:{from:bucket=>{
   assert.equal(bucket,'studio-artwork');
   return {createSignedUrls:async(paths,expires)=>{signed.push({paths,expires});return {data:paths.map(path=>({path,signedUrl:`https://example.test/${path}`}))};}};
  }},
 };
 const repository=createStudioRepository(supabase,async()=>({user:{id:author}}));
 const range=calendarMonth('2026-12');
 const first=await repository.list(brand,author,range,'feed');
 const second=await repository.list(brand,author,range,'feed',1);
 assert.deepEqual(first.rows,sample.slice(0,9));
 assert.equal(first.hasMore,true);
 assert.equal(first.gridEditing,true);
 assert.deepEqual(second.rows,sample.slice(9));
 assert.equal(second.hasMore,false);
 assert.deepEqual(requests.map(({start,end})=>[start,end]),[[0,9],[9,18]]);
 for(const request of requests) {
  assert.deepEqual(request.filters,[['eq','client_id',brand],['in','kind',['post','reel','carousel']],['gte','planned_on','2026-12-01'],['lte','planned_on','2026-12-31']]);
  assert.deepEqual(request.sort,[['planned_on',{ascending:false}],['feed_order',undefined],['id',{ascending:false}]]);
 }
 assert.deepEqual(signed.map(({paths})=>paths),[first.rows.map(row=>row.artwork),second.rows.map(row=>row.artwork)]);
 await assert.rejects(repository.list(brand,teammate,range,'feed'),/account changed/);
 assert.equal(requests.length,2);
 missingOrder=true;
 const fallback=await repository.list(brand,author,range,'feed');
 assert.equal(fallback.gridEditing,false);
 assert.deepEqual(fallback.rows,first.rows);
 assert.deepEqual(requests.at(-1).sort,[['planned_on',{ascending:false}],['id',{ascending:false}]]);
});

test('the repository sends one grid swap with both record versions',async()=>{
 const calls=[];
 let error;
 const repository=createStudioRepository({rpc:async(name,args)=>{calls.push([name,args]);return {error};}},
  async()=>({user:{id:author}}));
 const item={id:post,version:2},target={id:id(31),version:9};
 await repository.swap(brand,author,item,target);
 assert.deepEqual(calls,[['swap_studio_feed_posts',{
  p_client:brand,p_id:item.id,p_version:2,p_target:target.id,p_target_version:9,
 }]]);
 await assert.rejects(repository.swap(brand,teammate,item,target),/account changed/);
 assert.equal(calls.length,1);
 error={code:'PGRST202',message:'Could not find the function public.swap_studio_feed_posts'};
 await assert.rejects(repository.swap(brand,author,item,target),/20261125_studio_grid_swaps\.sql/);
});

test('Studio scopes private artwork, reviews, swaps and posting to the correct users and revision',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   create role authenticated;create role anon;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema cron;create table cron.job(jobname text);
   create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1);return 1;end$$;
   create schema storage;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
   alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated;grant select,insert,delete on storage.objects to authenticated;
  `);
  await db.exec((await source('schema.sql')).replace(/^create extension.*;$/gm,''));
  for (const [i,user] of [admin,author,teammate,reviewer,outsider,manager,otherManager].entries())
    await db.query('insert into auth.users(id,email) values($1,$2)',[user,`studio${i}@test.example`]);
  await db.exec(`
   insert into clients(id,name) values('${brand}','Coffee'),('${other}','Other');
   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,anon,service_role;
   grant execute on all functions in schema public,auth to authenticated,anon,service_role;
  `);
  for (const migration of ['20261113_reliability','20261123_client_onboarding','20261123_client_portal','20261123_account_offboarding','20261123_idea_station','20261123_studio','20261123_studio'])
    await db.exec(await source(`migrations/${migration}.sql`));
  await db.exec(`
   update profiles set role='client' where id in ('${reviewer}','${outsider}');
   update profiles set role='manager' where id in ('${manager}','${otherManager}');
   insert into client_portal_access values('${agency}','${brand}','${reviewer}'),('${agency}','${other}','${outsider}');
   insert into client_assignments(user_id,client_id) values('${author}','${brand}'),('${teammate}','${brand}'),
     ('${manager}','${brand}'),('${otherManager}','${other}');
  `);
  const as=async(user,sql,args=[])=>{
   await db.exec(`set role authenticated;set request.jwt.claim.sub='${user}';`);
   try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role;reset request.jwt.claim.sub');}
  };
  const artwork=`${brand}/${post}/${author}/${id(30)}.png`;
  const upload=(user,path)=>as(user,"insert into storage.objects values('studio-artwork',$1)",[path]);
  const save=(user,client,item,version,art,caption='Review this launch')=>
   as(user,'select save_studio_post($1,$2,$3,$4,$5,$6,$7,$8)',[client,item,version,item===post?'Launch':'Studio Story',item===post?'post':'story','2026-12-03',caption,art]);
  const act=(user,item,version,action,body='')=>as(user,'select act_on_studio_post($1,$2,$3,$4)',[item,version,action,body]);
  const posts=user=>as(user,'select id,status,version,creative_revision from studio_posts order by id');
  const images=user=>as(user,'select name from storage.objects');

  await assert.rejects(upload(reviewer,artwork),/row-level security/);
  await assert.rejects(upload(author,`${other}/${post}/${author}/${id(30)}.png`),/row-level security/);
  await upload(author,artwork);
  assert.deepEqual(await images(reviewer),[]);
  await assert.rejects(save(author,brand,story,0,artwork),/Upload a valid image/);
  await save(author,brand,post,0,artwork);
  await save(author,brand,story,0,null);
  assert.equal((await posts(teammate)).length,2);
  assert.deepEqual(await posts(reviewer),[]);
  await assert.rejects(save(teammate,brand,post,1,artwork),/Only the creator/);
  await assert.rejects(save(author,other,post,1,artwork),/access to this brand/);
  await assert.rejects(save(reviewer,brand,post,1,artwork),/access to this brand/);
  await assert.rejects(act(author,story,1,'send'),/Add artwork/);
  await assert.rejects(act(reviewer,post,1,'approve'),/not found/);
  await assert.rejects(act(author,post,1,'mark_posted'),/not available/);
  await act(author,post,1,'send');
  assert.deepEqual(await posts(reviewer),[{id:post,status:'in_review',version:2,creative_revision:1}]);
  assert.deepEqual(await images(reviewer),[{name:artwork}]);
  assert.deepEqual(await posts(outsider),[]);assert.deepEqual(await images(outsider),[]);
  await assert.rejects(act(outsider,post,2,'approve'),/not found/);
  await assert.rejects(act(author,post,2,'approve'),/not available/);
  await assert.rejects(act(reviewer,post,1,'approve'),/content changed/);
  await assert.rejects(act(reviewer,post,2,'request_changes'),/Describe the changes/);
  await act(reviewer,post,2,'comment','Consider a shorter caption.');
  await act(reviewer,post,2,'request_changes','Please update the copy.');
  await save(author,brand,post,3,artwork,'New caption');
  assert.deepEqual(await posts(reviewer),[]);
  assert.deepEqual(await images(reviewer),[]);
  assert.deepEqual(await as(reviewer,'select id from studio_feedback'),[]);
  await act(author,post,4,'send');
  await act(reviewer,post,5,'approve');
  assert.deepEqual(await as(reviewer,'select creative_revision,action from studio_feedback order by created_at'),[
   {creative_revision:1,action:'comment'},{creative_revision:1,action:'changes_requested'},{creative_revision:2,action:'approved'},
  ]);
  await save(admin,brand,post,6,artwork,'Revised after approval');
  await assert.rejects(act(admin,post,7,'mark_posted'),/not available/);
  await act(author,post,7,'send');await act(reviewer,post,8,'approve');
  await act(author,post,9,'mark_posted');
  assert.deepEqual(await posts(reviewer),[{id:post,status:'posted',version:10,creative_revision:3}]);
  await assert.rejects(save(author,brand,post,10,artwork),/locked/);
  await assert.rejects(as(reviewer,"update studio_posts set status='approved'"),/permission denied/);
  assert.deepEqual(await as(author,'delete from storage.objects returning name'),[]);
  assert.deepEqual((await db.query('select id from tasks')).rows,[]);
  assert.deepEqual((await db.query('select id from content_items')).rows,[]);

  await db.exec(`
    insert into client_onboardings(workspace_id,client_id,owner_id) values('${agency}','${brand}','${manager}');
    insert into client_portal_publications(workspace_id,client_id,kind,title,body)
      values('${agency}','${brand}','content','Archived share','Content is retained');
  `);
  const internalMigration=await source('migrations/20261125_internal_studio.sql');
  await db.exec(internalMigration);
  await db.exec(internalMigration);
  const step=(user,item,version,action,body='')=>as(user,'select act_on_studio_post_internal($1,$2,$3,$4)',[item,version,action,body]);
  assert.deepEqual(await posts(reviewer),[]);
  assert.deepEqual(await images(reviewer),[]);
  assert.deepEqual(await as(reviewer,'select id from studio_feedback'),[]);
  await assert.rejects(as(reviewer,'select id from client_portal_publications'),/permission denied/);
  await assert.rejects(as(admin,'select id from client_portal_publications'),/permission denied/);
  await assert.rejects(as(admin,'select client_id from client_onboardings'),/permission denied/);
  await assert.rejects(as(reviewer,'select * from client_portal_clients()'),/permission denied/);
  await assert.rejects(as(admin,"select save_client_onboarding($1,0,'{}','[]')",[brand]),/permission denied/);
  await assert.rejects(as(admin,"select save_client_account($1,'{}','{}')",[reviewer]),/permission denied/);
  await assert.rejects(act(reviewer,post,10,'comment','Not accessible'),/permission denied/);
  await assert.rejects(as(admin,"update profiles set role='team' where id=$1",[reviewer]),/Client accounts are paused/);
  await assert.rejects(as(admin,"update profiles set role='client' where id=$1",[teammate]),/Client accounts are paused/);
  await assert.rejects(step(reviewer,story,1,'submit_review'),/Content not found/);
  assert.deepEqual((await db.query('select count(*)::int n from auth.users')).rows,[{n:7}]);
  assert.deepEqual((await db.query('select count(*)::int n from client_portal_access')).rows,[{n:2}]);
  assert.deepEqual((await db.query('select title from client_portal_publications')).rows,[{title:'Archived share'}]);
  assert.deepEqual((await db.query('select owner_id from client_onboardings')).rows,[{owner_id:manager}]);
  assert.deepEqual((await posts(author)).filter(item=>item.id===post),[{id:post,status:'posted',version:10,creative_revision:3}]);

  await step(author,story,1,'submit_review');
  await assert.rejects(step(author,story,2,'approve_internal'),/not available/);
  await assert.rejects(step(otherManager,story,2,'approve_internal'),/Content not found/);
  await assert.rejects(step(manager,story,2,'request_changes'),/Describe the changes/);
  await assert.rejects(step(author,story,2,'record_sent'),/not available/);
  await step(manager,story,2,'approve_internal');
  await assert.rejects(step(author,story,3,'mark_posted'),/not available/);
  await assert.rejects(step(author,story,3,'record_sent','javascript:alert(1)'),/valid http/);
  await step(author,story,3,'record_sent','https://drive.google.com/example');
  await assert.rejects(step(manager,story,3,'record_approval','Stale'),/content changed/);
  await assert.rejects(step(author,story,4,'record_approval'),/Record who replied/);
  await step(author,story,4,'record_approval','Maya approved in WhatsApp.');
  await save(author,brand,story,5,null,'Updated story copy');
  assert.deepEqual((await posts(author)).find(item=>item.id===story),{id:story,status:'draft',version:6,creative_revision:2});
  await assert.rejects(step(author,story,6,'mark_posted'),/not available/);
  await step(author,story,6,'submit_review');
  await step(admin,story,7,'approve_internal');
  await step(author,story,8,'record_sent');
  await step(author,story,9,'record_approval','Maya approved version two.');
  await step(author,story,10,'mark_posted');
  assert.deepEqual((await posts(author)).find(item=>item.id===story),{id:story,status:'posted',version:11,creative_revision:2});
  const audit=await as(author,"select action,creative_revision,created_by,body from studio_feedback where post_id=$1 and action in ('approved_internal','client_approval_recorded') order by created_at",[story]);
  assert.deepEqual(audit,[
    {action:'approved_internal',creative_revision:1,created_by:manager,body:''},
    {action:'client_approval_recorded',creative_revision:1,created_by:author,body:'Maya approved in WhatsApp.'},
    {action:'approved_internal',creative_revision:2,created_by:admin,body:''},
    {action:'client_approval_recorded',creative_revision:2,created_by:author,body:'Maya approved version two.'},
  ]);
  const gridMigration=await source('migrations/20261125_studio_grid_editing.sql');
  await db.exec(gridMigration);await db.exec(gridMigration);
  const [movable,anchor,peer,foreign]=[40,41,42,43].map(id);
  const movingArt=`${brand}/${movable}/${author}/${id(44)}.png`;
  await upload(author,movingArt);
  const draftAt=(user,client,item,date,art=null)=>
    as(user,'select save_studio_post($1,$2,0,$3,$4,$5,$6,$7)',[client,item,'Grid draft','post',date,'Copy',art]);
  await draftAt(author,brand,movable,'2026-12-20',movingArt);
  await draftAt(teammate,brand,anchor,'2026-12-15');
  await draftAt(teammate,brand,peer,'2026-12-15');
  await draftAt(otherManager,other,foreign,'2026-12-10');
  const move=(user,item,version,target,targetVersion,after=true)=>
    as(user,'select move_studio_feed_post($1,$2,$3,$4,$5,$6)',[brand,item,version,target,targetVersion,after]);
  const archive=(user,item,version)=>as(user,'select archive_studio_post($1,$2,$3)',[brand,item,version]);
  await assert.rejects(move(teammate,movable,1,anchor,1),/Only the creator/);
  await assert.rejects(move(otherManager,movable,1,anchor,1),/access to this brand/);
  await assert.rejects(move(author,movable,1,foreign,1),/destination post is no longer available/);
  await assert.rejects(move(author,movable,1,anchor,9),/changed/);
  await assert.rejects(move(admin,post,10,anchor,1),/Posted content is locked/);
  await step(author,movable,1,'submit_review');
  await step(manager,movable,2,'approve_internal');
  await move(author,movable,3,anchor,1);
  const onDay=()=>as(author,`select id,planned_on::text,status,version,creative_revision from studio_posts
    where planned_on='2026-12-15' order by feed_order,id desc`);
  assert.deepEqual(await onDay(),[
    {id:peer,planned_on:'2026-12-15',status:'draft',version:1,creative_revision:1},
    {id:anchor,planned_on:'2026-12-15',status:'draft',version:1,creative_revision:1},
    {id:movable,planned_on:'2026-12-15',status:'draft',version:4,creative_revision:2},
  ]);
  assert.deepEqual(await as(author,"select action,creative_revision,body from studio_feedback where post_id=$1 and action='rescheduled'",[movable]),
    [{action:'rescheduled',creative_revision:2,body:'2026-12-20 to 2026-12-15'}]);
  await step(author,movable,4,'submit_review');
  await step(manager,movable,5,'approve_internal');
  await move(author,movable,6,anchor,1,false);
  const reordered=await onDay();
  assert.deepEqual(reordered.map(item=>item.id),[peer,movable,anchor]);
  assert.equal(reordered[1].status,'ready_to_send');
  assert.equal(reordered[1].creative_revision,2);
  await assert.rejects(archive(teammate,movable,7),/Only the creator/);
  await assert.rejects(archive(author,movable,6),/changed/);
  await assert.rejects(archive(admin,post,10),/Posted content is locked/);
  await archive(manager,movable,7);
  assert.deepEqual((await onDay()).map(item=>item.id),[peer,anchor]);
  assert.equal((await images(author)).some(row=>row.name===movingArt),false);
  assert.deepEqual((await db.query('select archived_by,artwork from studio_posts where id=$1',[movable])).rows,
    [{archived_by:manager,artwork:movingArt}]);
  assert.equal((await db.query('select count(*)::int n from studio_feedback where post_id=$1',[movable])).rows[0].n,5);
  await assert.rejects(save(author,brand,movable,8,movingArt),/removed from the plan/);
  await assert.rejects(step(author,movable,8,'comment','Stale drawer'),/removed from the plan/);

  const swapMigration=await source('migrations/20261125_studio_grid_swaps.sql');
  await db.exec(swapMigration);await db.exec(swapMigration);
  const [first,second,sameDay,leftPeer,between]=[50,51,52,53,54].map(id);
  const swapArt=`${brand}/${first}/${author}/${id(55)}.png`;
  await upload(author,swapArt);
  await draftAt(author,brand,first,'2026-12-24',swapArt);
  await draftAt(teammate,brand,second,'2026-12-15');
  await draftAt(author,brand,sameDay,'2026-12-15');
  await draftAt(teammate,brand,leftPeer,'2026-12-24');
  await draftAt(teammate,brand,between,'2026-12-20');
  const swap=(user,item,version,target,targetVersion)=>
    as(user,'select swap_studio_feed_posts($1,$2,$3,$4,$5)',[brand,item,version,target,targetVersion]);
  const feed=()=>as(author,`select id,planned_on::text,status,version,creative_revision,artwork from studio_posts
    where kind='post' order by planned_on desc,feed_order,id desc`);
  const swapped=(rows,a,b)=>rows.map(row=>row.id===a?b:row.id===b?a:row.id);
  await step(author,first,1,'submit_review');
  await step(manager,first,2,'approve_internal');
  await step(teammate,second,1,'submit_review');
  await step(manager,second,2,'approve_internal');
  const before=await feed();
  await assert.rejects(swap(author,first,3,second,3),/permission to edit both/);
  await assert.rejects(swap(teammate,first,3,second,3),/permission to edit both/);
  await assert.rejects(swap(otherManager,first,3,second,3),/access to this brand/);
  await assert.rejects(swap(reviewer,first,3,second,3),/access to this brand/);
  await assert.rejects(swap(manager,first,3,foreign,1),/destination post is no longer available/);
  await assert.rejects(swap(manager,first,3,movable,8),/destination post is no longer available/);
  await assert.rejects(swap(manager,first,3,story,11),/destination post is no longer available/);
  await assert.rejects(swap(manager,first,3,post,10),/Posted content is locked/);
  await assert.rejects(swap(manager,first,3,second,1),/changed/);
  await assert.rejects(swap(manager,first,3,first,3),/two different Instagram posts/);
  assert.deepEqual(await feed(),before);
  await swap(manager,first,3,second,3);
  const after=await feed();
  assert.deepEqual(after.map(row=>row.id),swapped(before,first,second));
  assert.deepEqual(after.filter(row=>![first,second].includes(row.id)),before.filter(row=>![first,second].includes(row.id)));
  assert.deepEqual(after.find(row=>row.id===first),
    {id:first,planned_on:'2026-12-15',status:'draft',version:4,creative_revision:2,artwork:swapArt});
  assert.deepEqual(after.find(row=>row.id===second),
    {id:second,planned_on:'2026-12-24',status:'draft',version:4,creative_revision:2,artwork:null});
  const swapAudit=()=>as(author,`select post_id,creative_revision,created_by,body from studio_feedback
    where post_id in ($1,$2,$3) and action='rescheduled' order by post_id`,[first,second,sameDay]);
  const auditRows=[
    {post_id:first,creative_revision:2,created_by:manager,body:'2026-12-24 to 2026-12-15'},
    {post_id:second,creative_revision:2,created_by:manager,body:'2026-12-15 to 2026-12-24'},
  ];
  assert.deepEqual(await swapAudit(),auditRows);
  await step(author,first,4,'submit_review');
  await step(manager,first,5,'approve_internal');
  await step(author,sameDay,1,'submit_review');
  await step(manager,sameDay,2,'approve_internal');
  const sameDayBefore=await feed();
  await swap(author,first,6,sameDay,3);
  const sameDayAfter=await feed();
  assert.deepEqual(sameDayAfter.map(row=>row.id),swapped(sameDayBefore,first,sameDay));
  for(const row of sameDayAfter) {
    const original=sameDayBefore.find(item=>item.id===row.id);
    assert.deepEqual(row,{...original,version:original.version+Number([first,sameDay].includes(row.id))});
  }
  assert.deepEqual(await swapAudit(),auditRows);
  const [{can_swap}]=await db.query(
    "select has_function_privilege('anon','public.swap_studio_feed_posts(uuid,uuid,integer,uuid,integer)','execute') can_swap"
  ).then(result=>result.rows);
  assert.equal(can_swap,false);

  const formatsMigration=await source('migrations/20261126_studio_feed_formats.sql');
  await db.exec(formatsMigration);await db.exec(formatsMigration);
  const [reel,carousel]=[56,57].map(id);
  const saveFormat=(postId,kind,date)=>as(author,'select save_studio_post($1,$2,0,$3,$4,$5,$6,null)',
    [brand,postId,'Format draft',kind,date,'Sample caption']);
  await saveFormat(reel,'reel','2026-12-29');
  await saveFormat(carousel,'carousel','2026-12-30');
  await assert.rejects(saveFormat(id(58),'unsupported','2026-12-28'),/studio_posts_kind_check/);
  await swap(author,reel,1,carousel,1);
  assert.deepEqual(await as(author,'select kind,planned_on::text from studio_posts where id=any($1::uuid[]) order by id',[[reel,carousel,story]]),[
    {kind:'story',planned_on:'2026-12-03'},
    {kind:'reel',planned_on:'2026-12-30'},
    {kind:'carousel',planned_on:'2026-12-29'},
  ]);

  const [{updated_at}]=await db.query('select updated_at from profiles where id=$1',[manager]).then(result=>result.rows);
  await as(admin,'select remove_workspace_account($1,$2)',[manager,updated_at]);
  assert.deepEqual((await db.query('select owner_id from client_onboardings')).rows,[{owner_id:manager}]);
  assert.deepEqual(await posts(manager),[]);
 } finally {await db.close();}
});
