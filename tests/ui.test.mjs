import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import * as utils from '../app-utils.js';
import { taskBriefContent, escapeTaskText } from '../task-content.js';
import { renderTaskFilters } from '../task-filters.js';
import { attachTaskDragAndDrop } from '../task-dnd.js';
import { createTaskDetails } from '../task-details.js';
import { renderTaskBoard, BOARD_STATUSES } from '../task-board.js';
import { createMobileNavigation } from '../mobile-navigation.js';
import { createWorkspaceNavigation } from '../navigation/workspace-navigation.js';
import { createWorkspaceHistory, createWorkspaceLocation } from '../navigation/workspace-location.js';
import { createClientFinanceEditor } from '../features/finance/client-finances.js';
import { createPlanner } from '../features/planner/controller.js';
import { createPlannerRepository } from '../features/planner/repository.js';
import { createDeliverableDrawer } from '../features/studio/deliverable-drawer.js';
import { BRIEF_FEED_ORDER, FEED_FORMATS } from '../features/studio/model.js';
import { createReminderList } from '../features/planner/reminders.js';
import { mountTaskPicker, renderTaskColors } from '../features/tasks/task-form.js';
import { calendarColor } from '../features/planner/calendar-options.js';
import { addSavedGuest, getWorkGuests, guestFields, hasGuests, parseGuestEmails, readGuestFields, showGuestContacts } from '../features/planner/guest-invitations.js';
import { matchesTaskView, overviewTaskGroups, TASK_VIEWS } from '../navigation/task-views.js';
import { createIdeaStation } from '../features/clients/ideas/controller.js';
import { createIdeaRepository } from '../features/clients/ideas/repository.js';
import { createStudio } from '../features/studio/controller.js';
import { createStudioRepository } from '../features/studio/repository.js';
import { bindTheme } from '../navigation/theme.js';
import {canReviewLogin,createPeopleDirectory} from '../features/access/directory.js';
import {loadAccountProfiles,removeWorkspaceAccount} from '../features/access/repository.js';
import { resolveRequestPath } from '../scripts/serve-local.mjs';

const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/bootstrap\(\);\s*$/,'');
function app(authClient = null) {
 const dom=new JSDOM(html,{url:'https://example.com/bingeberry/'});
 const context={...utils,window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,
  BINGEBERRY_CONFIG:authClient ? {supabaseUrl:'https://example.supabase.co',supabaseAnonKey:'test'} : {},createClient:()=>authClient,
  taskBriefContent,escapeTaskText,renderTaskFilters,attachTaskDragAndDrop,createTaskDetails,renderTaskBoard,BOARD_STATUSES,createMobileNavigation,
  createWorkspaceNavigation,createWorkspaceHistory,createWorkspaceLocation,matchesTaskView,overviewTaskGroups,TASK_VIEWS,createIdeaStation,createIdeaRepository,createStudio,createStudioRepository,bindTheme,createClientFinanceEditor,createPlanner,createPlannerRepository,
  canReviewLogin,createPeopleDirectory,loadAccountProfiles,removeWorkspaceAccount,createDeliverableDrawer,BRIEF_FEED_ORDER,FEED_FORMATS,createReminderList,calendarColor,mountTaskPicker,renderTaskColors,
  addSavedGuest,getWorkGuests,guestFields,hasGuests,parseGuestEmails,readGuestFields,showGuestContacts,
  crypto:globalThis.crypto,URL:globalThis.URL,URLSearchParams,Blob,console:{...console,error:()=>{}},structuredClone,
  setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{},confirm:()=>true};
 vm.createContext(context);vm.runInContext(source,context);
 vm.runInContext(`CURRENT_USER={id:'user',name:'Admin',role:'admin',clients:['brand'],approved:true};
 DB.users=[CURRENT_USER]; DB.clients=[{id:'brand',name:'Brand',type:'Personal',color:'#abcdef',paperFee:0,actualFee:0,timeline:[]}];`,context);
 return {dom,context,run:code=>vm.runInContext(code,context)};
}

test('legacy client login is blocked before workspace reads and clears previously rendered agency data',async()=>{
 const {dom,context,run}=app();
 run(`DB.tasks=[{id:'secret-task',name:'Private agency task',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1}];showPage('tasks');
 openTaskDetails('secret-task');editUser('user');showToast('Secret task information');
 ensureProfile=async()=>({id:'external',full_name:'Client Contact',role:'client',approved:true});
 let requestedWorkspace=false;loadWorkspace=async()=>{requestedWorkspace=true;};`);
 await context.hydrateFromSession({id:'external'});
 assert.equal(run('requestedWorkspace'),false);
 assert.equal(dom.window.document.getElementById('client-portal'),null);
 assert.match(dom.window.document.getElementById('auth-err').textContent,/Client sign-in is disabled/);
 assert.equal(dom.window.document.getElementById('app').classList.contains('active'),false);
 assert.doesNotMatch(dom.window.document.body.textContent,/Private agency task/);
 assert.equal(run('DB.tasks.length'),0);assert.equal(context.showPage('tasks'),false);
 assert.equal(run('canCreateTask()'),false);assert.equal(run('canViewGoals()'),false);
 assert.equal(run('CURRENT_USER'),null);dom.window.close();
});

test('signing out from Idea Station and signing back in as a teammate resets routes, filters and the old draft',async()=>{
 const {dom,context,run}=app();const doc=dom.window.document;
 context.createIdeaRepository=()=>({list:async()=>[]});
 run(`showPage('client-ideas');activeFilters.client='brand';activeTaskView='overdue';byId('main-content').scrollTop=100;`);
 await new Promise(resolve=>setImmediate(resolve));
 const title=doc.querySelector('#idea-station-root [name="title"]');title.value='Private unsaved hook';
 title.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 run(`showAuthScreen();ensureProfile=async()=>({role:'team',approved:true});
 loadWorkspace=async()=>{DB.users=[{id:'second',name:'Second user',role:'team',clients:[],color:'#abcdef',approved:true}];};`);
 await context.hydrateFromSession({id:'second'});
 assert.equal(doc.querySelector('#app .page.active').id,'page-tasks');
 assert.equal(doc.getElementById('tasks-mine').getAttribute('aria-pressed'),'true');
 assert.equal(run('activeFilters.client'),'All');assert.equal(run('activeTaskView'),'all');
 assert.equal(doc.getElementById('main-content').scrollTop,0);
 assert.equal(doc.querySelector('#idea-station-root [name="title"]'),null);
 assert.equal(context.showPage('clients'),true);
 dom.window.close();
});

