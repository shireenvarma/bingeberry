import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {JSDOM} from 'jsdom';
import {createIdeaStation} from '../features/clients/ideas/controller.js';
import {createIdeaRepository} from '../features/clients/ideas/repository.js';

const id=n=>`10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [admin,manager,author,teammate,outsider,contact,brand,other,idea]=[1,2,3,4,5,6,10,11,20].map(id);
const workspace='b1000000-0000-4000-8000-000000000001';
const read=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');

test('Idea Station enforces client access and preserves authorship with revision-checked writes',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema cron;create table cron.job(jobname text);
   create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1);return 1;end$$;`);
  await db.exec((await read('schema.sql')).replace(/^create extension.*;$/gm,''));
  for(const [index,user] of [admin,manager,author,teammate,outsider,contact].entries())await db.query('insert into auth.users(id,email) values($1,$2)',[user,`idea${index}@test.example`]);
  await db.exec(`update profiles set role='manager' where id='${manager}';
   insert into clients(id,name) values('${brand}','First brand'),('${other}','Second brand');
   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,anon,service_role;
   grant execute on all functions in schema public,auth to authenticated,anon,service_role;`);
  for(const migration of ['20261113_reliability','20261123_client_onboarding','20261123_client_portal','20261123_idea_station','20261123_idea_station'])await db.exec(await read(`migrations/${migration}.sql`));
  await db.exec(`update profiles set role='client' where id='${contact}';
   insert into client_portal_access values('${workspace}','${brand}','${contact}');
   insert into client_assignments(user_id,client_id) values('${manager}','${brand}'),('${author}','${brand}'),('${teammate}','${brand}');`);
  const as=async(user,sql,args=[])=>{
   await db.exec(`set role authenticated;set request.jwt.claim.sub='${user}';`);
   try{return await db.query(sql,args);}finally{await db.exec('reset role;reset request.jwt.claim.sub;');}
  };
  const save=(user,client,item,revision,url='https://pin.it/example',title='Campaign hook')=>
   as(user,'select save_content_idea($1,$2,$3,$4,$5,$6)',[client,item,revision,title,'Draft notes',url]);
  const remove=(user,client,revision)=>as(user,'select delete_content_idea($1,$2,$3)',[client,idea,revision]);
  await save(author,brand,idea,0);
  await save(admin,other,id(21),0,'','Second brand idea');
  const list=async user=>(await as(user,'select title,created_by,revision from content_items order by title')).rows;
  assert.equal((await list(admin)).length,2);
  assert.deepEqual(await list(teammate),[{title:'Campaign hook',created_by:author,revision:1}]);
  assert.deepEqual(await list(outsider),[]);assert.deepEqual(await list(contact),[]);
  assert.deepEqual((await as(contact,'select id from client_portal_publications')).rows,[]);
  await assert.rejects(save(contact,brand,id(22),0),/do not have access/);
  await assert.rejects(save(author,other,id(22),0),/do not have access/);
  await assert.rejects(save(teammate,brand,idea,1),/Only the author/);
  await assert.rejects(remove(teammate,brand,1),/Only the author/);
  await assert.rejects(save(admin,other,idea,1),/not found/);
  await assert.rejects(save(author,brand,id(22),0,'javascript:alert(1)'),/valid http or https/);
  await assert.rejects(save(author,brand,id(22),0,'https://login:pass@example.com'),/without credentials/);
  await assert.rejects(save(author,brand,id(22),0,'','\t \n'),/Enter a title/);
  await assert.rejects(as(admin,`update content_items set title='bypass'`),/permission denied/);
  await save(manager,brand,idea,1,'','Changed hook');
  assert.deepEqual(await list(author),[{title:'Changed hook',created_by:author,revision:2}]);
  await assert.rejects(save(author,brand,idea,1),/idea changed/);
  await assert.rejects(remove(author,brand,1),/idea changed/);
  await remove(author,brand,2);
  assert.deepEqual(await list(teammate),[]);assert.equal((await list(admin)).length,1);
  assert.equal((await db.query('select count(*)::int n from tasks')).rows[0].n,0);

  const original='https://pin.it/legacy?ids=one,two';
  const second='https://www.pinterest.com/pin/123';
  await save(author,brand,idea,0,original);
  const referencesMigration=await read('migrations/20261123_idea_station_references.sql');
  await db.exec(referencesMigration);await db.exec(referencesMigration);
  const refs=async()=>(await as(author,'select reference_urls,reference_url,revision from content_items where id=$1',[idea])).rows[0];
  const saveRefs=(user,revision,links)=>as(user,'select save_content_idea_with_references($1,$2,$3,$4,$5,$6)',[brand,idea,revision,'Campaign hook','Draft notes',links]);
  assert.deepEqual(await refs(),{reference_urls:[original],reference_url:original,revision:1});
  await assert.rejects(saveRefs(contact,1,[second]),/do not have access/);
  await assert.rejects(saveRefs(teammate,1,[second]),/Only the author/);
  await saveRefs(author,1,[original,` ${second} `]);
  const teammateRefs=await as(teammate,'select reference_urls from content_items where id=$1',[idea]);
  assert.deepEqual(teammateRefs.rows,[{reference_urls:[original,second]}]);
  await assert.rejects(saveRefs(author,2,[original,'javascript:alert(1)']),/valid http or https/);
  await assert.rejects(saveRefs(author,2,Array(11).fill(second)),/up to 10/);
  await assert.rejects(saveRefs(author,1,[second]),/idea changed/);
  assert.deepEqual(await refs(),{reference_urls:[original,second],reference_url:original,revision:2});
  await db.exec(referencesMigration);
  await save(author,brand,idea,2,original,'Legacy title edit');
  assert.deepEqual(await refs(),{reference_urls:[original,second],reference_url:original,revision:3});
  await saveRefs(author,3,[]);
  assert.deepEqual(await refs(),{reference_urls:[],reference_url:'',revision:4});
 } finally {await db.close();}
});

