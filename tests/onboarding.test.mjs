import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createClientOnboarding} from '../features/clients/onboarding/controller.js';
import {createOnboardingRepository} from '../features/clients/onboarding/repository.js';
import {emptyOnboarding,validateOnboarding} from '../features/clients/onboarding/model.js';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const input=(dom,node,value)=>{node.value=value;node.dispatchEvent(new dom.window.Event('input',{bubbles:true}));};
function setup(overrides={}) {
 const dom=new JSDOM('<div id="onboarding-root"></div>',{url:'https://example.com'});
 const ctx={userId:'user',clients:[{id:'a',name:'Caffena',contact:'Client',email:'client@example.com'},
 {id:'b',name:'Second client',contact:'Other',email:'other@example.com'}],users:[{id:'user',name:'Admin',role:'admin',approved:true}],canEdit:()=>true,canCreate:true};
 const saves=[];
 const controller=createClientOnboarding({document:dom.window.document,getContext:()=>ctx,
 repository:{load:async()=>null,save:async(id,expected,data)=>{saves.push({id,expected,data});return {...data,client_id:id,revision:expected+1};},...overrides.repository},
 onEditClient:()=>{},onCreateClient:()=>{},confirmDiscard:()=>true,...Object.fromEntries(Object.entries(overrides).filter(([key])=>key!=='repository'))});
 controller.show('a');return {dom,ctx,controller,saves,doc:dom.window.document};
}

test('onboarding saves only the selected client, retains versions and updates readiness',async()=>{
 const {dom,doc,saves}=setup();await flush();
 input(dom,doc.querySelector('[name="objectives"]'),'Launch objectives');
 assert.match(doc.querySelector('[data-onboarding-state]').textContent,/Unsaved/);
 doc.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await flush();
 assert.equal(saves.length,1);assert.equal(saves[0].id,'a');assert.equal(saves[0].expected,0);
 assert.equal(saves[0].data.objectives,'Launch objectives');
 assert.equal(doc.querySelector('[data-onboarding-state]').textContent,'All changes saved');
 input(dom,doc.querySelector('[name="tone"]'),'Friendly');
 doc.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await flush();
 assert.equal(saves[1].expected,1);
 dom.window.close();
});

test('failed saves and rejected client changes preserve drafts; duplicate submits are blocked',async()=>{
 let reject;
 const {dom,doc,controller,saves}=setup({confirmDiscard:()=>false,repository:{save:()=>new Promise((_,fail)=>{reject=fail;})}});await flush();
 input(dom,doc.querySelector('[name="objectives"]'),'Keep my draft');
 assert.equal(controller.canLeave(),false);
 const selector=doc.querySelector('[data-onboarding-client]');selector.value='b';selector.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(selector.value,'a');controller.show();assert.equal(doc.querySelector('[name="objectives"]').value,'Keep my draft');
 const submit=()=>doc.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
 submit();submit();assert.equal(controller.isSaving,true);assert.equal(saves.length,0);
 reject(Error('Onboarding changed. Reload before saving.'));await flush();
 assert.equal(doc.querySelector('[name="objectives"]').value,'Keep my draft');
 assert.match(doc.querySelector('[data-onboarding-message]').textContent,/changed/);
 assert.equal(doc.querySelector('[type="submit"]').disabled,false);
 dom.window.close();
});

test('late load responses cannot replace a selected client or resurrect data after logout',async()=>{
 const requests={};
 const {dom,doc,controller}=setup({repository:{load:id=>new Promise(resolve=>{requests[id]=resolve;})}});
 controller.show('b');requests.a({...emptyOnboarding(),objectives:'Wrong client'});await flush();
 assert.equal(doc.querySelector('form'),null);
 requests.b({...emptyOnboarding(),objectives:'Correct client',revision:2});await flush();
 assert.equal(doc.querySelector('[name="objectives"]').value,'Correct client');
 controller.show('a');controller.reset();requests.a({...emptyOnboarding(),objectives:'Old account'});await flush();
 assert.equal(doc.getElementById('onboarding-root').textContent,'');
 dom.window.close();
});

test('readonly users cannot submit; empty clients and unavailable migrations have actionable states',async()=>{
 const {dom,doc,ctx,controller}=setup({repository:{load:async()=>{throw Error('Run onboarding migration, then retry.');}}});await flush();
 assert.match(doc.querySelector('[role="alert"]').textContent,/migration/);
 controller.reset();ctx.clients=[];controller.show();assert.match(doc.getElementById('onboarding-root').textContent,/Create a client/);
 dom.window.close();
 const readonly=setup();readonly.ctx.canEdit=()=>false;await flush();
 assert.equal(readonly.doc.querySelector('[type="submit"]'),null);
 assert.ok(readonly.doc.querySelector('[name="objectives"]').disabled);
 readonly.dom.window.close();
});

test('untrusted content and resource schemes cannot create executable markup',async()=>{
 const payload='</textarea><img src=x onerror=alert(1)>';
 const {dom,doc}=setup({repository:{load:async()=>({...emptyOnboarding(),welcome_message:payload,
 resources:[{label:payload,url:'javascript:alert(1)',kind:'reference'}]})}});await flush();
 assert.equal(doc.querySelector('img'),null);assert.equal(doc.querySelector('[name="welcome_message"]').value,payload);
 assert.equal(doc.querySelector('a'),null);
 assert.throws(()=>validateOnboarding({...emptyOnboarding(),resources:[{label:'Unsafe',url:'javascript:alert(1)',kind:'reference'}]},{}),/resource/);
 assert.throws(()=>validateOnboarding({...emptyOnboarding(),status:'ready'},{}),/Before marking ready/);
 dom.window.close();
});

test('revoked editing rights become readonly without discarding the current draft',async()=>{
 const {dom,doc,ctx,controller}=setup();await flush();
 input(dom,doc.querySelector('[name="objectives"]'),'Copy this draft');ctx.canEdit=()=>false;controller.show();
 assert.equal(doc.querySelector('[name="objectives"]').value,'Copy this draft');
 assert.equal(doc.querySelector('[name="objectives"]').disabled,true);
 assert.equal(doc.querySelector('[type="submit"]'),null);
 dom.window.close();
});

test('repository derives no tenant/editor fields from the form and gives migration guidance',async()=>{
 let args;
 const repository=createOnboardingRepository({rpc:async(name,values)=>{args={name,values};return {data:{client_id:'a',revision:1}};},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({error:{code:'42P01'}})})})})},async()=>({user:{id:'user'}}));
 await assert.rejects(repository.load('a','user'),/20261123_client_onboarding.sql/);
 await assert.rejects(repository.load('a','other'),/account changed/);
 await repository.save('a',0,{...emptyOnboarding(),workspace_id:'forged',updated_by:'other'},'user');
 assert.equal(args.name,'save_client_onboarding');assert.equal('workspace_id' in args.values.p_document,false);
 assert.equal('updated_by' in args.values.p_document,false);
});