test('an account change while in Studio opens the new admin on the dashboard',async()=>{
 const {dom,context,run}=app();const doc=dom.window.document;
 context.createStudioRepository=()=>({list:async()=>({rows:[],images:{}})});
 run(`showPage('studio');ensureProfile=async()=>({role:'admin',approved:true});
 loadWorkspace=async()=>{DB.users=[{id:'second',name:'Second admin',role:'admin',clients:[],color:'#abcdef',approved:true}];};`);
 await context.hydrateFromSession({id:'second'});
 assert.equal(doc.querySelector('#app .page.active').id,'page-dashboard');
 assert.equal(context.showPage('clients'),true);
 dom.window.close();
});

test('a teammate resumes their saved task view; unavailable or invalid tab storage is harmless',()=>{
 const {dom,run}=app();const doc=dom.window.document,storage=dom.window.sessionStorage;
 const location=createWorkspaceLocation(()=>storage);
 run("CURRENT_USER.role='team';openTaskView('week');");
 assert.deepEqual(location.read('user'),{page:'tasks',taskView:'week'});
 assert.equal(location.read('another-account'),null);
 run("clearInternalWorkspace();initApp();");
 assert.equal(doc.querySelector('#app .page.active').id,'page-tasks');
 assert.equal(doc.querySelector('[data-page="tasks"]').getAttribute('aria-current'),'page');
 assert.equal(doc.getElementById('task-scope').value,'week');
 location.save('user',{page:'month'});
 run('initApp()');
 assert.equal(doc.querySelector('#app .page.active').id,'page-tasks');
 assert.equal(doc.getElementById('task-scope').value,'month');
 location.save('user',{page:'client-portal'});
 run('initApp()');
 assert.equal(doc.querySelector('#app .page.active').id,'page-tasks');
 storage.setItem(storage.key(0),'not json');
 assert.equal(location.read('user'),null);
 Object.defineProperty(dom.window,'sessionStorage',{get(){throw new Error('Storage blocked');}});
 run("initApp();showPage('settings')");
 assert.equal(doc.querySelector('#app .page.active').id,'page-settings');
 dom.window.close();
});

test('client details omit finances; only an admin can open Business Goals and edit the amounts',()=>{
 const {dom,run}=app();const doc=dom.window.document;
 run("financeEntries.set('brand',{fee:81000,paper_fee:79000,actual_fee:77000});showPage('clients');editClient('brand')");
 assert.doesNotMatch(doc.querySelector('#clients-grid').textContent,/revenue|79,000/i);
 assert.equal(doc.querySelector('#client-modal input[type=number]#c-fee'),null);
 run("closeModal('client-modal');showPage('goals');openClientFinances()");
 assert.equal(doc.getElementById('finance-fee').value,'81000');
 assert.equal(doc.getElementById('nav-goals-item').hidden,false);
 run("CURRENT_USER.role='manager';CURRENT_USER.permissions={viewGoals:true};renderAll();showPage('goals');openClientFinances()");
 assert.equal(doc.getElementById('nav-goals-item').hidden,true);
 assert.equal(doc.querySelector('#app .page.active').id,'page-dashboard');
 assert.equal(doc.getElementById('finance-fee').value,'');
 assert.equal(doc.getElementById('client-finance-modal').classList.contains('open'),false);
 dom.window.close();
});

test('restoring Studio validates the saved brand, month and review permission',async()=>{
 const {dom,context,run}=app();const doc=dom.window.document;
 const location=createWorkspaceLocation(()=>dom.window.sessionStorage);
 const reads=[];
 context.createStudioRepository=()=>({list:async(client,actor,range,view)=>{
  reads.push([client,actor,range.first,view]);return {rows:[],images:{}};
 }});
 location.save('user',{page:'studio',studio:{clientId:'removed-brand',month:'2026-14',view:'review'},work:{page:'goals'}});
 run("CURRENT_USER.role='team';bindBaseEvents();initApp();");
 await new Promise(resolve=>setImmediate(resolve));
 const monday=new Date(run('todayStr')+'T12:00:00Z');
 monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
 assert.deepEqual(reads,[['brand','user',monday.toISOString().slice(0,10),'calendar']]);
 assert.equal(doc.querySelector('#app .page.active').id,'page-studio');
 assert.equal(doc.querySelector('[data-studio-view="review"]'),null);
 assert.equal(location.read('user').studio.clientId,'brand');
 doc.querySelector('[data-workspace-area="work"]').click();
 assert.equal(doc.querySelector('#app .page.active').id,'page-tasks');
 dom.window.close();
});

test('changing the Idea Station brand updates the page that will be restored',async()=>{
 const {dom,context,run}=app();const doc=dom.window.document;
 context.createIdeaRepository=()=>({list:async()=>[]});
 run("DB.clients.push({...DB.clients[0],id:'other',name:'Other brand'});showPage('client-ideas');");
 const select=doc.querySelector('[data-idea-client]');
 select.value='other';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 run('clearInternalWorkspace();');
 run("DB.users=[CURRENT_USER];DB.clients=[{id:'brand',name:'Brand'},{id:'other',name:'Other brand'}];initApp();");
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(doc.querySelector('#app .page.active').id,'page-client-ideas');
 assert.equal(doc.querySelector('[data-idea-client]').value,'other');
 dom.window.close();
});

