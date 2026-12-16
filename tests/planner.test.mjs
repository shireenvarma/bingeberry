import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {googleMeetUrl,isPlannerDate,plannerWindow,projectCalendarTasks,projectRecurring,shiftPlannerWindow} from '../features/planner/model.js';
import {calendarColor,calendarHolidays} from '../features/planner/calendar-options.js';
import {parseGuestEmails} from '../features/planner/guest-invitations.js';
import {plannerSurface} from '../features/planner/view.js';

test('meeting links are limited to Google Meet join URLs and discard tracking parameters',()=>{
  assert.equal(googleMeetUrl(' https://meet.google.com/ABC-defg-hij?hs=122#test '),'https://meet.google.com/abc-defg-hij');
  assert.equal(googleMeetUrl(''),'');
  for(const value of ['https://meet.google.com.example.com/abc-defg-hij','http://meet.google.com/abc-defg-hij',
    'https://meet.google.com/lookup/agency','https://meet.google.com@other.example/abc-defg-hij']) {
    assert.throws(()=>googleMeetUrl(value),/valid Google Meet link/);
  }
});
test('guest emails are normalized, deduplicated, validated and bounded',()=>{
  assert.deepEqual(parseGuestEmails(' CLIENT@example.com, client@example.com\nteam+event@example.org '),
    ['client@example.com','team+event@example.org']);
  assert.throws(()=>parseGuestEmails('invite@example.com, broken'),/valid email/);
  assert.throws(()=>parseGuestEmails('a@example.com,b@example.com',{limit:1}),/up to 1/);
  assert.deepEqual(parseGuestEmails('old-contact, new@example.com',{skipInvalid:true}),['new@example.com']);
});

test('planner windows follow Monday weeks, handle year boundaries and use date-only arithmetic',()=>{
  assert.equal(isPlannerDate('2026-02-29'),false);
  assert.equal(isPlannerDate('2028-02-29'),true);
  const month=plannerWindow('2026-12-31','month');
  assert.equal(month.first,'2026-11-30');
  assert.equal(month.last,'2027-01-03');
  assert.equal(month.days.length,35);
  assert.equal(plannerWindow('2026-12-31','week').first,'2026-12-28');
  assert.deepEqual(plannerWindow('2026-12-31','three').days,['2026-12-31','2027-01-01','2027-01-02']);
  assert.deepEqual(plannerWindow('2026-12-31','day').days,['2026-12-31']);
  assert.equal(shiftPlannerWindow('2026-12-31','month',1),'2027-01-01');
});

