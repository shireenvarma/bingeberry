import {escapeTaskText as escape} from '../../../task-content.js';
import {IDEA_PAGE_SIZE} from './repository.js';

const maxReferences=10,maxUrlLength=2048;
const blank = () => ({id:null,revision:0,title:'',note:'',reference_urls:[],reference_input:''});

function referenceLink(value) {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch { return null; }
}

function parseReferences(draft) {
  const input=draft.reference_input.trim();
  // Do not split a comma inside an existing URL if the field was left alone.
  const links=input===draft.reference_urls.join(', ') ? draft.reference_urls : input.split(',').map(url=>url.trim()).filter(Boolean);
  if (links.length>maxReferences) throw new Error(`Add up to ${maxReferences} links, separated by commas.`);
  const invalid=links.findIndex(url=>url.length>maxUrlLength || !referenceLink(url));
  if (invalid!==-1) throw new Error(`Reference link ${invalid+1} is invalid. Use complete http or https URLs, separated by commas.`);
  return links;
}

export function createIdeaStation({root,repository,getContext,confirmDiscard,confirmDelete,onLocationChange=()=>{}}) {
  let actor,clientId='',generation=0,ideas=[],offset=0,more=false,loading=false,busy=false,error='',message='';
  let draft=blank(),dirty=false,detailsOpen=false,loaded=false;
  const current = () => getContext().clients.find(client=>client.id===clientId);
  const canEdit = idea => idea.created_by===actor || getContext().canManage(clientId);
  const stillCurrent = (token,owner,client) => token===generation && actor===owner && clientId===client &&
    getContext().userId===owner && Boolean(current());

  function clearDraft() { draft=blank();dirty=false;detailsOpen=false; }
  function canLeave() {
    if (busy || (dirty && !confirmDiscard())) return false;
    if (dirty || draft.revision>0) {clearDraft();render();}
    return true;
  }

  function render() {
    const clients = getContext().clients;
    const client = current();
    if (!client) {
      root.innerHTML='<div class="card idea-empty"><h3>No clients available</h3><p>Add a client or ask an admin to assign you to one before capturing ideas.</p></div>';
      return;
    }
    const disabled = busy || loading ? ' disabled' : '';
    const editing = draft.revision>0;
    root.innerHTML=`<div class="idea-toolbar">
      <label class="idea-field idea-client">Client<select class="form-control" data-idea-client${busy?' disabled':''}>${clients.map(item=>`<option value="${escape(item.id)}"${item.id===clientId?' selected':''}>${escape(item.name)}</option>`).join('')}</select></label>
      <button class="btn btn-ghost" type="button" data-idea-refresh${disabled}>Refresh ideas</button>
    </div>
    <p class="idea-message" data-idea-message role="status">${escape(error || message || (loading?'Loading ideas...':''))}</p>
    ${loaded?`<form class="card idea-capture">
      <h3>${editing?'Edit idea':'Capture an idea'}</h3>
      <p>${editing?'Changes stay private to your team.':'Save a hook or concept now. Add detail when you have it.'}</p>
      <fieldset${disabled}>
        <label class="idea-field">Title or hook<input class="form-control" name="title" maxlength="180" placeholder="A behind-the-scenes reel for launch day" value="${escape(draft.title)}" required></label>
        <details data-idea-details${detailsOpen?' open':''}>
          <summary>Notes and reference links <span>(optional)</span></summary>
          <label class="idea-field">Notes<textarea class="form-control" rows="3" name="note" maxlength="4000" placeholder="What should the audience take away?">${escape(draft.note)}</textarea></label>
          <label class="idea-field">Reference links<textarea class="form-control" rows="2" name="reference_input" maxlength="${maxReferences*(maxUrlLength+2)}" aria-describedby="idea-reference-help" placeholder="https://pin.it/abc, https://pin.it/xyz">${escape(draft.reference_input)}</textarea></label>
          <p class="idea-field-hint" id="idea-reference-help">Separate links with commas. Example: https://pin.it/abc, https://pin.it/xyz</p>
        </details>
        <div class="idea-actions"><button class="btn btn-primary" type="submit">${editing?'Save changes':'Save idea'}</button>${editing?'<button class="btn btn-ghost" type="button" data-idea-cancel>Cancel</button>':''}</div>
      </fieldset>
    </form>
    <section class="idea-feed" aria-label="Draft ideas"><h3>Draft ideas</h3>
      ${ideas.length?ideas.map(idea=>{
        const links=idea.reference_urls.map(referenceLink).filter(Boolean);
        return `<article class="card idea-card">
          <h4>${escape(idea.title)}</h4>
          ${idea.note.length>240?`<details><summary>Read notes</summary><p class="idea-note">${escape(idea.note)}</p></details>`:idea.note?`<p class="idea-note">${escape(idea.note)}</p>`:''}
          ${links.length?`<ul class="idea-reference-list" aria-label="Reference links">${links.map((link,index)=>`<li><a class="idea-reference" href="${escape(link.href)}" target="_blank" rel="noopener noreferrer">Reference ${index+1} (${escape(link.hostname)})</a></li>`).join('')}</ul>`:''}
          ${canEdit(idea)?`<div class="idea-actions"><button class="btn btn-ghost btn-sm" type="button" data-idea-edit="${escape(idea.id)}"${disabled}>Edit idea</button><button class="btn btn-danger btn-sm" type="button" data-idea-delete="${escape(idea.id)}"${disabled}>Delete idea</button></div>`:''}
        </article>`;
      }).join(''):'<div class="card idea-empty"><h4>No ideas yet</h4><p>Capture your first idea above. Nothing here is shared with clients.</p></div>'}
    </section>
    ${more?`<button class="btn btn-ghost" type="button" data-idea-more${disabled}>Load more ideas</button>`:''}`:''}`;
  }

  async function load(append=false) {
    const owner=actor,client=clientId,token=++generation,from=append?offset:0;
    if (!append) {ideas=[];offset=0;more=false;loaded=false;}
    error='';loading=true;render();
    try {
      const result=await repository.list(client,owner,from);
      if (!stillCurrent(token,owner,client)) return;
      const existing=new Set(ideas.map(idea=>idea.id));
      ideas.push(...result.filter(idea=>!existing.has(idea.id)));
      offset=from+result.length;more=result.length===IDEA_PAGE_SIZE;loaded=true;
    } catch (cause) { if (stillCurrent(token,owner,client)) error=cause.message; }
    finally { if (stillCurrent(token,owner,client)) {loading=false;render();} }
  }

  function switchTo(next) {
    clientId=next;message='';error='';clearDraft();
    onLocationChange();
    if (next) void load();
    else {generation++;ideas=[];offset=0;more=false;loading=false;loaded=false;render();}
  }

  async function mutate(operation, success, resetDraft) {
    const owner=actor,client=clientId,token=++generation;
    busy=true;error='';message='Saving...';render();
    try {
      await operation(client,owner);
      if (!stillCurrent(token,owner,client)) return;
      busy=false;message=success;
      if (resetDraft) clearDraft();
      await load();
    } catch (cause) {
      if (stillCurrent(token,owner,client)) {busy=false;error=cause.message;message='';render();}
    }
  }

  function capture(form) {
    for (const field of ['title','note','reference_input']) draft[field]=form.elements[field].value;
    detailsOpen=form.querySelector('[data-idea-details]').open;
    dirty=true;
  }

  root.addEventListener('input',event=>{
    if (event.target.form && !busy) capture(event.target.form);
  });
  root.addEventListener('change',event=>{
    if (!event.target.matches('[data-idea-client]')) return;
    if (!canLeave()) {event.target.value=clientId;return;}
    switchTo(event.target.value);
  });
  root.addEventListener('submit',event=>{
    event.preventDefault();
    if (busy || loading || !current()) return;
    capture(event.target);
    const title=draft.title.trim();
    let reference_urls;
    try {
      if (!title || title.length>180) throw new Error('Enter a title or hook of up to 180 characters.');
      if (draft.note.length>4000) throw new Error('Keep notes within 4,000 characters.');
      reference_urls=parseReferences(draft);
    } catch (cause) {
      root.querySelector('[data-idea-message]').textContent=cause.message;
      return;
    }
    draft.id ||= crypto.randomUUID();
    const {id,revision,note}=draft;
    const payload={id,revision,note,title,reference_urls};
    void mutate((id,owner)=>repository.save(id,owner,payload),'Idea saved.',true);
  });
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (!button || busy || loading || !current()) return;
    if (button.matches('[data-idea-refresh]')) { if(canLeave()) {message='';void load();} return; }
    if (button.matches('[data-idea-more]')) {void load(true);return;}
    if (button.matches('[data-idea-cancel]')) {if(canLeave())render();return;}
    const idea=ideas.find(item=>item.id===(button.dataset.ideaEdit || button.dataset.ideaDelete));
    if (!idea || !canEdit(idea)) return;
    if (button.dataset.ideaEdit && canLeave()) {
      draft={...idea,reference_input:idea.reference_urls.join(', ')};detailsOpen=Boolean(idea.note || idea.reference_urls.length);error='';message='';render();root.querySelector('[name="title"]').focus();
    }
    if (button.dataset.ideaDelete && confirmDelete()) {
      void mutate((id,owner)=>repository.remove(id,owner,idea),'Idea deleted.',draft.id===idea.id);
    }
  });

  const warnBeforeLeaving = event => { if(dirty || busy) {event.preventDefault();event.returnValue='';} };
  root.ownerDocument.defaultView.addEventListener('beforeunload',warnBeforeLeaving);
  return {
    get clientId() {return clientId;},
    canLeave,
    show(preferred,{refresh=false}={}) {
      const {userId,clients}=getContext();
      const changedActor=actor!==userId;
      if (changedActor) {actor=userId;clientId='';busy=false;}
      const next=clients.find(client=>client.id===(preferred || clientId))?.id || clients[0]?.id || '';
      if (changedActor || next!==clientId || !root.hasChildNodes()) {busy=false;switchTo(next);}
      else if (next && refresh && !busy && !dirty) {message='';void load();}
    },
    dispose() {
      generation++;actor=undefined;clearDraft();busy=false;root.replaceChildren();
      root.ownerDocument.defaultView.removeEventListener('beforeunload',warnBeforeLeaving);
    },
  };
}
