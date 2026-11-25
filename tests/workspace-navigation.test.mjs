import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {createWorkspaceNavigation} from '../navigation/workspace-navigation.js';
import {matchesTaskView} from '../navigation/task-views.js';

test('unified navigation delegates real routes and saved views, opens ancestors and remembers groups',async()=>{
 const dom=new JSDOM(readFileSync(new URL('../index.html',import.meta.url),'utf8'),{url:'https://example.com'});
 const doc=dom.window.document;const pages=[];const views=[];
 const nav=createWorkspaceNavigation({document:doc,getStorage:()=>dom.window.localStorage,onPage:page=>pages.push(page),onTaskView:view=>views.push(view)});
 nav.sync({userId:'admin',page:'tasks',taskView:'today'});
 assert.equal(doc.querySelector('[aria-current="page"]').textContent,'Today');
 assert.ok(doc.querySelector('[data-nav-group="tasks"]').open);
 doc.querySelector('[data-task-view="priority"]').click();doc.querySelector('[data-page="clients"]').click();
 assert.deepEqual(views,['priority']);assert.deepEqual(pages,['clients']);
 nav.sync({userId:'admin',page:'client-ideas',taskView:'all'});
 assert.equal(doc.querySelector('[aria-current="page"]').dataset.page,'clients');
 assert.equal(doc.querySelector('#workspace-navigation :is([data-page="onboarding"],[data-page="client-sharing"])'),null);
 const group=doc.querySelector('[data-nav-group="tools"]');group.open=true;
 await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(JSON.parse(dom.window.localStorage.getItem('bb-navigation-admin')).tools,true);
 assert.equal(doc.querySelectorAll('#nav-client-list').length,0);
 dom.window.close();
});

test('saved task views distinguish recurrence from due dates and use local Monday-Sunday weeks',()=>{
 const today='2026-11-23';
 assert.equal(matchesTaskView({due:today},'today',today),true);
 assert.equal(matchesTaskView({due:'2026-11-22'},'week',today),false);
 assert.equal(matchesTaskView({due:'2026-11-29'},'week',today),true);
 assert.equal(matchesTaskView({due:'2026-11-30'},'week',today),false);
 assert.equal(matchesTaskView({due:'2026-12-01',repeatType:'monthly'},'month',today),false);
 assert.equal(matchesTaskView({due:'2026-11-01',status:'done'},'overdue',today),false);
 assert.equal(matchesTaskView({priority:'High',status:'todo'},'priority',today),true);
 assert.equal(matchesTaskView({priority:'High',status:'done'},'priority',today),false);
});
