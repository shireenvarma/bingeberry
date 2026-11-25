import { escapeTaskText as escape } from '../../../task-content.js';
import { CHANNELS, CHECKLIST, STATUSES, RESOURCE_KINDS, emptyOnboarding, readiness, resourceUrl, validateOnboarding } from './model.js';

export function createClientOnboarding({document,repository,getContext,onEditClient,onCreateClient,confirmDiscard}) {
  const root=document.getElementById('onboarding-root');
  let selected='';let actor=null;let record=null;let dirty=false;let loading=false;let saving=false;let error='';let request=0;let renderedEditable=null;
  const chooseOptions=(options,value)=>options.map(([id,label])=>`<option value="${escape(id)}"${id===value?' selected':''}>${escape(label)}</option>`).join('');
  const context=()=>getContext();
  const client=()=>context().clients.find(item=>item.id===selected);
  const canEdit=()=>Boolean(client() && context().canEdit(client()));
  function canLeave() {
    if(saving)return false;
    if(!dirty)return true;
    if(!confirmDiscard())return false;
    dirty=false;record=null;return true;
  }
  function reset() { request++;selected='';actor=null;record=null;dirty=false;loading=false;saving=false;error='';renderedEditable=null;root.replaceChildren(); }
  function message(text) { const el=root.querySelector('[data-onboarding-message]');if(el)el.textContent=text; }
  function collect() {
    const form=root.querySelector('form');
    const value=name=>form.elements.namedItem(name).value.trim();
    return {...record,
      welcome_message:value('welcome_message'),objectives:value('objectives'),audience:value('audience'),tone:value('tone'),
      owner_id:value('owner_id'),kickoff_date:value('kickoff_date'),status:value('status'),
      channels:[...form.querySelectorAll('[name="channel"]:checked')].map(input=>input.value),
      checklist:Object.fromEntries(CHECKLIST.map(([id])=>[id,form.elements.namedItem(id).checked])),
      resources:[...form.querySelectorAll('[data-resource-row]')].map(row=>({label:row.querySelector('[name="resource-label"]').value.trim(),
        url:row.querySelector('[name="resource-url"]').value.trim(),kind:row.querySelector('[name="resource-kind"]').value})).filter(item=>item.label||item.url),
    };
  }
  function updateState() {
    const form=root.querySelector('form');if(!form||!record||!client())return;
    const data=collect();const checks=readiness(data,client());const done=checks.filter(([complete])=>complete).length;
    root.querySelector('[data-readiness-count]').textContent=`${done} of ${checks.length} ready`;
    root.querySelector('[data-readiness-progress]').value=done;
    root.querySelector('[data-readiness-progress]').max=checks.length;
    root.querySelector('[data-readiness-next]').textContent=checks.find(([complete])=>!complete)?.[1] || 'Everything is ready for delivery.';
    root.querySelector('[data-onboarding-state]').textContent=saving?'Saving...':dirty?'Unsaved changes':record.revision?'All changes saved':'Not saved yet';
    const save=root.querySelector('[type="submit"]');if(save)save.disabled=!dirty||saving||!canEdit();
  }
  function resourceRow(resource={label:'',url:'',kind:'reference'}) {
    const disabled=!canEdit()?' disabled':'';
    return `<div class="onboarding-resource" data-resource-row>
      <label>Label<input class="form-control" name="resource-label" value="${escape(resource.label)}" maxlength="120"${disabled}></label>
      <label>Type<select class="form-control" name="resource-kind"${disabled}>${chooseOptions(RESOURCE_KINDS,resource.kind)}</select></label>
      <label class="onboarding-resource-url">Link<input class="form-control" type="url" name="resource-url" placeholder="https://pin.it/... or a brand folder" value="${escape(resource.url)}" maxlength="2048"${disabled}></label>
      ${resourceUrl(resource.url)?`<a class="btn btn-ghost" href="${escape(resourceUrl(resource.url))}" target="_blank" rel="noopener noreferrer">Open</a>`:''}
      ${canEdit()?'<button class="btn btn-ghost" type="button" data-remove-resource aria-label="Remove resource">Remove</button>':''}
    </div>`;
  }
  function summary() {
    const item=client();if(!item)return;
    const el=root.querySelector('[data-client-summary]');if(!el)return;
    el.innerHTML=`<span class="onboarding-eyebrow">Existing client record</span><h3>${escape(item.name)}</h3>
      <dl><dt>Main contact</dt><dd>${escape(item.contact||'Not added')}</dd><dt>Email</dt><dd>${escape(item.email||'Not added')}</dd></dl>
      ${item.brief?`<details><summary>Existing brand brief</summary><p>${escape(item.brief)}</p></details>`:''}
      ${resourceUrl(item.drive)?`<a href="${escape(resourceUrl(item.drive))}" target="_blank" rel="noopener noreferrer">Open brand folder</a>`:''}
      ${canEdit()?'<button class="btn btn-ghost" type="button" data-edit-client>Edit client details</button>':''}`;
  }
  function render() {
    const ctx=context();
    root.innerHTML=`<div class="onboarding-toolbar"><label class="onboarding-client-label">Client<select class="form-control" data-onboarding-client ${saving?'disabled':''}>${ctx.clients.map(item=>`<option value="${escape(item.id)}"${item.id===selected?' selected':''}>${escape(item.name)}</option>`).join('')}</select></label></div>`;
    if (!ctx.clients.length) {
      root.innerHTML='<div class="onboarding-empty"><h3>A clear start for every client.</h3><p>Create a client to organise its welcome brief, brand discovery, and readiness in one place.</p>'+ (ctx.canCreate?'<button class="btn btn-primary" type="button" data-create-client>+ Add Client</button>':'<p>Ask an administrator to assign you to a client.</p>')+'</div>';
      return;
    }
    if(loading) {root.insertAdjacentHTML('beforeend','<p class="onboarding-empty" role="status">Loading client onboarding...</p>');return;}
    if(error) {root.insertAdjacentHTML('beforeend',`<div class="onboarding-empty" role="alert"><h3>Unable to load onboarding</h3><p>${escape(error)}</p><button class="btn btn-ghost" type="button" data-reload-onboarding>Retry</button></div>`);return;}
    if(!record||!client())return;
    renderedEditable=canEdit();
    const disabled=!canEdit()?' disabled':'';
    const owners=ctx.users.filter(user=>user.approved&&(user.role==='admin'||user.clients?.includes(selected)));
    const unknownOwner=record.owner_id&&!owners.some(user=>user.id===record.owner_id);
    root.insertAdjacentHTML('beforeend',`<form class="onboarding-layout">
      <div class="onboarding-main">
        <section class="onboarding-section"><span class="onboarding-eyebrow">01 / Working together</span><h3>Brand brief</h3><p class="onboarding-help">Set this up once so your team knows the brand, audience and expectations. Use the Client portal tab only when you need to share a brief or deliverable.</p>
          <label>Welcome brief<textarea class="form-control" name="welcome_message" rows="3" maxlength="5000" placeholder="Set expectations, ways of working, and what happens next."${disabled}>${escape(record.welcome_message)}</textarea></label>
          <div class="onboarding-fields"><label>Onboarding owner<select class="form-control" name="owner_id"${disabled}><option value="">Choose an owner</option>${unknownOwner?`<option value="${escape(record.owner_id)}" selected>Previous owner (reassign)</option>`:''}${chooseOptions(owners.map(user=>[user.id,user.name]),record.owner_id)}</select></label>
          <label>Kickoff date<input type="date" class="form-control" name="kickoff_date" value="${escape(record.kickoff_date||'')}"${disabled}></label></div>
        </section>
        <section class="onboarding-section"><span class="onboarding-eyebrow">02 / Brand discovery</span><h3>What should the work achieve?</h3>
          <label>Objectives<textarea class="form-control" name="objectives" rows="3" maxlength="10000" placeholder="Goals, deliverables, and what success looks like."${disabled}>${escape(record.objectives)}</textarea></label>
          <label>Target audience<textarea class="form-control" name="audience" rows="3" maxlength="10000" placeholder="Who are we speaking to?"${disabled}>${escape(record.audience)}</textarea></label>
          <label>Tone of voice<textarea class="form-control" name="tone" rows="2" maxlength="5000" placeholder="How should this brand sound?"${disabled}>${escape(record.tone)}</textarea></label>
          <fieldset class="onboarding-channels"${disabled}><legend>Channels</legend>${CHANNELS.map(channel=>`<label><input type="checkbox" class="ck" name="channel" value="${channel}"${record.channels.includes(channel)?' checked':''}>${channel}</label>`).join('')}</fieldset>
        </section>
        <section class="onboarding-section"><span class="onboarding-eyebrow">03 / Resources</span><h3>Keep the source material together.</h3><p class="onboarding-help">Link asset folders, logos, guidelines, and Pinterest references. Links only in this release; never paste passwords or access tokens.</p>
          <div data-resource-list>${record.resources.map(resourceRow).join('')}</div>
          ${canEdit()?'<button class="btn btn-ghost" type="button" data-add-resource>+ Add resource link</button>':''}
        </section>
      </div>
      <aside class="onboarding-aside">
        <section class="onboarding-section" data-client-summary></section>
        <section class="onboarding-section"><span class="onboarding-eyebrow">04 / Readiness</span><h3 data-readiness-count></h3><progress data-readiness-progress aria-label="Onboarding readiness"></progress><p class="onboarding-help" data-readiness-next></p>
          ${CHECKLIST.map(([id,label])=>`<label class="onboarding-check"><input type="checkbox" class="ck" name="${id}"${record.checklist[id]?' checked':''}${disabled}>${label}</label>`).join('')}
          <label>Stage<select name="status" class="form-control"${disabled}>${chooseOptions(STATUSES,record.status)}</select></label>
          <p class="onboarding-help">Ready means agency onboarding is complete, not client approval of future posts.</p>
        </section>
      </aside>
      <footer class="onboarding-savebar"><div><span data-onboarding-state></span><p data-onboarding-message role="status" aria-live="polite"></p></div><div class="onboarding-save-actions"><button class="btn btn-ghost" type="button" data-reload-onboarding>Reload saved version</button>${canEdit()?'<button class="btn btn-primary" type="submit" disabled>Save onboarding</button>':'<span class="onboarding-help">View only</span>'}</div></footer>
    </form>`);
    summary();updateState();
  }
  async function load(id) {
    const token=++request;const userId=context().userId;
    selected=id;actor=userId;record=null;dirty=false;loading=true;error='';render();
    try {
      const data=await repository.load(id,userId);
      if(token!==request||context().userId!==userId)return;
      record={...emptyOnboarding(),...data,resources:[...(data?.resources||[])].sort((a,b)=>(a.position||0)-(b.position||0))};
    } catch(cause) {if(token===request&&context().userId===userId)error=cause.message||'Unable to load onboarding.';}
    finally {if(token===request&&context().userId===userId){loading=false;render();}}
  }
  async function save(event) {
    event.preventDefault();if(saving||!dirty||!canEdit())return;
    const data=collect();
    try {validateOnboarding(data,client());}catch(cause){message(cause.message);return;}
    const userId=actor;const token=request;const expected=record.revision;
    saving=true;root.querySelectorAll('input,textarea,select,button').forEach(input=>{input.disabled=true;});updateState();
    try {
      const result=await repository.save(selected,expected,data,userId);
      if(token!==request||context().userId!==userId)return;
      record={...emptyOnboarding(),...result,resources:result.resources||[]};dirty=false;saving=false;render();message('Onboarding saved.');
    } catch(cause) {
      if(token!==request||context().userId!==userId)return;
      // Retain entered values and the original revision for conflict-safe retries.
      saving=false;root.querySelectorAll('input,textarea,select,button').forEach(input=>{input.disabled=!canEdit();});updateState();message(cause.message||'Unable to save. Your draft is still here.');
    }
  }
  root.addEventListener('submit',save);
  root.addEventListener('input',event=>{if(event.target.closest('form')&&canEdit()&&!saving){dirty=true;message('');updateState();}});
  root.addEventListener('change',event=>{
    if(event.target.matches('[data-onboarding-client]')) {
      const id=event.target.value;if(!canLeave()){event.target.value=selected;return;}void load(id);
    } else if(event.target.closest('form')&&canEdit()&&!saving){dirty=true;message('');updateState();}
  });
  root.addEventListener('click',event=>{
    if(event.target.closest('[data-create-client]'))onCreateClient();
    if(event.target.closest('[data-edit-client]'))onEditClient(selected);
    if(event.target.closest('[data-reload-onboarding]')&&canLeave())void load(selected);
    if(!canEdit()||saving)return;
    if(event.target.closest('[data-add-resource]')) {
      const list=root.querySelector('[data-resource-list]');
      if(list.children.length>=50){message('Use at most 50 resource links.');return;}
      list.insertAdjacentHTML('beforeend',resourceRow());dirty=true;updateState();list.lastElementChild.querySelector('input').focus();
    }
    if(event.target.closest('[data-remove-resource]')){event.target.closest('[data-resource-row]').remove();dirty=true;updateState();}
  });
  document.defaultView.addEventListener('beforeunload',event=>{if(dirty||saving){event.preventDefault();event.returnValue='';}});
  return {
    canLeave,reset,
    show(id) {
      if(actor!==context().userId)reset();
      const clients=context().clients;
      const target=clients.find(item=>item.id===(id||selected))?.id||clients[0]?.id||'';
      if(!target){reset();actor=context().userId;render();return;}
      if(target!==selected||(!record&&!loading&&!error)) {if(target)void load(target);else render();}
      else if(!saving&&!loading) {
        if(record&&renderedEditable!==canEdit()) {
          if(dirty)record=collect();
          render();message('Your editing permissions changed. Any unsaved draft is retained here.');
        } else {summary();updateState();}
      }
    },
    get clientId(){return selected;},
    get isSaving(){return saving;},
  };
}
