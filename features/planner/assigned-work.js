import {escapeTaskText as e} from '../../task-content.js';
import {ENTRY_KINDS,plannerDateLabel} from './model.js';

export function assignedWork({root,load,check,open,getContext,onChange}) {
  let key, serial=0, entries=[], loading=false, failure='',limit=12;
  const listeners=new root.ownerDocument.defaultView.AbortController();
  const options={signal:listeners.signal};
  function render() {
    const {brandName}=getContext();
    root.querySelector('[data-assigned-work-list]').innerHTML=loading?'<p role="status">Loading assignments...</p>':
      failure?`<p role="status">${e(failure)} <button type="button" class="btn btn-ghost btn-sm" data-assigned-action="retry">Retry</button></p>`:
      !entries.length?'<p>No calendar items assigned to you.</p>':`
      <ul class="assigned-work-list">${entries.slice(0,limit).map(item=>`<li${item.checked?' data-checked':''}>
        ${item.kind==='reminder'?`<input type="checkbox" class="ck" aria-label="Complete reminder: ${e(item.title)}" data-assigned-check="${e(item.id)}"${item.checked?' checked':''}>`:''}
        <button type="button" class="task-open-button" data-assigned-entry="${e(item.id)}">${e(item.title)}</button>
        <small>${e(ENTRY_KINDS[item.kind])} &middot; ${e(plannerDateLabel(item.date))}${item.time?` &middot; ${e(item.time.slice(0,5))}`:''}
          &middot; ${e(brandName(item.clientId))}</small></li>`).join('')}</ul>
      ${entries.length>limit?'<button type="button" class="btn btn-ghost btn-sm" data-assigned-action="more">Show more</button>':''}`;
  }
  async function refresh(force=false) {
    const {actor,revision,today}=getContext();
    if(!root.open || root.hidden || !actor)return;
    const next=JSON.stringify([actor,revision,today]);
    if(!force && next===key)return;
    key=next;const token=++serial;
    loading=true;failure='';render();
    try {
      const rows=await load(actor,today);
      if(token===serial && actor===getContext().actor)entries=rows.sort((a,b)=>
        Number(Boolean(a.checked))-Number(Boolean(b.checked)) || a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    } catch(error) {
      if(token===serial && actor===getContext().actor)failure=error.message||'Could not load your assignments.';
    } finally {
      if(token===serial && actor===getContext().actor){loading=false;render();}
    }
  }
  root.addEventListener('toggle',()=>{void refresh();},options);
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    if(button.dataset.assignedAction==='retry'){void refresh(true);return;}
    if(button.dataset.assignedAction==='more'){limit+=12;render();return;}
    const item=entries.find(row=>row.id===button.dataset.assignedEntry);
    if(item)open(item);
  },options);
  root.addEventListener('change',event=>{
    const input=event.target,id=input.dataset.assignedCheck;
    if(!id)return;
    const {actor}=getContext();
    const item=entries.find(row=>row.id===id && row.kind==='reminder');
    if(!item || !actor)return;
    input.disabled=true;
    void check(actor,id,input.checked).then(()=>{
      if(actor===getContext().actor){onChange();void refresh(true);}
    }).catch(error=>{
      if(actor===getContext().actor){failure=error.message||'Could not update reminder.';render();}
    });
  },options);
  return {refresh,dispose(){serial++;listeners.abort();}};
}
