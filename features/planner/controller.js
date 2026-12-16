import {localDate} from '../../app-utils.js';
import {ENTRY_KINDS,PLANNER_VIEWS,googleMeetUrl,isPlannerDate,plannerWindow,projectCalendarTasks,projectRecurring,shiftPlannerWindow} from './model.js';
import {CALENDAR_LAYERS,calendarColor} from './calendar-options.js';
import {plannerDetails,plannerForm,plannerSurface} from './view.js';
import {addSavedGuest,hasGuests,invitableKinds,readGuestFields,showGuestContacts} from './guest-invitations.js';

export function createPlanner({root,repository,getContext,getTasks,openTask,addTask,addSocial,
  listContent=async()=>[],openContent=()=>{},getTemplates=()=>[],openSeries=()=>{},
  onChanged=()=>{},getCursor=()=>null,setCursor=()=>{},locked=false,today=localDate}) {
  const doc=root.ownerDocument;
  const browser=doc.defaultView;
  const listeners=new browser.AbortController();
  const events={signal:listeners.signal};
  const surface=doc.createElement('div');
  const dialog=doc.createElement('dialog');
  dialog.className='planner-dialog';
  dialog.setAttribute('aria-label','Calendar entry');
  root.replaceChildren(surface,dialog);
  const state={date:today(),view:browser.matchMedia?.('(max-width: 640px)').matches?'day':'month',kind:'all',client:'',holidays:'all'};
  let actor,access,cacheKey=null,serial=0,entries=[],saved=[],loading=false,error='';
  let draft=null,dirty=false,pending=false,source=null;
  const validActor=()=>!events.signal.aborted && actor===getContext().actor;
  const canEdit=entry=>{
    const ctx=getContext();
    return entry && (ctx.admin || (entry.creator===actor && (!entry.clientId || ctx.clients.some(client=>client.id===entry.clientId))));
  };

  function render() {
    const ctx=getContext();
    const window=plannerWindow(state.date,state.view);
    const sourceTasks=getTasks(window);
    const scope={...window,actor:ctx.actor,admin:ctx.admin&&!ctx.mine,client:state.client};
    const tasks=projectCalendarTasks(sourceTasks,scope);
    const future=projectRecurring(getTemplates(),sourceTasks,{...scope,today:today(),saved});
    const visible=[...entries,...tasks,...future].sort((a,b)=>(a.time||'').localeCompare(b.time||'') || a.title.localeCompare(b.title));
    const active=doc.activeElement;
    const focusKey=surface.contains(active) && ['plannerSelect','plannerSpan','plannerAction','plannerAdd','plannerDay','plannerItem','plannerTask','plannerContent','plannerCheck']
      .find(key=>active.dataset[key]!==undefined);
    surface.innerHTML=plannerSurface({ctx,state,window,today:today(),entries:visible,loading,error,locked});
    if(focusKey) [...surface.querySelectorAll('select,button,[data-planner-check]')].find(el=>el.dataset[focusKey]===active.dataset[focusKey])
      ?.focus({preventScroll:true});
  }

  function update({force=false,focusCheck}={}) {
    const {actor:user,admin,manager,clients,revision,mine}=getContext();
    const role=admin?'admin':manager?'manager':'team';
    if (actor!==user || access!==role) {
      close(false);actor=user;access=role;entries=[];cacheKey=null;serial++;
    }
    if (state.client!=='personal' && !clients.some(client=>client.id===state.client)) state.client='';
    const {first,last}=plannerWindow(state.date,state.view);
    const client=state.client;
    const key=JSON.stringify([actor,admin,revision,mine,client,first,last]);
    if(!actor || (locked && !client)) {entries=[];render();return;}
    if(!force && key===cacheKey){render();return;}
    cacheKey=key;
    const token=++serial;
    loading=true;error='';entries=[];saved=[];render();
    void (async()=>{
      try {
        const scope={first,last,client,mine};
        const results=await Promise.allSettled([repository.list(user,scope),listContent(user,scope,admin&&!mine),
          getTemplates().length?repository.savedOccurrences(user,scope):[]]);
        if(token!==serial || !validActor())return;
        entries=results.slice(0,2).flatMap(result=>result.status==='fulfilled'?result.value:[]);
        saved=results[2].status==='fulfilled'?results[2].value:[];
        const failed=results.find(result=>result.status==='rejected');
        if(failed)throw failed.reason;
      } catch(cause) {
        if(token===serial && validActor()) {
          error=['42P01','PGRST205'].includes(cause?.code)
            ? 'Calendar setup is incomplete. Apply 20261207_work_planner.sql in Supabase.'
            : cause?.message || 'Could not load scheduled items.';
        }
      } finally {
        if(token===serial && validActor()){
          loading=false;render();
          if(focusCheck && doc.activeElement===doc.body){
            [...surface.querySelectorAll('[data-planner-check]')].find(el=>el.dataset.plannerCheck===focusCheck)?.focus({preventScroll:true});
          }
        }
      }
    })();
  }

  function warnUnload(event) {event.preventDefault();event.returnValue=true;}

  function close(restore=true) {
    if(dialog.open)dialog.close();
    dialog.replaceChildren();draft=null;dirty=false;pending=false;
    browser.removeEventListener('beforeunload',warnUnload);
    if(restore && source?.isConnected) source.focus({preventScroll:true});
    source=null;
  }

  function canLeave() {
    if(!dialog.open)return true;
    if(pending || (dirty && !browser.confirm('Discard your unsaved calendar entry?')))return false;
    close();
    return true;
  }

  function adjustForm(form) {
    const {elements}=form;
    const kind=elements.kind.value;
    const social=kind==='social' && !draft.version;
    const task=kind==='task' || (social && elements.socialStage.value==='brief');
    const fields=form.querySelector('fieldset');
    fields.hidden=fields.disabled=task || social;
    const socialControls=form.querySelector('[data-planner-social]');
    if(socialControls)socialControls.hidden=!social;
    form.querySelector('[data-planner-task-note]').hidden=!task;
    form.querySelector('[data-planner-format]').hidden=kind!=='social';
    form.querySelector('[data-planner-reminder-note]').hidden=kind!=='reminder';
    form.querySelector('[data-planner-meet]').hidden=elements.meetingUrl.disabled=kind!=='meeting';
    const ctx=getContext();
    const guests=form.querySelector('[data-work-guests]');
    const brand=ctx.clients.find(client=>client.id===(locked?draft.clientId:elements.client.value));
    guests.hidden=!invitableKinds.has(kind);
    showGuestContacts(guests,brand,ctx.admin||ctx.manager);
    const canAssign=ctx.admin || (ctx.manager && Boolean(elements.client?.value || (locked && draft.clientId)));
    elements.assignees.disabled=!canAssign;
    form.querySelector('[aria-describedby="planner-assignment-hint"]')?.parentElement.toggleAttribute('hidden',!canAssign);
    form.querySelector('#planner-assignment-hint').hidden=!canAssign;
    form.querySelector('[type="submit"]').textContent=task?'Continue to task':social?'Continue to content':'Save entry';
  }

  function paintForm(entry) {
    draft=entry;
    dialog.innerHTML=plannerForm(getContext(),entry,locked);
    const form=dialog.querySelector('form');
    adjustForm(form);
    form.querySelector(entry.version?'[name="title"]':'[name="kind"]').focus({preventScroll:true});
  }

  async function open(entry,trigger) {
    source=trigger;
    dirty=false;
    if (entry.version) {
      draft=entry;
      dialog.innerHTML=plannerDetails(entry,getContext(),false,true);
      dialog.showModal();
      try {
        const latest=await repository.get(actor,entry.id);
        if(dialog.open && draft===entry && validActor()) {
          draft=latest;
          dialog.innerHTML=plannerDetails(latest,getContext(),canEdit(latest));
          dialog.querySelector('[data-planner-dialog="close"]').focus({preventScroll:true});
        }
      } catch(cause) {
        if(dialog.open && draft===entry && validActor()) {
          dialog.querySelector('[data-planner-detail-loading]')?.remove();
          const message=dialog.querySelector('[data-planner-error]');
          message.textContent=cause?.message || 'Could not load this entry.';
          message.hidden=false;
        }
      }
    } else {
      draft=entry;
      paintForm(entry);
      dialog.showModal();
      dialog.querySelector('[name="kind"]').focus({preventScroll:true});
    }
  }

  async function mutate(entry,operation) {
    const owner=actor;
    pending=true;
    browser.addEventListener('beforeunload',warnUnload);
    const controls=[...dialog.querySelectorAll('button,input,select,textarea')].filter(el=>!el.disabled);
    controls.forEach(el=>{el.disabled=true;});
    try {
      await operation(owner,entry);
      if(owner!==actor || !validActor())return;
      close();
      await onChanged(entry);
      if(owner!==actor || !validActor())return;
      update();
    } catch(cause) {
      if(owner===actor && validActor()) {
        const message=dialog.querySelector('[data-planner-error]');
        if(message) {
          message.textContent=cause?.message || 'Could not save calendar entry.';
          message.hidden=false;
        }
      }
    } finally {
      if(owner===actor && validActor()) {
        pending=false;
        controls.forEach(el=>{el.disabled=false;});
        if(!dirty) browser.removeEventListener('beforeunload',warnUnload);
      }
    }
  }

  surface.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button || !validActor())return;
    const {plannerTask,plannerItem,plannerContent,plannerAdd,plannerAction,plannerDay,plannerSeries,plannerSpan}=button.dataset;
    if(plannerSpan && locked && Object.hasOwn(PLANNER_VIEWS,plannerSpan)){
      if(state.view!==plannerSpan){state.view=plannerSpan;setCursor(state.date,state.view);update();}
      return;
    }
    if(plannerSeries){openSeries(plannerSeries);return;}
    if(plannerTask){openTask(plannerTask,button);return;}
    if(plannerContent){const entry=entries.find(item=>item.id===plannerContent && item.content);if(entry)openContent(entry);return;}
    if(plannerItem) {
      const item=entries.find(entry=>entry.id===plannerItem);
      if(item)void open(item,button);
      return;
    }
    if(plannerAdd && isPlannerDate(plannerAdd)) {
      void open({id:browser.crypto.randomUUID(),date:plannerAdd,clientId:state.client==='personal'?'':state.client,kind:'task',assignees:[actor]},button);
      return;
    }
    if(plannerDay && isPlannerDate(plannerDay)){
      state.view='day';state.date=plannerDay;setCursor(state.date,state.view);update();return;
    }
    if(plannerAction==='retry'){update({force:true});return;}
    if(plannerAction==='today')state.date=today();
    if(plannerAction==='previous' || plannerAction==='next'){
      const day=shiftPlannerWindow(state.date,state.view,plannerAction==='next'?1:-1);
      if(!isPlannerDate(day))return;
      state.date=day;
    }
    if(plannerAction){setCursor(state.date,state.view);update();}
  },events);

  surface.addEventListener('change',event=>{
    const check=event.target.dataset.plannerCheck;
    if(check) {
      const input=event.target,owner=actor;
      const hadFocus=doc.activeElement===input;
      input.disabled=true;
      void repository.setChecked(owner,check,input.checked).then(()=>{
        if(validActor() && owner===actor){
          onChanged();
          update({focusCheck:hadFocus && [input,doc.body].includes(doc.activeElement)?check:null});
        }
      }).catch(cause=>{
        if(validActor() && owner===actor){error=cause.message||'Could not update the reminder.';render();}
      });
      return;
    }
    const {plannerSelect}=event.target.dataset;
    const {value}=event.target;
    if(plannerSelect==='view' && Object.hasOwn(PLANNER_VIEWS,value)){
      state.view=value;setCursor(state.date,state.view);
    }
    else if(plannerSelect==='kind' && (value==='all' || Object.hasOwn(ENTRY_KINDS,value)))state.kind=value;
    else if(plannerSelect==='holidays' && Object.hasOwn(CALENDAR_LAYERS,value))state.holidays=value;
    else if(plannerSelect==='client' && !locked)state.client=value;
    else return;
    update();
  },events);

  dialog.addEventListener('cancel',event=>{event.preventDefault();canLeave();},events);
  dialog.addEventListener('input',()=>{
    dirty=true;
    browser.addEventListener('beforeunload',warnUnload);
  },events);
  dialog.addEventListener('change',event=>{if(event.target.form)adjustForm(event.target.form);},events);
  dialog.addEventListener('click',event=>{
    if(pending)return;
    if(event.target.closest('[data-use-guest-contact]')){
      addSavedGuest(event.target.closest('[data-work-guests]'));
      return;
    }
    const action=event.target.closest('button')?.dataset.plannerDialog;
    if(action==='close')canLeave();
    if(action==='edit'&&canEdit(draft))paintForm(draft);
    if(action==='delete'&&canEdit(draft)) {
      const message=draft.kind==='meeting'
        ? 'Cancel this meeting? Pending reminders will stop and guests already notified about an upcoming meeting will be emailed.'
        : 'Delete this calendar entry?';
      if(browser.confirm(message))void mutate(draft,repository.remove);
    }
  },events);
  dialog.addEventListener('submit',event=>{
    event.preventDefault();
    if(pending || !draft || !validActor())return;
    const {elements}=event.target;
    const date=elements.date.value;
    if(!isPlannerDate(date))return;
    const clientId=locked?state.client:elements.client.value;
    const kind=elements.kind.value;
    if(kind==='task') {
      const button=source;
      close(false);addTask(clientId,date,button);
      return;
    }
    if(kind==='social' && !draft.version) {
      if(!clientId) {
        const message=event.target.querySelector('[data-planner-error]');
        message.textContent='Choose a brand for this social media entry.';message.hidden=false;
        return;
      }
      const stage=elements.socialStage.value, format=elements.socialFormat.value;
      close(false);addSocial({clientId,date,stage,format});
      return;
    }
    const assignees=elements.assignees.disabled?[]:[...elements.assignees.selectedOptions].map(option=>option.value);
    const entry={...draft,clientId,kind,date,title:elements.title.value.trim(),time:elements.time.value,
      brief:elements.brief.value.trim(),refs:elements.refs.value.trim(),format:elements.format.value,
      calendarColor:calendarColor(elements.color.value),clearColor:Boolean(draft.calendarColor&&!elements.color.value),
      assignees:assignees.length?assignees:[actor]};
    if(!entry.title){elements.title.focus();return;}
    try {
      entry.meetingUrl=kind==='meeting'?googleMeetUrl(elements.meetingUrl.value):'';
      entry.meetingUrlChanged=entry.meetingUrl!==(draft.meetingUrl||'');
      entry.guestChanges=readGuestFields(event.target.querySelector('[data-work-guests]'),draft.guests||undefined);
      if(invitableKinds.has(kind)&&hasGuests(entry.guestChanges||draft.guests)&&!entry.time) {
        elements.time.focus();
        throw new Error('Choose a time before emailing members.');
      }
    } catch(cause) {
      const message=event.target.querySelector('[data-planner-error]');
      message.textContent=cause.message;message.hidden=false;
      return;
    }
    void mutate(entry,repository.save);
  },events);
  return {
    get date() {return state.date;},
    openEntry(entry) {if(entry && validActor() && !dialog.open)void open(entry,doc.activeElement);},
    show(clientId) {
      if(locked)state.client=clientId;
      const cursor=getCursor();
      if(cursor){state.date=cursor.date;state.view=cursor.view;}
      update();
    },
    canLeave,
    dispose() {serial++;listeners.abort();close(false);root.replaceChildren();},
  };
}
