import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createClientPortal} from '../features/clients/portal/controller.js';
import {createPortalRepository} from '../features/clients/portal/repository.js';
import {publicationDocument,onboardingSummary} from '../features/clients/portal/model.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const item={id:'post',client_id:'a',kind:'onboarding',title:'Welcome',body:'Shared brief',links:['https://pin.it/reference'],revision:2,shared_at:'2026-11-23T12:00:00Z'};
function setup(editable=false) {
 const dom=new JSDOM('<main></main>',{url:'https://example.com'}),root=dom.window.document.querySelector('main');
 const state={userId:'user',clients:[{id:'a',name:'Client A'},{id:'b',name:'Client B'}],canEdit:()=>editable};
 const calls=[];let discard=true,publish=true;
 const repository={list:async id=>id==='a'?[item]:[],publish:async(...args)=>{calls.push(args);},unpublish:async(...args)=>calls.push(args)};
 const controller=createClientPortal({root,repository,getContext:()=>state,loadOnboarding:async()=>({objectives:'Agency objectives',owner_id:'secret',checklist:{secret:true},resources:[{url:'https://secret.test'}]}),confirmDiscard:()=>discard,confirmPublish:()=>publish});
 controller.show();
 return {dom,root,state,controller,repository,calls,setDiscard:value=>{discard=value;},setPublish:value=>{publish=value;}};
}

test('client portal is read-only, renders full safe text and only the selected client',async()=>{
 const {dom,root,controller}=setup();await tick();
 assert.match(root.textContent,/Shared brief/);assert.equal(root.querySelector('form'),null);
 assert.equal(root.querySelector('[data-portal-new]'),null);assert.equal(root.querySelector('[data-portal-edit]'),null);
 const select=root.querySelector('select');select.value='b';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();
 assert.doesNotMatch(root.textContent,/Shared brief/);assert.match(root.textContent,/Nothing has been shared/);
 controller.reset();assert.equal(root.textContent,'');dom.window.close();
});

test('client portal uses one feed, clear empty states and no redundant selector for a single client',async()=>{
 const {dom,root,state,controller,repository}=setup();await tick();
 state.clients=[state.clients[0]];
 repository.list=async()=>[item,{...item,id:'deliverable',kind:'content',title:'May designs'}];
 await controller.refresh();
 assert.equal(root.querySelector('[data-portal-client]'),null);assert.equal(root.querySelector('[data-portal-section]'),null);
 assert.match(root.textContent,/Shared brief/);assert.match(root.textContent,/May designs/);
 assert.doesNotMatch(root.textContent,/Internal agency work|Onboarding and content/);
 repository.list=async()=>[];await controller.refresh();assert.match(root.textContent,/Your team will share/);
 dom.window.close();
});

test('publishing is explicit, preserves failed drafts and versions, and protects dirty navigation',async()=>{
 const {dom,root,repository,calls,setDiscard,controller,setPublish}=setup(true);await tick();
 root.querySelector('[data-portal-edit]').click();
 const body=root.querySelector('[name="body"]');body.value='A revised brief';body.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 setDiscard(false);const select=root.querySelector('[data-portal-client]');select.value='b';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 assert.equal(select.value,'a');assert.equal(controller.canLeave(),false);
 assert.equal(calls.length,0);setPublish(false);root.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
 assert.equal(calls.length,0);
 setPublish(true);repository.publish=async(...args)=>{calls.push(args);throw Error('Shared content changed.');};
 root.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await tick();
 assert.equal(calls[0][2],2);assert.equal(calls[0][3].body,'A revised brief');
 assert.equal(root.querySelector('[name="body"]').value,'A revised brief');assert.match(root.textContent,/Shared content changed/);
 controller.reset();dom.window.close();
});

test('onboarding import is an unpublished text-only draft with no private IDs or resource links',async()=>{
 const {dom,root,controller,calls}=setup(true);await tick();root.querySelector('[data-portal-new]').click();root.querySelector('[data-portal-import]').click();await tick();
 assert.match(root.querySelector('[name="body"]').value,/Agency objectives/);
 assert.doesNotMatch(root.querySelector('[name="body"]').value,/secret/);assert.equal(root.querySelector('[name="links"]').value,'');
 assert.equal(calls.length,0);controller.reset();dom.window.close();
});

test('late responses cannot restore the previous client or a signed-out account',async()=>{
 const {dom,root,controller,repository}=setup();await tick();let resolve;
 repository.list=()=>new Promise(done=>{resolve=done;});
 const select=root.querySelector('select');select.value='b';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 controller.reset();resolve([item]);await tick();assert.equal(root.textContent,'');dom.window.close();
});

test('portal validation rejects executable or credential links and safely escapes content',async()=>{
 for(const url of ['javascript:alert(1)','https://user:pass@example.com'])assert.throws(()=>publicationDocument({kind:'content',title:'Title',body:'Text',links:url}),/valid http/);
 const summary=onboardingSummary({welcome_message:'Welcome',owner_id:'secret',resources:['secret'],checklist:{access_confirmed:true}});
 assert.equal(summary.body,'Welcome\nWelcome');assert.deepEqual(summary.links,[]);
 const {dom,root,controller,repository}=setup();await tick();repository.list=async()=>[{...item,title:'<img src=x onerror=alert(1)>',body:'<script>bad</script>',links:['javascript:alert(1)']}];
 await controller.refresh();assert.equal(root.querySelector('img,script'),null);assert.equal(root.querySelector('a').getAttribute('href'),'#');
 dom.window.close();
});

test('repository reads only portal fields, paginates, checks the actor and explains missing migrations',async()=>{
 const calls=[];const chain={select:value=>{calls.push(value);return chain;},eq:()=>chain,order:()=>chain,range:async(...args)=>{calls.push(args);return {data:[]};}};
 const client={from:table=>{calls.push(table);return chain;},rpc:async()=>({error:{code:'PGRST202'}})};
 const repo=createPortalRepository(client,async()=>({user:{id:'user'}}));
 await repo.list('a','user',20);assert.equal(calls[0],'client_portal_publications');assert.doesNotMatch(calls[1],/workspace_id|updated_by|\*/);assert.deepEqual(calls[2],[20,39]);
 await assert.rejects(repo.clients('someone-else'),/account changed/);
 await assert.rejects(repo.clients('user'),/20261123_client_portal.sql/);
});
