import { PORTAL_KINDS, publicationDocument, portalLink, onboardingSummary } from './model.js';
import { PORTAL_PAGE_SIZE } from './repository.js';
import { escapeTaskText as escape } from '../../../task-content.js';

export function createClientPortal({root,repository,getContext,loadOnboarding,confirmDiscard,confirmPublish}) {
  let actor='',selected='',items=[],request=0,loaded=false,loading=false,error='',dirty=false,saving=false,more=false;
  let draft=null;
  const ctx=()=>getContext();
  const editable=()=>Boolean(ctx().canEdit?.(selected));
  const current=()=>ctx().clients.find(client=>client.id===selected);
  const fresh=()=>({id:crypto.randomUUID(),revision:0,kind:'content',title:'',body:'',links:[]});
  const message=text=>{const node=root.querySelector('[data-portal-message]');if(node)node.textContent=text;};
  function canLeave() { return !saving&&(!dirty||confirmDiscard()); }
  function readDraft() {
    const form=root.querySelector('form');
    return publicationDocument({title:form.elements.title.value,body:form.elements.body.value,
      kind:form.elements.kind.value,links:form.elements.links.value});
  }
  function render() {
    const context=ctx();
    root.innerHTML=`<div class="portal-toolbar">${context.clients.length>1?`<label>Client<select class="form-control" data-portal-client ${saving?'disabled':''}>
      ${context.clients.map(client=>`<option value="${escape(client.id)}"${client.id===selected?' selected':''}>${escape(client.name)}</option>`).join('')}</select></label>
      `:'<span></span>'}<button class="btn btn-ghost" type="button" data-portal-refresh ${saving?'disabled':''}>Refresh</button></div>`;
    if(!current()) {root.insertAdjacentHTML('beforeend',`<div class="portal-empty"><h3>${context.isStaff?'No clients to manage.':'Your client space is not set up yet.'}</h3><p>${context.isStaff?'Create a client or ask an admin to assign one to you.':'Please contact your account manager to get access.'}</p></div>`);return;}
    if(loading&&!loaded) {root.insertAdjacentHTML('beforeend','<p class="portal-empty" role="status">Loading shared information...</p>');return;}
    if(error) {root.insertAdjacentHTML('beforeend',`<p class="portal-empty" role="alert">${escape(error)}</p>`);return;}
    const editing=editable();
    root.insertAdjacentHTML('beforeend',`<div class="portal-intro"><p class="portal-eyebrow">${editing?'Client portal':'Shared with you'}</p>
      <h2>${escape(current().name)}</h2><p>${editing?'Share a brand brief, finished designs, captions or useful links. Only the copies you publish here are visible to this client.':'Your brand brief, files and updates, together in one place.'}</p></div>
      ${editing?'<button class="btn btn-primary" type="button" data-portal-new>+ Share an update</button>':''}
      <div class="portal-items">${items.map(item=>`<article class="portal-card">
        <p class="portal-eyebrow">${escape(PORTAL_KINDS.find(([kind])=>kind===item.kind)?.[1]||'Update')} / ${escape(new Date(item.shared_at).toLocaleString('en-IN'))}</p><h3>${escape(item.title)}</h3>
        <div class="portal-copy">${escape(item.body)}</div>
        ${item.links.length?`<ul class="portal-links">${item.links.map(link=>`<li><a href="${escape(portalLink(link)||'#')}" target="_blank" rel="noopener noreferrer">${escape(link)}</a></li>`).join('')}</ul>`:''}
        ${editing?`<div class="portal-card-actions"><button class="btn btn-ghost" type="button" data-portal-edit="${escape(item.id)}">Edit shared copy</button><button class="btn btn-danger" type="button" data-portal-unpublish="${escape(item.id)}">Unpublish</button></div>`:''}
      </article>`).join('')||`<div class="portal-empty"><h3>${editing?'Nothing shared yet.':'Nothing has been shared yet.'}</h3><p>${editing?'Start with a short welcome brief or a link to a deliverable. You do not need to duplicate day-to-day tasks here.':'Your team will share your brand brief, designs and updates here when they are ready.'}</p></div>`}</div>
      ${more?'<button class="btn btn-ghost" type="button" data-portal-more>Load more shared items</button>':''}
      <p data-portal-message role="status" aria-live="polite"></p>`);
    if(editing&&draft) {
      root.insertAdjacentHTML('beforeend',`<form class="portal-editor"><p class="portal-eyebrow">Client-visible copy / Preview before publishing</p>
        <h3>${draft.revision?'Edit published copy':'Prepare an update'}</h3><p>This exact title, text and these links will be visible to every approved portal contact for this client. Check linked folder permissions too. Nothing is shared until you publish.</p>
        <fieldset ${saving?'disabled':''}><label>What are you sharing?<select class="form-control" name="kind">${PORTAL_KINDS.map(([kind,label])=>`<option value="${kind}"${draft.kind===kind?' selected':''}>${label}</option>`).join('')}</select></label>
        <label>Title<input class="form-control" name="title" required maxlength="160" value="${escape(draft.title)}"></label>
        <label>Client-facing text<textarea class="form-control" name="body" rows="10" maxlength="30000">${escape(draft.body)}</textarea></label>
        <label>Shared links, one per line<textarea class="form-control" name="links" rows="3">${escape(draft.links.join('\n'))}</textarea></label>
        <div class="portal-editor-actions"><button class="btn btn-ghost" type="button" data-portal-import>Use saved brand brief</button><button class="btn btn-ghost" type="button" data-portal-cancel>Cancel</button><button class="btn btn-primary" type="submit">${saving?'Publishing...':draft.revision?'Publish changes':'Publish to client'}</button></div></fieldset>
        </form>`);
    }
    root.querySelectorAll('[data-portal-new],[data-portal-edit],[data-portal-unpublish],[data-portal-more]').forEach(button=>{button.disabled=saving;});
  }
  async function load(id,append=false) {
    const context=ctx(),token=++request,owner=context.userId;
    selected=id;loading=true;error='';
    if(!append){loaded=false;items=[];draft=null;dirty=false;}
    render();
    try {
      const rows=await repository.list(id,owner,append?items.length:0);
      if(token!==request||ctx().userId!==owner)return;
      items=append?[...items,...rows]:rows;more=rows.length===PORTAL_PAGE_SIZE;loaded=true;
    } catch(cause) {if(token===request&&ctx().userId===owner){error=cause.message;items=[];loaded=false;}}
    if(token===request&&ctx().userId===owner){loading=false;render();}
  }
  async function mutate(operation) {
    if(saving||!editable())return;
    saving=true;render();const token=request,owner=ctx().userId;
    try {
      await operation(owner);
      if(token!==request||ctx().userId!==owner)return;
      saving=false;await load(selected);
    } catch(cause) {
      if(token!==request||ctx().userId!==owner)return;
      saving=false;render();message(cause.message||'Unable to save. Your draft is preserved.');
    }
  }
  root.addEventListener('input',event=>{
    if(!saving&&editable()&&event.target.closest('form')) {
      dirty=true;
      const form=root.querySelector('form');
      draft={...draft,title:form.elements.title.value,body:form.elements.body.value,
        kind:form.elements.kind.value,links:form.elements.links.value.split(/\r?\n/)};
    }
  });
  root.ownerDocument.defaultView.addEventListener('beforeunload',event=>{if(dirty||saving){event.preventDefault();event.returnValue='';}});
  root.addEventListener('change',event=>{
    if(event.target.matches('[data-portal-client]')) {
      if(canLeave())void load(event.target.value);else event.target.value=selected;
    }
  });
  root.addEventListener('submit',event=>{
    event.preventDefault();if(saving||!editable())return;
    try {
      const document=readDraft();draft={...draft,...document};
      if(!confirmPublish('Publish this exact copy and its links to all portal contacts for this client?'))return;
      void mutate(owner=>repository.publish(selected,draft.id,draft.revision,document,owner));
    } catch(cause) {message(cause.message);}
  });
  root.addEventListener('click',async event=>{
    const button=event.target.closest('button');if(!button||saving)return;
    if(button.matches('[data-portal-refresh]')&&canLeave()) {await load(selected);return;}
    if(button.matches('[data-portal-more]')&&canLeave()) {await load(selected,true);return;}
    if(!editable())return;
    if(button.matches('[data-portal-new]')&&canLeave()){draft=fresh();dirty=false;render();root.querySelector('[name="title"]').focus();}
    if(button.dataset.portalEdit&&canLeave()){draft=structuredClone(items.find(item=>item.id===button.dataset.portalEdit));dirty=false;render();root.querySelector('[name="title"]').focus();}
    if(button.matches('[data-portal-cancel]')&&canLeave()){draft=null;dirty=false;render();}
    if(button.dataset.portalUnpublish) {
      if(!canLeave()||!confirmPublish('Remove this shared copy from the client portal? This cannot undo anything already read or downloaded.'))return;
      const item=items.find(entry=>entry.id===button.dataset.portalUnpublish);
      await mutate(owner=>repository.unpublish(item.id,item.revision,owner));
    }
    if(button.matches('[data-portal-import]')&&canLeave()) {
      const token=request,owner=ctx().userId,id=selected;
      saving=true;render();
      try {
        const source=await loadOnboarding(id,owner);
        if(token!==request||owner!==ctx().userId)return;
        draft={...draft,...onboardingSummary(source)};dirty=true;saving=false;render();message('Review this text before publishing. Resource links were not imported.');
      } catch(cause) {if(token===request&&owner===ctx().userId){saving=false;render();message(cause.message);}}
    }
  });
  return {
    show(clientId) {
      const context=ctx();
      if(actor!==context.userId){this.reset();actor=context.userId;}
      const next=clientId||selected||context.clients[0]?.id||'';
      if(!context.clients.some(client=>client.id===next)){request++;selected='';items=[];draft=null;dirty=false;render();return;}
      if(next!==selected||!loaded&&!loading)void load(next);
      else if(!editable()&&draft){draft=null;dirty=false;render();}
    },
    async refresh() {if(!canLeave())return;if(selected)await load(selected);else this.show();},
    canLeave,
    get clientId() {return selected;},
    reset() {request++;actor='';selected='';items=[];draft=null;dirty=false;saving=false;loaded=false;loading=false;error='';root.replaceChildren();},
  };
}