test('checked reminders stay visible and reversible without adding to the pending count',()=>{
  const date='2026-12-07';
  const reminder={id:'done',title:'Print the brief',kind:'reminder',date,assignees:['me'],checked:true};
  const meeting={id:'meeting',title:'Kickoff',kind:'meeting',date,assignees:['me']};
  const state={date,view:'month',kind:'all',client:'brand',holidays:'none'};
  const render=entries=>plannerSurface({ctx:{actor:'me',admin:false},state,window:plannerWindow(date,state.view),
    today:date,entries,locked:true});
  const html=render([reminder,meeting]);
  assert.match(html,/calendar-reminder-card" data-checked/);
  assert.match(html,/aria-label="Complete reminder: Print the brief" checked/);
  assert.match(html,/Reminder: Print the brief, Done/);
  assert.match(html,/aria-label="1 pending, 1 done on /);
  assert.ok(html.indexOf('Meeting: Kickoff')<html.indexOf('Reminder: Print the brief, Done'));
  assert.match(render([reminder]),/aria-label="0 pending, 1 done on [^"]+">Done<\/button>/);
  assert.match(render([{...reminder,checked:false}]),/aria-label="1 pending on /);
});

test('Tasks and Studio project the same work item with assignment, date and brand boundaries',()=>{
  const task=(id,clients,assignees,date='2026-12-07')=>({id,title:id,date,clients,assignees});
  const rows=[task('mine',['a','b'],['me']),task('theirs',['a'],['other']),
    task('personal',[],['me']),task('old',['a'],['me'],'2026-11-01')];
  const state={actor:'me',admin:false,first:'2026-12-01',last:'2026-12-31'};
  const ids=entries=>entries.map(({id})=>id);
  assert.deepEqual(ids(projectCalendarTasks(rows,state)),['mine','personal']);
  assert.deepEqual(ids(projectCalendarTasks(rows,{...state,client:'b'})),['mine']);
  assert.deepEqual(ids(projectCalendarTasks(rows,{...state,client:'personal'})),['personal']);
  assert.deepEqual(ids(projectCalendarTasks(rows,{...state,admin:true,client:'a'})),['mine','theirs']);
});

test('holiday layers and colors stay separate from work; monthly previews clamp dates and deduplicate real or expired tasks',()=>{
  assert.equal(calendarHolidays('2027-01-26')[0].name,'Republic Day');
  assert.equal(calendarHolidays('2026-12-10')[0].name,'Human Rights Day');
  assert.equal(calendarHolidays('2026-12-10','india').length,0);
  assert.equal(calendarHolidays('2027-01-26','none').length,0);
  assert.equal(calendarColor('sky'),'sky');
  assert.equal(calendarColor('url(https://example.com)'),'');
  const t={id:'m',name:'Month end',anchorDate:'2026-12-31',repeatType:'monthly',clientIds:['brand'],assignedIds:['me'],calendarColor:'sage'};
  const scope={actor:'me',client:'brand',first:'2027-01-25',last:'2027-03-03',today:'2026-12-07'};
  assert.deepEqual(projectRecurring([t],[],scope).map(r=>[r.date,r.calendarColor]),[['2027-01-31','sage'],['2027-02-28','sage']]);
  assert.deepEqual(projectRecurring([t],[{recurringTemplateId:'m',date:'2027-01-31'}],
    {...scope,saved:[{template_id:'m',due_date:'2027-02-28'}]}),[]);
  assert.deepEqual(projectRecurring([t],[],{...scope,actor:'other'}),[]);
});

test('planner storage restricts reads and writes, preserves rows on failed updates, and prevents stale changes',async()=>{
  const db=new PGlite();
  const admin='10000000-0000-0000-0000-000000000001';
  const staff='10000000-0000-0000-0000-000000000002';
  const outsider='10000000-0000-0000-0000-000000000003';
  const unknown='10000000-0000-0000-0000-000000000099';
  const brand='20000000-0000-0000-0000-000000000001';
  const item='30000000-0000-0000-0000-000000000001';
  const personal='30000000-0000-0000-0000-000000000002';
  const entry={client_id:brand,scheduled_on:'2026-12-07',kind:'social',format:'reel',title:'Opening shoot',assigned_ids:[staff]};
  async function as(actor,sql,params=[]) {
    await db.exec('set role authenticated');
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
      return (await db.query(sql,params)).rows;
    } finally { await db.exec('reset role;reset request.jwt.claim.sub'); }
  }
  const save=(actor,id,version,values)=>as(actor,'select save_planner_entry($1,$2,$3)',[id,version,JSON.stringify(values)]);
  try {
    await db.exec(`create role authenticated;create role anon;create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table profiles(id uuid primary key,role text,approved boolean);
      create table clients(id uuid primary key);
      create table client_assignments(user_id uuid,client_id uuid);
      create function public.is_admin(uid uuid default auth.uid()) returns boolean security definer language sql stable as
      $$select exists(select 1 from profiles where id=uid and role='admin' and approved)$$;
      create function public.is_manager(uid uuid default auth.uid()) returns boolean security definer language sql stable as
      $$select exists(select 1 from profiles where id=uid and role='manager' and approved)$$;
      create function public.is_member() returns boolean security definer language sql stable as
      $$select exists(select 1 from profiles where id=auth.uid() and role in ('admin','manager','team') and approved)$$;
      grant usage on schema auth to authenticated;
      grant select on client_assignments to authenticated;
      insert into profiles values ('${admin}','admin',true),('${staff}','team',true),('${outsider}','team',true);
      insert into clients values ('${brand}');
      insert into client_assignments values ('${staff}','${brand}');`);
    const sql=await readFile(new URL('../supabase/migrations/20261207_work_planner.sql',import.meta.url),'utf8');
    await db.exec(sql);await db.exec(sql);
    await save(admin,item,null,entry);
    await save(admin,personal,null,{...entry,client_id:null,kind:'meeting',format:null,assigned_ids:[admin]});
    const read='select id,title,version from planner_entries order by id';
    assert.equal((await as(admin,read)).length,2);
    assert.deepEqual(await as(staff,read),[{id:item,title:'Opening shoot',version:1}]);
    assert.deepEqual(await as(outsider,read),[]);
    await assert.rejects(save(outsider,item,1,entry),/Brand access required/);
    await assert.rejects(save(staff,item,1,entry),/cannot edit/);
    await assert.rejects(save(admin,item,1,{...entry,title:'Invalid',assigned_ids:[unknown]}),/active staff/);
    await assert.rejects(save(admin,item,1,{...entry,title:'Invalid',format:'story'}),/planner_entry_format/);
    assert.deepEqual(await as(staff,read),[{id:item,title:'Opening shoot',version:1}]);
    await save(admin,item,1,{...entry,title:'Rescheduled'});
    await assert.rejects(save(admin,item,1,entry),/Entry changed/);
    await assert.rejects(as(staff,'delete from planner_entries where id=$1',[item]),/permission denied/);
    await assert.rejects(as(staff,'select delete_planner_entry($1,$2)',[item,2]),/not editable/);
    await save(admin,item,2,{...entry,assigned_ids:[outsider]});
    assert.deepEqual(await as(staff,read),[]);
    assert.deepEqual(await as(outsider,read),[{id:item,title:'Opening shoot',version:3}]);
    await as(admin,'select delete_planner_entry($1,$2)',[item,3]);
    assert.deepEqual(await as(staff,read),[]);
  } finally {await db.close();}
});