test('Studio keeps the selected brand, preserves the active month on render, and returns to the last Work page',async()=>{
 const {dom,context,run}=app();const doc=dom.window.document;
 context.createIdeaRepository=()=>({list:async()=>[]});
 const reads=[];
 context.createStudioRepository=()=>({list:async(client,actor,range)=>{reads.push([client,actor,range.first]);return {rows:[],images:{}};}});
 run(`bindBaseEvents();DB.clients.push({...DB.clients[0],id:'other',name:'Other brand'});showPage('clients');showPage('studio',{clientId:'other'});`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(doc.querySelector('#app .page.active').id,'page-studio');
 assert.equal(doc.getElementById('app').dataset.area,'studio');
 assert.equal(doc.getElementById('topbar-month'),null);
 assert.equal(doc.querySelector('[data-studio-client]').value,'other');
 doc.querySelector('[data-studio-action="next"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 const month=doc.querySelector('.studio-surface h2').textContent;
 run('renderAll()');assert.equal(doc.querySelector('.studio-surface h2').textContent,month);
 assert.equal(reads.length,2);assert.notEqual(reads[0][2],reads[1][2]);
 doc.querySelector('[data-workspace-area="work"]').click();
 assert.equal(doc.querySelector('#app .page.active').id,'page-clients');
 assert.equal(doc.getElementById('topbar-month'),null);
 run(`showAuthScreen();`);
 assert.equal(doc.getElementById('studio-root').textContent,'');
 assert.equal(run('studio'),null);dom.window.close();
});

test('the legacy checklist moves across months without changing the current task month',()=>{
 const {dom,run}=app();const doc=dom.window.document;
 run("showPage('monthly');");
 const title=doc.getElementById('monthly-checklist-title');
 const original=title.textContent,originalKey=run("checklistKey('Brand',0)");
 run('changeChecklistMonth(-1)');
 assert.notEqual(title.textContent,original);
 assert.notEqual(run("checklistKey('Brand',0)"),originalKey);
 run("showPage('month');");
 assert.equal(doc.getElementById('month-page-title').textContent,'This Month · '+run('monthLabel(TODAY)'));
 run("showPage('monthly');");
 run('changeChecklistMonth(1)');
 assert.equal(title.textContent,original);
 assert.equal(run("checklistKey('Brand',0)"),originalKey);
 dom.window.close();
});

test('the client deletion confirmation mentions ideas and can be cancelled before any request',async()=>{
 const {dom,context}=app();let warning;
 context.confirm=text=>{warning=text;return false;};
 await context.deleteClient('brand');assert.match(warning,/Idea Station drafts and references.*will be deleted/);
 assert.match(warning,/shared with other clients stays linked/);
 assert.match(warning,/Work export does not back up Studio/);
 dom.window.close();
});

test('the partial Work export includes ideas, discloses exclusions and aborts on failures or account changes',async()=>{
 const {dom,context,run}=app();const doc=dom.window.document;
 const downloads=[];const messages=[];let requests=0,blob,finish;
 const idea={id:'a',client_id:'brand',title:'Campaign hook',reference_urls:['https://pin.it/abc','https://pin.it/xyz']};
 context.URL={createObjectURL:value=>{blob=value;return 'blob:test';},revokeObjectURL:()=>{}};
 dom.window.HTMLAnchorElement.prototype.click=function(){downloads.push(this.download);};
 context.createIdeaRepository=()=>({listForExport:async actor=>{requests++;assert.equal(actor,'user');return [idea];}});
 context.recordMessage=(...args)=>messages.push(args);run('showToast=recordMessage;');
 assert.equal(doc.getElementById('export-workspace').textContent,'Export Work data (JSON)');
 assert.match(doc.getElementById('work-export-note').textContent,/Excludes Studio.*not a full backup/);
 assert.equal(doc.querySelector('[onclick="resetData()"]'),null);
 assert.equal(dom.window.resetData,undefined);
 await context.exportData();assert.equal(downloads[0],'bingeberry-work-export.json');
 const payload=JSON.parse(await blob.text());assert.deepEqual(payload.ideas,[idea]);assert.equal(payload.clients[0].id,'brand');
 assert.equal(doc.getElementById('export-workspace').disabled,false);
 run(`CURRENT_USER.role='team';`);await context.exportData();assert.equal(requests,1);assert.equal(downloads.length,1);
 run(`CURRENT_USER.role='admin';`);
 context.createIdeaRepository=()=>({listForExport:async()=>{throw Error('Idea fetch failed');}});
 await context.exportData();assert.equal(downloads.length,1);assert.deepEqual(messages.at(-1),['Idea fetch failed','error']);
 context.createIdeaRepository=()=>({listForExport:()=>new Promise(resolve=>{finish=resolve;})});
 const pending=context.exportData();assert.equal(doc.getElementById('export-workspace').disabled,true);
 run('showAuthScreen();');finish([idea]);await pending;
 assert.equal(downloads.length,1);assert.equal(doc.getElementById('export-workspace').disabled,false);
 dom.window.close();
});

test('retired onboarding and sharing URLs do not replace the active Work page',()=>{
 const {dom,context,run}=app();
 run(`showPage('clients');`);
 for(const route of ['onboarding','client-sharing']) {
  assert.equal(context.showPage(route),false);
  assert.equal(dom.window.document.getElementById('page-'+route),null);
 }
 assert.equal(run('currentPage'),'clients');
 dom.window.close();
});

test('external contacts are excluded from task assignees, workload and person filters',()=>{
 const {dom,run,context}=app();
 run(`DB.users.push({id:'external',name:'External Contact',role:'client',clients:['brand'],approved:true});showPage('tasks');openTaskModal();`);
 assert.equal(dom.window.document.querySelector('#t-assigned-list [data-picker-option="external"]'),null);
 assert.equal(dom.window.document.querySelector('#filter-bar [name="assigned"] [value="external"]'),null);
 context.showPage('dashboard');assert.doesNotMatch(dom.window.document.getElementById('team-updates-grid').textContent,/External Contact/);
 dom.window.close();
});

test('the account editor never offers or promotes a client account but still saves staff roles',async()=>{
 const {dom,run,context}=app();const calls=[];context.recordAccess=(...args)=>calls.push(args);
 run(`DB.users.push({id:'contact',role:'client'},{id:'member',name:'Staff Member',username:'member',email:'staff@example.com',role:'team',clients:['brand'],approved:true,updatedAt:'version'});
 ensureSession=async()=>({user:{id:'user'}});loadWorkspace=async()=>{};rpc=async(...args)=>recordAccess(...args);`);
 const doc=dom.window.document;
 assert.equal(doc.querySelector('#u-role [value="client"]'),null);
 context.editUser('contact');assert.equal(doc.getElementById('user-modal').classList.contains('open'),false);
 context.editUser('member');doc.getElementById('u-role').value='manager';
 doc.getElementById('edit-user-id').value='contact';
 await context.saveUser();assert.equal(calls.length,0);
 doc.getElementById('edit-user-id').value='member';
 await context.saveUser();assert.equal(calls.length,1);assert.equal(calls[0][0],'save_team_member');
 assert.equal(calls[0][1].p_id,'member');assert.equal(calls[0][1].p_profile.role,'manager');
 assert.deepEqual([...calls[0][1].p_clients],['brand']);
 assert.equal(doc.getElementById('user-modal').classList.contains('open'),false);dom.window.close();
});

test('removal blocks duplicate requests and reports committed access removal even if refresh fails',async()=>{
 const {dom,run,context}=app();const calls=[],messages=[];let finish;
 const pending=new Promise(resolve=>{finish=resolve;});
 context.removeWorkspaceAccount=async(...args)=>{calls.push(args);await pending;return {removed_at:'2026-11-23T12:00:00Z',updated_at:'new-version'};};
 context.recordMessage=(...args)=>messages.push(args);
 run(`DB.users.push({id:'member',name:'Designer',role:'team',email:'design@example.com',approved:true,clients:['brand'],updatedAt:'version'});
 loadWorkspace=async()=>{throw Error('Offline')};showToast=recordMessage;showPage('team');`);
 const first=context.removePerson('member');await context.removePerson('member');assert.equal(calls.length,1);
 finish();await first;
 assert.equal(run("DB.users.find(user=>user.id==='member').approved"),false);
 assert.doesNotMatch(dom.window.document.querySelector('#users-grid tbody').textContent,/Designer/);
 assert.equal(messages.at(-1)[1],'success');assert.match(messages.at(-1)[0],/Access removed/);
 dom.window.close();
});

test('editing existing work preserves removed assignees until explicitly reassigned, but new tasks exclude them',()=>{
 const {dom,run,context}=app();
 run(`DB.users.push({id:'removed',name:'Former designer',role:'team',removedAt:'2026-11-23',approved:false,clients:[]});
 DB.tasks=[{id:'history',name:'Existing work',clientIds:['brand'],assignedIds:['removed'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1,reminders:[]}];`);
 context.openTaskModal();assert.equal(dom.window.document.querySelector('#t-assigned-list [data-picker-option="removed"]'),null);
 context.editTask('history');assert.equal(dom.window.document.querySelector('#t-assigned-list [data-picker-option="removed"]').getAttribute('aria-pressed'),'true');
 assert.match(dom.window.document.getElementById('t-assigned-list').textContent,/Former designer \(removed\)/);
 dom.window.close();
});

test('untrusted names, briefs, colors and reference URLs render as inert text',()=>{
 const {dom,run,context}=app();
 const payload='<img src=x onerror="alert(1)">';
 context.payload=payload;
 run(`DB.users[0].name=payload; DB.users[0].color='red;" onmouseover="alert(1)';
 DB.clients[0].name=payload; DB.clients[0].guidelines=payload;
 DB.tasks=[{id:'task',name:payload,brief:payload.repeat(500),clientIds:['brand'],assignedIds:['user'],type:payload,priority:'Medium',status:'todo',due:todayStr,sortOrder:1,refs:'javascript:alert(1)'}];
 renderTeam(); renderTasksPage(); renderWeek(); renderGuidelines();`);
 for(const id of ['users-grid','main-task-body','week-grid','guidelines-grid']) {
  const el=dom.window.document.getElementById(id);
  assert.equal(el.querySelectorAll('img').length,0,id);
  assert.ok(el.textContent.includes(payload),id);
 }
 assert.equal(dom.window.document.querySelector('#main-task-body a').getAttribute('href'),'#');
 assert.equal(dom.window.document.querySelector('.task-brief'),null);
 context.openTaskDetails('task');
 assert.equal(dom.window.document.getElementById('detail-brief').value,payload.repeat(500));
 assert.equal(dom.window.document.querySelector('#task-details img'),null);
 dom.window.close();
});

test('filters combine and clear without adding controls as the team grows',()=>{
 const {dom,run}=app();
 run(`DB.users=Array.from({length:100},(_,i)=>({id:String(i),name:'Person '+i,role:'team',approved:true}));
 DB.tasks=[{id:'a',name:'Task',clientIds:['brand'],assignedIds:['5'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1}];
 setFilter('client','brand'); setFilter('type','Personal'); setFilter('assigned','5');`);
 const bar=dom.window.document.getElementById('filter-bar');
 assert.equal(bar.querySelectorAll('select').length,4);
 assert.equal(bar.querySelector('[name="assigned"]').options.length,101);
 assert.equal(bar.querySelector('[name="client"]').value,'brand');
 assert.equal(bar.querySelector('.task-filter-count').textContent,'1 task');
 bar.querySelector('button').click();
 assert.equal(bar.querySelector('[name="client"]').value,'All');
 dom.window.close();
});

test('dates use local calendar days, monthly dates clip correctly, zero revenue stays zero',()=>{
 assert.equal(utils.localDate(new Date(2026,10,13)),'2026-11-13');
 const {dom,run}=app();
 assert.equal(run('monthDate(13,new Date(2026,10,1))'),'2026-11-13');
 assert.equal(run("getDueDateForTemplate({anchorDate:'2026-01-31',repeatType:'monthly'},new Date(2026,1,15))"),'2026-02-28');
 run('DB.clients[0].fee=500; syncRevenueGoal();');
 assert.equal(run('DB.goals[0].metrics[1].current'),0);
 dom.window.close();
});

test('background refresh preserves quick-add and settings drafts, scroll and the task panel',async()=>{
 const {dom,run,context}=app();
 run(`DB.tasks=[{id:'a',name:'Task',brief:'Full brief',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1}]; showPage('tasks');
 loadWorkspace=async()=>{}; showToast=()=>{throw Error('Unexpected background toast')};`);
 const doc=dom.window.document;doc.getElementById('qa-name').value='Unsaved draft';doc.getElementById('qa-refs').value='https://example.com/draft';context.openTaskDetails('a');doc.getElementById('main-content').scrollTop=300;
 await context.refreshWorkspaceFromUI({silent:true});
 assert.equal(doc.getElementById('qa-name').value,'Unsaved draft');assert.equal(doc.getElementById('qa-refs').value,'https://example.com/draft');assert.ok(doc.getElementById('task-details').open);assert.equal(doc.getElementById('detail-brief').value,'Full brief');assert.equal(doc.getElementById('main-content').scrollTop,300);
 doc.querySelector('#task-details [data-detail-close]').click();
 run("showPage('settings')");doc.getElementById('new-password').value='Unsaved password';await context.refreshWorkspaceFromUI({silent:true});assert.equal(doc.getElementById('new-password').value,'Unsaved password');
 dom.window.close();
});

test('mobile menu is keyboard-operable and closes on navigation; tables align',()=>{
 const {dom,run,context}=app();const doc=dom.window.document;const button=doc.querySelector('.mobile-menu');
 dom.window.innerWidth=390;
 context.toggleMobileMenu(button);assert.equal(button.getAttribute('aria-expanded'),'true');
 run("showPage('tasks')");assert.equal(button.getAttribute('aria-expanded'),'false');
 assert.equal(doc.getElementById('dash-tasks').closest('table').querySelectorAll('thead th').length,9);
 dom.window.close();
});

test('Overview uses one task list with account-specific filters, accurate counts and separate progress',()=>{
 const {dom,run}=app();const doc=dom.window.document;
 run(`bindBaseEvents();
  todayStr='2026-12-17';TODAY.setTime(new Date(todayStr+'T12:00:00').getTime());
  const demoTask=(id,due,status='todo')=>({id,name:id,due,status,clientIds:['brand'],assignedIds:['user'],type:'Personal',priority:'Medium',sortOrder:1});
  DB.tasks=[demoTask('next week','2026-12-21'),demoTask('no date',''),demoTask('done today',todayStr,'done'),demoTask('late','2026-12-16'),demoTask('today',todayStr),demoTask('Sunday','2026-12-20')];
  showPage('dashboard');`);
 const filter=key=>doc.querySelector(`[data-overview-filter="${key}"]`);
 const current=()=>doc.querySelector('[data-overview-filter][aria-pressed="true"]').dataset.overviewFilter;
 const ids=()=>[...doc.querySelectorAll('#dash-tasks [data-task-id]')].map(row=>row.dataset.taskId);
 const count=key=>filter(key).querySelector('.overview-task-count').textContent;
 const progress=doc.querySelector('#work-today progress');
 assert.equal(doc.querySelectorAll('#page-dashboard table').length,1);
 assert.equal(current(),'overdue');assert.deepEqual(ids(),['late']);
 assert.deepEqual(['overdue','week','all'].map(count),['1','2','5']);
 filter('week').click();
 assert.deepEqual(ids(),['today','Sunday']);assert.equal(doc.querySelector('#work-today progress'),progress);
 filter('all').click();
 assert.deepEqual(ids(),['late','today','Sunday','next week','no date']);
 run("showPage('tasks');showPage('dashboard');");
 assert.equal(current(),'all');
 run("const original=CURRENT_USER;CURRENT_USER={...original,id:'other'};renderDashboard();");
 assert.equal(current(),'overdue');assert.deepEqual(ids(),['late']);
 run("DB.tasks.find(task=>task.id==='late').status='done';renderDashboard();");
 assert.equal(current(),'week');assert.equal(count('overdue'),'0');
 filter('overdue').click();
 assert.match(doc.getElementById('dash-tasks').textContent,/No overdue tasks/);
 run('CURRENT_USER=original;renderDashboard();');
 assert.equal(current(),'all');assert.equal(count('all'),'4');
 dom.window.close();
});

test('task tables expose mobile labels while preserving the same actions and permissions',()=>{
 const {dom,run}=app();
 run(`DB.tasks=[{id:'a',name:'Campaign',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'todo',priority:'High',due:todayStr,sortOrder:1}];showPage('tasks');`);
 const doc=dom.window.document;const row=doc.querySelector('#main-task-body [data-task-id="a"]');
 assert.equal(row.querySelector('.task-title-cell [data-open-task]').textContent,'Campaign');
 assert.equal(row.querySelector('.task-owner-cell').dataset.label,'Assigned');
 assert.equal(row.querySelector('.task-status-cell').dataset.label,'Status');
 assert.equal(row.querySelectorAll('td').length,9);
 assert.ok(row.querySelector('.task-action-cell [onclick^="editTask"]'));
 assert.equal(doc.getElementById('mobile-quick-add').hidden,false);
 run('toggleMobileQuickAdd()');assert.equal(doc.getElementById('mobile-quick-add').getAttribute('aria-expanded'),'true');
 run("CURRENT_USER.role='team';renderTasksPage()");
 assert.equal(doc.getElementById('mobile-quick-add').hidden,true);
 assert.equal(doc.getElementById('qa-name'),null);
 dom.window.close();
});

test('mobile stylesheet is explicitly limited to phone widths',()=>{
 const {dom}=app();
 assert.equal(dom.window.document.querySelector('link[href="./mobile.css"]').media,'(max-width: 640px)');
 assert.match(dom.window.document.querySelector('meta[name="viewport"]').content,/viewport-fit=cover/);
 dom.window.close();
});

test('Idea Station navigation highlights the client route rather than the last task view',()=>{
 const {dom,run,context}=app();context.createIdeaRepository=()=>({list:async()=>[]});
 run("showPage('tasks');showPage('client-ideas')");
 assert.equal(dom.window.document.querySelector('#workspace-navigation [aria-current="page"]').dataset.page,'clients');
 dom.window.close();
});

test('the Clients landing page filters all admin clients, resets missing selections and explains an empty list',()=>{
 const {dom,run}=app();const doc=dom.window.document;
 run(`bindBaseEvents();DB.clients.push({...DB.clients[0],id:'other',name:'Another brand'});showPage('clients');`);
 const filter=doc.getElementById('client-directory-filter');
 const select=value=>{filter.value=value;filter.dispatchEvent(new dom.window.Event('change',{bubbles:true}));};
 const cards=()=>[...doc.querySelectorAll('#clients-grid .client-name')].map(el=>el.textContent);
 assert.deepEqual([...filter.options].map(option=>option.textContent),['All clients','Brand','Another brand']);
 assert.deepEqual(cards(),['Brand','Another brand']);
 select('other');assert.deepEqual(cards(),['Another brand']);assert.equal(doc.getElementById('client-directory-count').textContent,'1 of 2 clients');
 select('');assert.deepEqual(cards(),['Brand','Another brand']);
 select('other');run('DB.clients.pop();renderClients();');assert.equal(filter.value,'');assert.deepEqual(cards(),['Brand']);
 run('DB.clients=[];renderClients();');assert.deepEqual(cards(),[]);assert.equal(doc.getElementById('client-directory-tools').hidden,true);
 assert.equal(doc.getElementById('client-directory-empty').hidden,false);assert.match(doc.getElementById('client-directory-empty').textContent,/No clients to display/);
 run(`CURRENT_USER.role='team';CURRENT_USER.clients=[];renderClients();`);
 assert.match(doc.getElementById('client-directory-empty').textContent,/No clients assigned to you/);
 dom.window.close();
});

test('leaving a dirty idea cannot change route or task scope when discard is cancelled',async()=>{
 const {dom,run,context}=app();const doc=dom.window.document;
 context.createIdeaRepository=()=>({list:async()=>[]});
 context.confirm=()=>false;
 run("showPage('client-ideas')");await new Promise(resolve=>setImmediate(resolve));
 const field=doc.querySelector('#idea-station-root [name="title"]');field.value='Unsaved hook';field.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 doc.querySelector('[data-page="tasks"]').click();
 assert.equal(run('currentPage'),'client-ideas');assert.equal(run('activeTaskView'),'all');
 assert.equal(field.value,'Unsaved hook');assert.equal(doc.querySelector('#workspace-navigation [aria-current]').dataset.page,'clients');
 dom.window.close();
});

test('Idea Station stays in the selected client workspace and protects drafts from navigation',async()=>{
 const {dom,run,context}=app();const doc=dom.window.document;
 context.createIdeaRepository=()=>({list:async()=>[]});
 context.confirm=()=>false;
 run(`DB.clients.push({...DB.clients[0],id:'other',name:'Another brand'});showPage('clients');byId('main-content').scrollTop=100;showPage('client-ideas',{clientId:'other'});`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(doc.getElementById('main-content').scrollTop,0);
 assert.equal(doc.querySelector('#idea-station-root [data-idea-client]').value,'other');
 assert.equal(doc.querySelector('#workspace-navigation [aria-current]').dataset.page,'clients');
 const title=doc.querySelector('#idea-station-root [name="title"]');title.value='Unsaved hook';title.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 assert.equal(run(`showPage('clients')`),false);assert.equal(title.value,'Unsaved hook');
 context.confirm=()=>true;run(`showPage('clients');showPage('client-ideas',{clientId:'other'});`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(doc.querySelector('#idea-station-root [name="title"]').value,'');
 dom.window.close();
});

test('mobile filter disclosure preserves selections and reports active filters',()=>{
 const {dom,run,context}=app();const doc=dom.window.document;
 run("showPage('tasks');toggleMobileFilters();setFilter('assigned','user')");
 assert.equal(doc.getElementById('mobile-filter-toggle').getAttribute('aria-expanded'),'true');
 assert.equal(doc.getElementById('mobile-filter-toggle').textContent,'Filters (1 active)');
 context.toggleMobileFilters();
 assert.equal(doc.getElementById('page-tasks').classList.contains('mobile-filters-open'),false);
 assert.equal(run('activeFilters.assigned'),'user');
 dom.window.close();
});

test('timer restores elapsed and paused states and validates URL schemes',()=>{
 assert.equal(utils.restoreTimer({mode:'focus',remainingMs:60000,running:true,endsAt:90000},60000).remainingMs,30000);
 assert.equal(utils.restoreTimer({mode:'focus',remainingMs:60000,running:false},60000).remainingMs,60000);
 assert.equal(utils.restoreTimer({mode:'focus',remainingMs:60000,running:true,endsAt:90000},100000).remainingMs,0);
 assert.equal(utils.safeUrl('javascript:alert(1)'),'#');
 assert.equal(utils.safeUrl('https://evil.example/calendar/embed',true),'#');
 assert.equal(utils.safeUrl('https://calendar.google.com/calendar/embed?src=team',true),'https://calendar.google.com/calendar/embed?src=team');
});

test('paginated reads fetch every page and surface errors',async()=>{
 const rows=Array.from({length:1201},(_,id)=>({id}));
 const result=await utils.fetchAll(()=>({range:async(from,to)=>({data:rows.slice(from,to+1),error:null})}));
 assert.equal(result.data.length,1201);
 await assert.rejects(utils.fetchAll(()=>({range:async()=>({data:null,error:Error('Offline')})})),/Offline/);
});

test('local server rejects malformed, hidden and escaping request paths',()=>{
 assert.throws(()=>resolveRequestPath('/%ZZ'),URIError);
 assert.equal(resolveRequestPath('/../bingeberry-secrets/file'),null);
 assert.equal(resolveRequestPath('/.git/config'),null);
 assert.equal(resolveRequestPath('/%2e%2e/other'),null);
 assert.ok(resolveRequestPath('/app.js').endsWith('/app.js'));
});

test('quick add blocks double submits and reports a committed save accurately if refresh fails',async()=>{
 const {dom,run,context}=app();
 run("renderTasksPage(); ensureSession=async()=>{};");
 dom.window.document.getElementById('qa-name').value='Only one task';
 dom.window.document.getElementById('qa-refs').value='https://example.com/concept, https://example.com/copy';
 let resolveSave;let requests=0;let message;let saved;
 context.waitForSave=new Promise(resolve=>{resolveSave=resolve;});
 context.recordRequest=(name,args)=>{requests++;saved={name,args};};
 context.recordMessage=m=>{message=m;};
 run("rpc=async(name,args)=>{recordRequest(name,args);await waitForSave;}; loadWorkspace=async()=>{throw Error('Offline')}; showToast=recordMessage;");
 const first=context.saveQuickTask();await context.saveQuickTask();assert.equal(requests,1);
 resolveSave();await first;
 assert.match(message,/Task saved/);assert.equal(dom.window.document.getElementById('qa-name').value,'');
 assert.equal(saved.name,'save_task');assert.equal(saved.args.p_task.refs,'https://example.com/concept, https://example.com/copy');
 assert.equal(dom.window.document.getElementById('qa-refs').value,'');
 dom.window.close();
});

test('full task form places one labeled reference field immediately after the brief',()=>{
 const {dom}=app();const doc=dom.window.document;
 assert.equal(doc.querySelectorAll('#t-refs').length,1);
 assert.equal(doc.getElementById('t-brief').closest('.form-group').nextElementSibling.querySelector('input').id,'t-refs');
 assert.equal(doc.getElementById('t-refs').labels[0].textContent,'Reference Links (Optional)');
 dom.window.close();
});

test('temporary initialization failure retains the auth session and exposes retry',async()=>{
 const {dom,run,context}=app();
 run("ensureProfile=async()=>{throw Error('Temporary network error')};");
 const previous=console.error;console.error=()=>{};
 try {await context.hydrateFromSession({id:'user'});}finally{console.error=previous;}
 assert.equal(dom.window.document.getElementById('auth-retry-btn').hidden,false);
 assert.match(dom.window.document.getElementById('auth-err').textContent,/Temporary network error/);
 assert.ok(!run('CURRENT_USER'));
 dom.window.close();
});

test('same-user auth events preserve navigation and recovery events preserve typed passwords',async()=>{
 let handler;const auth={getSession:async()=>({data:{session:{user:{id:'user'}}}}),onAuthStateChange:fn=>{handler=fn;}};
 const {dom,run,context}=app({auth});let initialized=0;
 context.recordInit=()=>initialized++;
 run("hydrateFromSession=async()=>recordInit(); showPage('tasks');");
 await context.bootstrap();assert.equal(initialized,1);
 for(const event of ['INITIAL_SESSION','SIGNED_IN','TOKEN_REFRESHED'])handler(event,{user:{id:'user'}});
 assert.equal(initialized,1);assert.equal(run('currentPage'),'tasks');
 handler('PASSWORD_RECOVERY',{user:{id:'user',email:'team@example.com'}});
 assert.equal(run('authMode'),'recovery');
 dom.window.document.getElementById('auth-pass').value='A new password';
 handler('TOKEN_REFRESHED',{user:{id:'user'}});
 assert.equal(dom.window.document.getElementById('auth-pass').value,'A new password');
 dom.window.close();
});

test('task title opens a detail panel without changing list filters or scroll',()=>{
 const {dom,run,context}=app();
 run(`DB.tasks=[{id:'a',name:'Open this task',brief:'Read the full brief',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1}];
 bindBaseEvents(); showPage('tasks'); setFilter('client','brand');`);
 const doc=dom.window.document;doc.getElementById('main-content').scrollTop=200;
 doc.querySelector('[data-open-task="a"]').click();
 assert.ok(doc.getElementById('task-details').open);
 assert.equal(doc.getElementById('detail-brief').value,'Read the full brief');
 assert.equal(run('currentPage'),'tasks');assert.equal(run('activeFilters.client'),'brand');
 assert.equal(doc.getElementById('main-content').scrollTop,200);
 doc.querySelector('#task-details [data-detail-close]').click();
 assert.equal(doc.getElementById('task-details').open,false);
 dom.window.close();
});

test('Table and Board share filters and details while preserving drafts, view and navigation',async()=>{
 const {dom,run,context}=app();const doc=dom.window.document;
 run(`DB.tasks=[{id:'a',name:'Campaign',brief:'Full campaign brief',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'progress',priority:'High',due:todayStr,sortOrder:1},
 {id:'b',name:'Other work',clientIds:[],assignedIds:[],type:'Personal',status:'todo',priority:'Low',due:todayStr,sortOrder:2}];
 bindBaseEvents();showPage('tasks');`);
 doc.getElementById('qa-name').value='Unsaved task';
 context.setTaskLayout('board');context.setFilter('client','brand');
 const scope=doc.getElementById('task-scope');
 scope.value='today';scope.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(run('activeTaskView'),'today');
 assert.equal(run('activeFilters.client'),'brand');
 assert.equal(doc.getElementById('task-table-view').hidden,true);
 assert.equal(doc.getElementById('task-board').hidden,false);
 assert.equal(doc.querySelectorAll('#task-board .board-card').length,1);
 doc.querySelector('#task-board [data-open-task="a"]').click();
 assert.equal(doc.getElementById('detail-brief').value,'Full campaign brief');
 doc.querySelector('#task-details [data-detail-close]').click();
 run('loadWorkspace=async()=>{}');await context.refreshWorkspaceFromUI({silent:true});
 assert.equal(context.getTaskLayout(),'board');assert.equal(run('activeFilters.client'),'brand');assert.equal(run('currentPage'),'tasks');
 context.setTaskLayout('table');assert.equal(doc.getElementById('qa-name').value,'Unsaved task');
 assert.equal(doc.getElementById('task-view-table').getAttribute('aria-pressed'),'true');
 assert.equal(doc.getElementById('task-board').hidden,true);
 dom.window.close();
});

test('task pickers keep selected chips visible and search beyond the initial result limit',()=>{
 const {dom,run,context}=app();const doc=dom.window.document;
 run(`DB.clients.push(...Array.from({length:55},(_,i)=>({id:'brand-'+i,name:'Client '+i,type:'Personal'})),
  {id:'last',name:'Zest & Co',type:'Personal'});openTaskModal('brand');`);
 const brands=doc.getElementById('t-client-list');
 const search=brands.querySelector('input');
 assert.ok(brands.querySelector('[data-picker-remove="brand"]'));
 assert.equal(brands.querySelector('details').open,false);
 assert.equal(brands.querySelectorAll('[data-picker-option]').length,40);
 assert.equal(brands.querySelector('[data-picker-option="last"]'),null);
 brands.querySelector('details').open=true;
 search.value='zest &';search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 search.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 assert.ok(brands.querySelector('[aria-label="Remove Zest & Co"]'));
 assert.equal(JSON.stringify(run('taskBrandPicker.values')),'["brand","last"]');
 brands.querySelector('[data-picker-remove="brand"]').click();
 assert.equal(JSON.stringify(run('taskBrandPicker.values')),'["last"]');
 context.openTaskModal();
 assert.equal(JSON.stringify(run('taskBrandPicker.values')),'[]');
 dom.window.close();
});

test('team members create self-assigned tasks for their own brands without Quick Add or deletion',async()=>{
 const {dom,run,context}=app();
 const doc=dom.window.document;
 run(`CURRENT_USER.role='team';DB.clients.push({id:'other',name:'Other brand',type:'Personal'});
 DB.tasks=[{id:'self-task',name:'Mine',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1}];
 showPage('tasks');rpc=()=>{throw Error('Unexpected quick-add request')};`);
 assert.equal(doc.getElementById('qa-name'),null);
 assert.equal(context.canCreateTask(),true);
 await context.saveQuickTask();
 context.openTaskModal();
 assert.ok(doc.getElementById('task-modal').classList.contains('open'));
 assert.equal(doc.querySelector('#t-assigned-list details'),null);
 assert.match(doc.getElementById('t-assigned-list').textContent,/You/);
 assert.equal(doc.querySelector('#t-client-list [data-picker-option="other"]'),null);
 assert.equal(doc.querySelector('#main-task-body [title="Delete"]'),null);
 assert.equal(doc.getElementById('start-task-selection').hidden,true);
 doc.querySelector('#t-client-list [data-picker-option="brand"]').click();
 doc.querySelector('#t-color-options [value="rose"]').click();
 doc.getElementById('t-name').value='Self-assigned task';
 run(`ensureSession=async()=>({user:{id:'user'}});loadWorkspace=async()=>{};let writes=[];rpc=async(name,args)=>writes.push([name,args]);`);
 await context.saveTask();
 const [name,args]=run('writes[0]');
 assert.equal(name,'save_calendar_task');
 assert.equal(args.p_color,'rose');
 assert.equal(args.p_task.assigned_user_id,'user');
 assert.equal(args.p_task.client_id,'brand');
 assert.equal(JSON.stringify(args.p_task.assigned_user_ids),'["user"]');
 await context.deleteTask('self-task');
 assert.equal(run('writes.length'),1);
 run('CURRENT_USER.clients=[];openTaskModal();');
 assert.match(doc.getElementById('t-client-list').textContent,/No brands assigned.*personal task/);
 run("CURRENT_USER.role='manager';renderTasksPage()");
 assert.ok(doc.getElementById('qa-name'));
 dom.window.close();
});

test('task rows switch between completion and permitted bulk selection without losing quick-add drafts',()=>{
 const {dom,run,context}=app();const doc=dom.window.document;
 const row=id=>doc.querySelector(`#main-task-body [data-task-id="${id}"]`);
 run(`CURRENT_USER.role='manager'; DB.tasks=[
  {id:'a',name:'Assigned brand',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1},
  {id:'b',name:'Other brand',clientIds:['other'],assignedIds:['user'],type:'Personal',status:'done',priority:'Medium',due:todayStr,sortOrder:2}
 ];bindBaseEvents();showPage('tasks');`);
 assert.equal(row('a').querySelectorAll('input[type=checkbox]').length,1);
 assert.equal(row('a').querySelector('input').getAttribute('aria-label'),'Complete Assigned brand');
 assert.equal(row('b').querySelector('input').checked,true);
 assert.equal(doc.getElementById('task-selection-tools').hidden,true);
 doc.getElementById('qa-name').value='Keep this draft';
 context.setTaskSelectionMode(true);
 assert.equal(doc.getElementById('qa-name'),null);
 assert.equal(row('a').querySelectorAll('input[type=checkbox]').length,1);
 assert.equal(row('a').querySelector('input').getAttribute('aria-label'),'Select Assigned brand');
 assert.equal(row('b').querySelector('input'),null);
 context.selectTaskForDeletion('b',true);
 assert.equal(doc.getElementById('task-selection-count').textContent,'0 selected');
 context.toggleSelectAllTasks();
 assert.equal(doc.getElementById('task-selection-count').textContent,'1 selected');
 assert.equal(row('a').hasAttribute('data-selected'),true);
 assert.equal(run("DB.tasks[0].status"),'todo');
 doc.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
 assert.equal(doc.getElementById('task-selection-tools').hidden,true);
 assert.equal(doc.getElementById('qa-name').value,'Keep this draft');
 context.setTaskSelectionMode(true);context.toggleSelectAllTasks();
 context.setTaskLayout('board');context.setTaskLayout('table');
 assert.equal(doc.getElementById('task-selection-tools').hidden,true);
 run("CURRENT_USER.role='team';renderTasksPage();setTaskSelectionMode(true);");
 assert.equal(doc.getElementById('start-task-selection').hidden,true);
 assert.equal(doc.querySelectorAll('#main-task-body .task-selection-checkbox').length,0);
 dom.window.close();
});

test('bulk deletion requires confirmation and excludes tasks no longer visible',async()=>{
 const requests=[];
 const {dom,run,context}=app({
  auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}})},
  from:table=>({delete:()=>({in:(column,ids)=>({select:async()=>{
   requests.push({table,column,ids:[...ids]});return {data:ids.map(id=>({id})),error:null};
  }})})}),
 });
 run(`DB.tasks=['a','b','c'].map((id,i)=>({id,name:'Task '+id,clientIds:['brand'],assignedIds:['user'],
  type:'Personal',status:i===2?'progress':'todo',priority:'Medium',due:todayStr,sortOrder:i}));
 loadWorkspace=async()=>{};showPage('tasks');setTaskSelectionMode(true);toggleSelectAllTasks();setFilter('status','todo');`);
 assert.equal(dom.window.document.getElementById('task-selection-count').textContent,'2 selected');
 context.confirm=()=>false;
 await context.deleteSelectedTasks();
 assert.deepEqual(requests,[]);
 context.confirm=message=>{assert.match(message,/Permanently delete 2 selected tasks/);return true;};
 await context.deleteSelectedTasks();
 assert.deepEqual(requests,[{table:'tasks',column:'id',ids:['a','b']}]);
 assert.equal(run('DB.tasks.length'),1);
 assert.equal(run('DB.tasks[0].id'),'c');
 assert.equal(dom.window.document.getElementById('task-selection-tools').hidden,true);
 dom.window.close();
});

