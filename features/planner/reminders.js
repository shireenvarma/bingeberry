import {escapeTaskText as e} from '../../task-content.js';
import {plannerDateLabel} from './model.js';

const PAGE_SIZE=12;
const chronological=(a,b)=>a.date.localeCompare(b.date)||(a.time||'').localeCompare(b.time||'')||a.title.localeCompare(b.title);

export function createReminderList({root,load,check,open,getContext,onChange}) {
  let key,serial=0,entries=[],loading=false,loadError='',saveError='',showCompleted=false;
  const limits={pending:PAGE_SIZE,completed:PAGE_SIZE},saving=new Set();
  const listeners=new root.ownerDocument.defaultView.AbortController();
  const options={signal:listeners.signal};

  function render(focus) {
    const {brandName,today}=getContext();
    const pending=entries.filter(item=>!item.checked),completed=entries.filter(item=>item.checked);
    if(!completed.length)showCompleted=false;
    const list=(rows,group)=>`<ul class="task-reminder-list">${rows.slice(0,limits[group]).map(item=>`
      <li class="task-reminder-row" ${item.checked?'data-checked':''}>
        <input type="checkbox" class="ck" aria-label="${item.checked?'Reopen':'Complete'} reminder: ${e(item.title)}" data-reminder-check="${e(item.id)}"${item.checked?' checked':''}${saving.has(item.id)?' disabled':''}>
        <button type="button" class="task-open-button" data-reminder-entry="${e(item.id)}">${e(item.title)}</button>
        <small>${!item.checked&&item.date<today?'<strong>Overdue</strong> &middot; ':''}${e(plannerDateLabel(item.date))}${item.time?` &middot; ${e(item.time.slice(0,5))}`:''}${item.clientId?` &middot; ${e(brandName(item.clientId))}`:''}</small>
      </li>`).join('')}</ul>${rows.length>limits[group]?`<button type="button" class="btn btn-ghost btn-sm" data-reminder-more="${group}">Show more ${group}</button>`:''}`;
    root.querySelector('[data-reminder-count]').textContent=loading||loadError?'':`${pending.length} pending`;
    root.querySelector('[data-reminder-error]').textContent=saveError;
    const content=root.querySelector('[data-reminder-list]');
    content.innerHTML=loading?'<p class="form-hint" role="status">Loading reminders...</p>':loadError?
      `<p class="form-hint" role="status">${e(loadError)} <button type="button" class="btn btn-ghost btn-sm" data-reminder-retry>Retry</button></p>`:
      `${pending.length?list(pending,'pending'):'<p class="form-hint" data-reminder-empty tabindex="-1">No pending reminders.</p>'}
      ${completed.length?`<details class="task-reminder-completed"${showCompleted?' open':''}>
        <summary>Completed <span>${completed.length}</span></summary>${list(completed,'completed')}
      </details>`:''}`;
    const disclosure=content.querySelector('details');
    if(disclosure)disclosure.ontoggle=()=>{showCompleted=disclosure.open;};
    if(focus&&!root.hidden) {
      const controls=[...content.querySelectorAll('[data-reminder-check]')];
      const reopened=controls.find(control=>control.dataset.reminderCheck===focus.id&&!control.checked);
      (focus.checked?(controls.find(control=>!control.checked)||disclosure?.querySelector('summary')):reopened
        ||controls.find(control=>!control.checked)||content.querySelector('[data-reminder-empty]'))?.focus();
    }
  }

  async function refresh(force=false) {
    const {actor,revision,today}=getContext();
    if(root.hidden||!actor)return;
    const next=JSON.stringify([actor,revision,today]);
    if(!force&&next===key)return;
    key=next;const token=++serial;
    loading=true;loadError='';saveError='';render();
    try {
      const rows=await load(actor);
      if(token===serial&&actor===getContext().actor)entries=rows.filter(item=>item.kind==='reminder').sort(chronological);
    } catch(error) {
      if(token===serial&&actor===getContext().actor)loadError=error.message||'Could not load your reminders.';
    } finally {
      if(token===serial&&actor===getContext().actor){loading=false;render();}
    }
  }

  root.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-reminder-retry')){void refresh(true);return;}
    const group=button.dataset.reminderMore;
    if(group){
      const offset=limits[group];limits[group]+=PAGE_SIZE;render();
      const selector=group==='completed'?'.task-reminder-completed [data-reminder-check]':'.task-reminder-row:not([data-checked]) [data-reminder-check]';
      root.querySelectorAll(selector)[offset]?.focus();return;
    }
    const item=entries.find(row=>row.id===button.dataset.reminderEntry);
    if(item)open(item);
  },options);
  root.addEventListener('change',event=>{
    const input=event.target,id=input.dataset.reminderCheck;
    if(!id||saving.has(id))return;
    const {actor}=getContext(),item=entries.find(row=>row.id===id),checked=input.checked;
    if(!item||!actor)return;
    saving.add(id);input.disabled=true;saveError='';
    const hadFocus=()=>root.ownerDocument.activeElement===input||root.ownerDocument.activeElement===root.ownerDocument.body;
    void check(actor,id,checked).then(()=>{
      if(listeners.signal.aborted||actor!==getContext().actor)return;
      const before=getContext();
      onChange();
      if(!loading&&!loadError&&key===JSON.stringify([actor,before.revision,before.today])){
        entries=entries.map(row=>row.id===id?{...row,checked}:row);
        const {revision,today}=getContext();key=JSON.stringify([actor,revision,today]);
      } else {
        void refresh(true);return;
      }
      saving.delete(id);render(hadFocus()?{id,checked}:null);
    }).catch(error=>{
      if(listeners.signal.aborted||actor!==getContext().actor)return;
      saveError=error.message||'Could not update the reminder.';
      saving.delete(id);render(hadFocus()?{id,checked:item.checked}:null);
    }).finally(()=>saving.delete(id));
  },options);
  return {refresh,dispose(){serial++;listeners.abort();}};
}