const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('capture requires only a hook, retains a failed draft and safely displays references',async()=>{
 const dom=new JSDOM('<div id="ideas"></div>');const root=dom.window.document.getElementById('ideas');
 const store=[];let fail=true;let calls=0;
 const station=createIdeaStation({root,repository:{list:async()=>store,
   save:async(client,owner,draft)=>{calls++;if(fail)throw new Error('Try again');store.splice(0,1,{...draft,revision:draft.revision+1,created_by:owner});},
   remove:async()=>store.pop()},getContext:()=>({userId:author,clients:[{id:brand,name:'Brand'},{id:other,name:'Other'}],canManage:()=>false}),
   confirmDiscard:()=>false,confirmDelete:()=>true});
 const field=name=>root.querySelector(`[name="${name}"]`);
 const input=(name,value)=>{field(name).value=value;field(name).dispatchEvent(new dom.window.Event('input',{bubbles:true}));};
 const submit=()=>root.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
 station.show(brand);await tick();assert.match(root.textContent,/No ideas yet/);
 input('title','<img src=x onerror=alert(1)>');submit();await tick();
 assert.match(root.textContent,/Try again/);assert.equal(field('title').value,'<img src=x onerror=alert(1)>');
 const picker=root.querySelector('[data-idea-client]');picker.value=other;picker.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(picker.value,brand);assert.equal(station.canLeave(),false);
 fail=false;submit();await tick();assert.equal(calls,2);assert.equal(field('title').value,'');assert.equal(root.querySelector('img'),null);
 assert.match(root.querySelector('.idea-card h4').textContent,/<img src=x/);
 root.querySelector('[data-idea-edit]').click();
 assert.match(root.querySelector(`#${field('reference_input').getAttribute('aria-describedby')}`).textContent,/Separate links with commas/);
 input('reference_input','https://pin.it/launch, not a link');submit();assert.match(root.textContent,/Reference link 2 is invalid/);assert.equal(calls,2);
 input('reference_input','https://pin.it/launch, https://www.pinterest.com/pin/123,');submit();await tick();
 const links=[...root.querySelectorAll('.idea-reference')];
 assert.deepEqual(links.map(link=>link.href),['https://pin.it/launch','https://www.pinterest.com/pin/123']);
 assert.ok(links.every(link=>link.rel==='noopener noreferrer'));
 root.querySelector('[data-idea-edit]').click();assert.equal(field('reference_input').value,'https://pin.it/launch, https://www.pinterest.com/pin/123');
 station.dispose();assert.equal(root.textContent,'');dom.window.close();
});

test('a missing Idea Station migration has a useful error instead of a blank page',async()=>{
 let code='PGRST205';
 const query={select:()=>query,eq:()=>query,order:()=>query,range:async()=>({error:{code}})};
 const repository=createIdeaRepository({from:()=>query},async()=>({user:{id:author}}));
 await assert.rejects(repository.list(brand,author,0),/Apply 20261123_idea_station.sql/);
 code='42703';await assert.rejects(repository.list(brand,author,0),/Apply 20261123_idea_station_references.sql/);
 await assert.rejects(repository.list(brand,manager,0),/Your account changed/);
});

test('Idea Station exports are compatible with projects without the legacy planning field',async()=>{
 const fields=[];
 const content={select:columns=>{fields.push(columns);return content;},eq:()=>content,order:()=>content,
  range:async()=>fields.at(-1).includes('scheduled_on')
    ?{error:{code:'42703',message:'column content_items.scheduled_on does not exist'}}:{data:[{id:idea}]}};
 const profile={select:()=>profile,eq:()=>profile,maybeSingle:async()=>({data:{role:'admin',approved:true}})};
 const repository=createIdeaRepository({from:table=>table==='profiles'?profile:content},async()=>({user:{id:admin}}));
 assert.deepEqual(await repository.list(brand,admin,0),[{id:idea}]);
 assert.deepEqual(await repository.listForExport(admin),[{id:idea}]);
 assert.deepEqual(fields.map(field=>field.includes('scheduled_on')),[false,true,false]);
});

test('the admin export reads all pages and rechecks approval before returning the data',async()=>{
 const data=Array.from({length:501},(_,index)=>({id:String(index),client_id:index%2?'first':'second'}));
 const calls=[];let profile={role:'admin',approved:true},revokeOnRead=false,checks=0;
 const profileQuery={select:()=>profileQuery,eq:()=>profileQuery,maybeSingle:async()=>{checks++;return {data:profile};}};
 const contentQuery={select:()=>contentQuery,order:column=>{assert.equal(column,'id');return contentQuery;},
   range:async(from,to)=>{calls.push([from,to]);if(revokeOnRead)profile={role:'team',approved:true};return {data:data.slice(from,to+1)};}};
 const repository=createIdeaRepository({from:table=>table==='profiles'?profileQuery:contentQuery},async()=>({user:{id:admin}}));
 assert.deepEqual(await repository.listForExport(admin),data);
 assert.deepEqual(calls,[[0,499],[500,999]]);assert.equal(checks,2);
 revokeOnRead=true;await assert.rejects(repository.listForExport(admin),/Only approved admins/);
 const previous=calls.length;await assert.rejects(repository.listForExport(admin),/Only approved admins/);assert.equal(calls.length,previous);
});