test('legacy archived tasks stay visible until the server deletes them and the archive selector is removed',()=>{
 const {dom,run,context}=app();
 run(`DB.tasks=[{id:'a',name:'Retained work',brief:'Old brief',refs:'https://pin.it/concept',clientIds:['brand'],assignedIds:['user'],type:'Personal',status:'done',priority:'Medium',due:todayStr,sortOrder:1,archivedAt:'2026-11-12T10:00:00Z'}];showPage('tasks');`);
 assert.equal(context.visibleTasks().length,1);assert.equal(context.getTasksPageTasks().length,1);
 assert.equal(dom.window.document.getElementById('task-history'),null);
 assert.match(dom.window.document.getElementById('task-view-note').textContent,/permanently deleted after 24 hours/);
 context.setFilter('assigned','user');context.setTaskLayout('board');
 assert.equal(dom.window.document.querySelectorAll('#task-board .board-card').length,1);
 context.openTaskDetails('a');
 assert.equal(dom.window.document.getElementById('detail-brief').value,'Old brief');
 assert.equal(dom.window.document.querySelector('#task-details a').href,'https://pin.it/concept');
 dom.window.close();
});

test('Board move controls follow admin, brand-manager and assignee permissions',()=>{
 const {dom,run}=app();
 run(`DB.tasks=[{id:'a',name:'Campaign',clientIds:['brand'],assignedIds:['assignee'],type:'Personal',status:'todo',priority:'Medium',due:todayStr,sortOrder:1}];showPage('tasks');setTaskLayout('board');`);
 for (const [role,id,clients,allowed] of [
  ['admin','user',[],true],['manager','user',['brand'],true],['manager','user',[],false],
  ['team','assignee',[],true],['team','user',[],false],
 ]) {
  run(`CURRENT_USER={...CURRENT_USER,role:${JSON.stringify(role)},id:${JSON.stringify(id)},clients:${JSON.stringify(clients)}};setTaskLayout('board')`);
  assert.equal(Boolean(dom.window.document.querySelector('#task-board .board-move')),allowed,`${role}:${id}:${clients}`);
 }
 dom.window.close();
});

test('Board status moves persist only status, detect conflicts and block unauthorized changes',async()=>{
 const calls=[];let conflict=false;let fail=false;let finish;
 const row={id:'a',name:'Campaign',client_ids:['brand'],assigned_user_ids:['user'],type:'Personal',status:'todo',priority:'High',due_date:'2026-11-13',sort_order:1,updated_at:'2026-11-13T10:00:00Z'};
 const authClient={auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}})},from:table=>{
  const call={table,filters:[]};calls.push(call);
  const query={update:patch=>{call.patch=patch;return query;},eq:(...args)=>{call.filters.push(args);return query;},select:async()=>{
   await new Promise(resolve=>{finish=resolve;});
   return {data:conflict?[]:[{...row,...call.patch,updated_at:'2026-11-13T10:01:00Z'}],error:fail?Error('Offline'):null};
  }};return query;
 }};
 const {dom,run,context}=app(authClient);context.row=row;
 run("DB.tasks=[mapTaskFromRow(row)];showPage('tasks');setTaskLayout('board');loadWorkspace=()=>{throw Error('Unexpected workspace reload')}");
 const first=context.moveBoardTask('a','review');await new Promise(resolve=>setImmediate(resolve));
 await context.moveBoardTask('a','done');assert.equal(calls.length,1);
 assert.equal(dom.window.document.querySelector('#task-board .board-move').disabled,true);
 finish();await first;
 assert.deepEqual({...calls[0].patch},{status:'review',updated_by:'user'});
 assert.deepEqual(calls[0].filters,[['id','a'],['updated_at',row.updated_at]]);
 assert.equal(run('DB.tasks[0].status'),'review');assert.equal(run('DB.tasks[0].priority'),'High');
 assert.equal(dom.window.document.querySelector('#task-board .board-move').disabled,false);
 conflict=true;const stale=context.moveBoardTask('a','done');await new Promise(resolve=>setImmediate(resolve));finish();await stale;
 assert.equal(run('DB.tasks[0].status'),'review');assert.match(dom.window.document.getElementById('task-board-message').textContent,/not moved/);
 conflict=false;fail=true;const offline=context.moveBoardTask('a','done');await new Promise(resolve=>setImmediate(resolve));finish();await offline;
 assert.equal(run('DB.tasks[0].status'),'review');assert.equal(dom.window.document.querySelector('#task-board .board-move').disabled,false);
 run("CURRENT_USER.role='team';DB.tasks[0].assignedIds=['other'];renderTasksPage()");
 await context.moveBoardTask('a','done');await context.moveBoardTask('a','invalid');assert.equal(calls.length,3);
 assert.equal(dom.window.document.querySelector('#task-board .board-move'),null);
 dom.window.close();
});

test('view switching works without localStorage and preferences stay account-specific',()=>{
 const {dom,run,context}=app();
 run("localStorage={setItem:()=>{throw Error('Storage unavailable')},getItem:()=>{throw Error('Storage unavailable')}};renderTasksPage();setTaskLayout('board')");
 assert.equal(context.getTaskLayout(),'board');
 run("CURRENT_USER={...CURRENT_USER,id:'other'}");assert.equal(context.getTaskLayout(),'table');
 dom.window.close();
});
