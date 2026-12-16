import {localDate} from '../../app-utils.js';
import {artworkExtension,BRIEF_FEED_ORDER,calendarMonth,canSelectReviewPost,isDriveLink,isPlanningDate,planningDateLabel,
  REVIEW_BATCH_LIMIT,shiftStudioCalendar,studioCalendarWindow} from './model.js';
import {studioDrawer,studioWorkspace} from './view.js';
import {bindFeedDrag} from './feed-drag.js';
import {approvalPackFilename,createApprovalPack,downloadApprovalPack} from './export.js';
import {CALENDAR_LAYERS} from '../planner/calendar-options.js';

export function createStudio({root,repository,getContext,today=localDate,onLocationChange=()=>{},createSchedule,
  getWork=()=>[],getPlannerEntries=async()=>[],setReminderChecked,openWork=()=>{}}) {
  const document=root.ownerDocument;
  const browser=document.defaultView;
  const listeners=new browser.AbortController();
  const options={signal:listeners.signal};
  const workspace=document.createElement('div');
  workspace.className='studio-workspace';
  const drawer=document.createElement('dialog');
  drawer.className='studio-drawer';
  drawer.setAttribute('aria-labelledby','studio-drawer-title');
  root.replaceChildren(workspace,drawer);
  let actor,clientId='',day=today(),calendarMode='week',view='calendar',listVersion=0,detailVersion=0;
  let rows=[],images={},loading=false,busy=false,editing=false,detail=null,lastFocused=null,error='';
  let gridPage=0,hasMore=false,gridEditing=false,moving=false,gridNotice='';
  let previewUrl='',savedCover='';
  const scheduleRoot=document.createElement('div');
  let schedule=null;
  let holidays='all';
  let revision,exporting=false,showWork=false,selectionMode='',reviewNotice='',whatsappMessage='';
  const selection=new Map();
  const context=()=>getContext();
  const visible=()=>context().clients.some(client=>client.id===clientId);
  const isCurrent=()=>!options.signal.aborted && context().userId===actor && visible();
  const canReview=()=>context().canManage(clientId);
  const canEdit=post=>post?.created_by===actor || canReview();
  const sameFocus=(element,old)=>['studioAction','studioView','studioOpen','studioTask','studioPlan','studioDate','studioClient',
    'studioGridAdd','studioHolidays','studioSpan','studioPick','studioWork','studioCheck']
    .some(key=>old?.dataset?.[key]!==undefined && element.dataset[key]===old.dataset[key]);
  const focusable=()=>[...workspace.querySelectorAll('button,select,input[type="checkbox"]')].filter(el=>!el.disabled && el.getClientRects().length);
  const activeView=()=>workspace.querySelector('[data-studio-view][aria-pressed="true"]');
  const currentRange=()=>studioCalendarWindow(day,view==='calendar'?calendarMode:'month');
  function resetGrid() {gridPage=0;hasMore=false;gridNotice='';}
  function setDay(next) {
    if(!isPlanningDate(next) || next===day)return;
    if(next.slice(0,7)!==day.slice(0,7))resetGrid();
    day=next;
  }
  function clearSelection() {selection.clear();selectionMode='';}
  function clearReview() {
    clearSelection();reviewNotice='';whatsappMessage='';
  }

  function render() {
    const active=document.activeElement;
    const filtersOpen=workspace.querySelector('.studio-filters')?.open;
    feedDrag.reset();
    workspace.innerHTML=studioWorkspace({clients:context().clients,clientId,actor,canReview:canReview(),
      view,day,calendarMode,today:today(),rows,images,loading,error,gridPage,hasMore,gridEditing,gridNotice,
      moving,canEdit,exporting,holidays,showWork,selection,selectionMode,reviewNotice,whatsappMessage});
    const filters=workspace.querySelector('.studio-filters');
    if(filtersOpen && filters)filters.open=true;
    const scheduleMount=workspace.querySelector('[data-studio-schedule]');
    if(scheduleMount && createSchedule) {
      scheduleMount.append(scheduleRoot);
      schedule ||= createSchedule(scheduleRoot);
      schedule.show(clientId);
    }
    if (active && active!==document.body && !active.isConnected) {
      const next=focusable().find(el=>sameFocus(el,active));
      const isPager=['feed-prev','feed-next'].includes(active.dataset.studioAction);
      (next || (isPager ? workspace.querySelector('.studio-feed button') || activeView() : null))?.focus({preventScroll:true});
    }
  }
  async function load({focusPost,focusReminder}={}) {
    if(view==='review'&&!canReview())view='calendar';
    clearSelection();
    onLocationChange();
    revision=context().revision;
    const token=++listVersion;
    if(view==='schedule'){loading=false;render();return;}
    rows=[];images={};error='';loading=true;render();
    try {
      const range=currentRange();
      const activeRows=view==='review'?[]:getWork(clientId,range);
      const scheduled=view==='review'?[]:(await getPlannerEntries(clientId,range,actor,view==='calendar'&&showWork)).map(plan=>({
        id:plan.id,title:plan.title,kind:plan.kind==='social'?(plan.format||'post'):plan.kind,planned_on:plan.date,plannerEntry:true,
        plan,placeholder:plan.kind==='social',feed_order:BRIEF_FEED_ORDER,calendar_color:plan.calendarColor,
      }));
      if(token!==listVersion || !isCurrent())return;
      const result=await repository.list(clientId,actor,range,view,gridPage,
        view==='feed'?[...activeRows.filter(row=>row.placeholder),...scheduled.filter(row=>row.placeholder)]:[],{assignedOnly:context().assignedOnly});
      if (token===listVersion && isCurrent()) {
        ({rows,images,hasMore=false}=result);
        if(view==='calendar')rows=[...rows,...activeRows.filter(row=>showWork||row.placeholder),...scheduled]
          .sort((a,b)=>Number(Boolean(a.plan?.checked))-Number(Boolean(b.plan?.checked)) || a.title.localeCompare(b.title));
        if(view==='feed')gridEditing=Boolean(result.gridEditing);
        if(view==='feed' && gridPage>0 && !rows.length) {resetGrid();return load();}
      }
    } catch(cause) {
      if(token===listVersion && isCurrent())error=cause.message;
    } finally {
      if(token===listVersion && isCurrent()) {
        loading=false;render();
        if(focusPost && document.activeElement===document.body) {
          focusable().find(el=>el.dataset.studioFeedTile===focusPost)?.focus({preventScroll:true});
        }
        if(focusReminder && document.activeElement===document.body) {
          focusable().find(el=>el.dataset.studioCheck===focusReminder)?.focus({preventScroll:true});
        }
      }
    }
  }
  function clearPreview() {
    if(previewUrl)browser.URL.revokeObjectURL(previewUrl);
    previewUrl='';
  }
  function paintDrawer(message='') {
    clearPreview();
    drawer.innerHTML=studioDrawer({detail,editing,canReview:canReview(),canEdit:canEdit(detail?.post),
      nameFor:context().nameFor,error:message});
    savedCover=drawer.querySelector('[data-studio-preview] img')?.getAttribute('src') || '';
    syncUnloadWarning();
  }
  function showDrawer() {
    if(!drawer.open) {lastFocused=document.activeElement;drawer.showModal();}
  }
  function closeDrawer() {
    const postId=detail?.post?.id;
    detailVersion++;busy=false;editing=false;detail=null;
    if (drawer.open) drawer.close();
    clearPreview();
    drawer.replaceChildren();
    syncUnloadWarning();
    if(lastFocused) {
      const targets=focusable();
      const fromTile=lastFocused.dataset.studioGridAdd!==undefined;
      const postTile=fromTile && postId && targets.find(el=>el.dataset.studioOpen===postId);
      const target=postTile || targets.find(el=>el===lastFocused || sameFocus(el,lastFocused)) || activeView();
      target?.focus({preventScroll:true});
    }
    lastFocused=null;
  }
  async function openPost(id,{chooseDate=false}={}) {
    const token=++detailVersion;
    detail=null;editing=false;paintDrawer();showDrawer();
    try {
      const result=await repository.detail(clientId,actor,id);
      if(token!==detailVersion || !isCurrent())return;
      editing=chooseDate && result.post.status!=='posted' && canEdit(result.post);
      detail={...result,reschedule:editing};paintDrawer();
    } catch(cause) {
      if(token!==detailVersion || !isCurrent())return;
      paintDrawer(cause.message);
    }
    drawer.querySelector(editing?'[name="date"]':'.studio-close')?.focus();
  }
  function newPost(date,{fromGrid=false}={}) {
    detailVersion++;
    editing=true;
    detail={fromGrid,post:{id:crypto.randomUUID(),version:0,created_by:actor,title:'',kind:'post',planned_on:date,caption:'',status:'draft'}};
    paintDrawer();showDrawer();drawer.querySelector(fromGrid?'[name="artwork"]':'[name="title"]')?.focus();
  }
  function hasUnsavedInput() {
    const form=drawer.querySelector('[data-studio-form="post"]');
    if (form && detail?.post) {
      const fields=form.elements,post=detail.post;
      return fields.title.value!==post.title || fields.kind.value!==post.kind ||
        fields.date.value!==post.planned_on || fields.caption.value!==post.caption ||
        fields.drive.value!==(post.drive_url||'') || fields.artwork.files.length>0;
    }
    return [...drawer.querySelectorAll('[name="note"],[name="comment"],[data-studio-form="final-link"] input')].some(field=>field.value.length>0);
  }
  function warnBeforeUnload(event) {
    event.preventDefault();
    event.returnValue=true;
  }
  function syncUnloadWarning() {
    if(drawer.open && (busy || hasUnsavedInput())) browser.addEventListener('beforeunload',warnBeforeUnload,options);
    else browser.removeEventListener('beforeunload',warnBeforeUnload);
  }
  function discardChanges() {
    return !hasUnsavedInput() || browser.confirm('Discard your unsaved content changes?');
  }
  function requestClose() {if(!busy && discardChanges())closeDrawer();}
  async function mutate(operation,{date,id,archive=false}) {
    if(busy || !isCurrent())return;
    const version=detailVersion;
    const status=drawer.querySelector('[data-studio-error]');
    busy=true;syncUnloadWarning();status.textContent='Saving...';
    const enabled=[...drawer.querySelectorAll('button:not(:disabled)')];
    enabled.forEach(button=>{button.disabled=true;});
    try {
      await operation();
    } catch(cause) {
      if(version===detailVersion && isCurrent()) {
        status.textContent=cause.message;busy=false;syncUnloadWarning();
        enabled.forEach(button=>{button.disabled=false;});
      }
      return;
    }
    if(version!==detailVersion || !isCurrent())return;
    busy=false;
    if(date)setDay(date);
    if(archive) {
      gridNotice='Removed from the plan. The calendar has been updated.';
      closeDrawer();void load();return;
    }
    void load();
    void openPost(id);
  }
  const act=(action,body='')=>{
    const post=detail?.post;
    if(post)void mutate(()=>repository.action(actor,post,action,body),{id:post.id});
  };

  async function dropGridPost(id,targetId) {
    if(view!=='feed' || !gridEditing || loading || busy || moving || !isCurrent())return;
    const post=rows.find(item=>item.id===id);
    if(!post || post.status==='posted' || !canEdit(post))return;
    if(targetId===null) {void openPost(id,{chooseDate:true});return;}
    const target=rows.find(item=>item.id===targetId);
    if(!target || target===post)return;
    if(target.placeholder){gridNotice='Complete the brief before swapping this tile.';render();return;}
    if(target.status==='posted' || !canEdit(target)) {
      gridNotice=target.status==='posted'?'Posted content is locked.':'You need permission to edit both posts to swap them.';
      render();return;
    }
    const newDay=post.planned_on!==target.planned_on;
    if(newDay && (post.status!=='draft' || target.status!=='draft') && !document.defaultView.confirm(
      `Swap ${planningDateLabel(post.planned_on)} and ${planningDateLabel(target.planned_on)}? Both posts will return to Draft and need approval again.`))return;

    const client=clientId,owner=actor;
    moving=true;gridNotice='Swapping posts...';render();
    let swapped=false;
    try {
      await repository.swap(client,owner,post,target);
      swapped=true;
    } catch(cause) {
      if(client===clientId && owner===actor && isCurrent())gridNotice=cause.message;
    } finally {
      if(client===clientId && owner===actor && isCurrent()) {
        moving=false;
        if(swapped) {
          gridNotice=newDay?'Posts swapped. The calendar has been updated.':'Posts swapped. Their calendar date stayed the same.';
          const focusedTile=document.activeElement?.hasAttribute('data-studio-feed-tile') && workspace.contains(document.activeElement);
          void load({focusPost:focusedTile?id:undefined});
        } else render();
      }
    }
  }
  const feedDrag=bindFeedDrag(workspace,{signal:options.signal,onDrop:dropGridPost});

  async function exportGrid() {
    if(exporting || loading)return;
    const owner=actor,client=clientId,exportMonth=day.slice(0,7),range=calendarMonth(exportMonth);
    exporting=true;gridNotice='';render();
    try {
      const pack=await repository.approvalPack(client,owner,range);
      if(owner!==actor || client!==clientId || exportMonth!==day.slice(0,7) || !isCurrent())return;
      const brand=context().clients.find(item=>item.id===client)?.name||'Brand';
      const pdf=await createApprovalPack(document,{...pack,period:range.label,brand},options.signal);
      if(owner!==actor || client!==clientId || exportMonth!==day.slice(0,7) || !isCurrent())return;
      downloadApprovalPack(document,pdf.blob,approvalPackFilename(brand,exportMonth));
      const skipped=pack.skipped+pdf.skipped;
      if(skipped)gridNotice=`PDF downloaded. ${skipped} ${skipped===1?'post was omitted because its cover':'posts were omitted because their covers'} could not be loaded.`;
    } catch(cause) {
      if(owner===actor && client===clientId && isCurrent())gridNotice=cause.message || 'Could not prepare the PDF.';
    } finally {
      exporting=false;
      if(isCurrent())render();
    }
  }

  async function confirmBatch() {
    if(view!=='calendar' || !selectionMode || !selection.size || exporting || loading)return;
    const mode=selectionMode,chosen=new Map(selection),client=clientId,owner=actor,range=currentRange();
    const current=()=>isCurrent() && actor===owner && clientId===client;
    exporting=true;reviewNotice='';render();
    try {
      if(mode==='internal'){
        await repository.submitReviewBatch(client,owner,chosen);
        if(!current())return;
        reviewNotice=`${chosen.size} ${chosen.size===1?'post submitted':'posts submitted'} for internal review.`;
        void load();
      }else{
        const pack=await repository.approvalPack(client,owner,range,chosen);
        if(!current())return;
        const brand=context().clients.find(item=>item.id===client)?.name||'Brand';
        const pdf=await createApprovalPack(document,{...pack,period:range.label,brand,clientReview:true},options.signal);
        if(!current())return;
        if(pack.skipped+pdf.skipped)throw new Error('A selected cover could not be loaded. No client proof was downloaded.');
        downloadApprovalPack(document,pdf.blob,approvalPackFilename(brand,range.first).replace(/\.pdf$/,' - Client review.pdf'));
        clearSelection();
        reviewNotice='Client proof downloaded. Nothing was sent.';
        whatsappMessage=`Hi, here is the ${brand} content proof for ${range.label}. Please review the ${chosen.size===1?'post':'posts'} in the attached PDF and let us know if you approve or have any changes.`;
      }
    } catch(cause) {
      if(current())reviewNotice=cause.message||'Could not complete this selection.';
    } finally {
      exporting=false;
      if(current())render();
    }
  }

  workspace.addEventListener('change',event=>{
    if(event.target.matches('[data-studio-check]')){
      const input=event.target,id=input.dataset.studioCheck;
      const row=rows.find(item=>item.id===id && item.plan?.kind==='reminder');
      if(!isCurrent() || !row?.plan.assignees.includes(actor) || !setReminderChecked)return;
      const owner=actor,brand=clientId,hadFocus=document.activeElement===input;
      const stillOnCalendar=()=>isCurrent() && owner===actor && brand===clientId && view==='calendar';
      input.disabled=true;
      void setReminderChecked(owner,id,input.checked).then(()=>{
        if(stillOnCalendar())void load({focusReminder:hadFocus && [input,document.body].includes(document.activeElement)?id:null});
      }).catch(cause=>{
        if(stillOnCalendar()){
          reviewNotice=cause.message || 'Could not update the reminder.';
          input.checked=row.plan.checked;
          input.disabled=false;
          render();
        }
      });
      return;
    }
    if(event.target.matches('[data-studio-holidays]') && Object.hasOwn(CALENDAR_LAYERS,event.target.value)){
      holidays=event.target.value;render();return;
    }
    if(event.target.matches('[data-studio-work]')){
      if(exporting){event.target.checked=showWork;return;}
      showWork=event.target.checked;clearReview();void load();return;
    }
    if(event.target.matches('[data-studio-client]') && context().clients.some(client=>client.id===event.target.value)) {
      if(moving || exporting || (view==='schedule' && schedule && !schedule.canLeave())){event.target.value=clientId;return;}
      closeDrawer();clientId=event.target.value;resetGrid();clearReview();void load();
    }
  },options);
  workspace.addEventListener('click',event=>{
    const data=event.target.closest('button')?.dataset;
    if(!data || moving || exporting || !isCurrent())return;
    if(data.studioAction==='review-start' || data.studioAction==='proof-start'){
      clearReview();
      selectionMode=data.studioAction==='proof-start'?'client':'internal';
      render();workspace.querySelector('[data-studio-action="batch-cancel"]')?.focus();
      return;
    }
    if(data.studioPick){
      const row=rows.find(item=>item.id===data.studioPick);
      if(selection.has(data.studioPick))selection.delete(data.studioPick);
      else if(row && selection.size<REVIEW_BATCH_LIMIT && canSelectReviewPost(row,selectionMode,canEdit))
        selection.set(row.id,row.version);
      render();return;
    }
    if(data.studioAction==='batch-cancel'){
      const trigger=selectionMode==='client'?'proof-start':'review-start';
      clearReview();render();workspace.querySelector(`[data-studio-action="${trigger}"]`)?.focus();return;
    }
    if(data.studioAction==='batch-confirm'){void confirmBatch();return;}
    if(data.studioAction==='copy-proof'){
      const message=workspace.querySelector('.studio-proof-note textarea');
      try {
        void browser.navigator.clipboard.writeText(whatsappMessage).then(()=>{
          if(message.isConnected){reviewNotice='WhatsApp message copied. Nothing was sent.';render();}
        },()=>{message.focus();message.select();});
      } catch {message.focus();message.select();}
      return;
    }
    if(data.studioSpan){
      if(view==='calendar' && data.studioSpan!==calendarMode){calendarMode=data.studioSpan;clearReview();void load();}
      return;
    }
    if(data.studioOpen) {void openPost(data.studioOpen);return;}
    if(data.studioTask) {openWork(data.studioTask,event.target.closest('button'));return;}
    if(data.studioPlan) {
      const selected=rows.find(row=>row.id===data.studioPlan)?.plan;
      if(selected){clearReview();view='schedule';void load();schedule?.openEntry(selected);}
      return;
    }
    if(data.studioAction==='export'){void exportGrid();return;}
    if(data.studioGridAdd!==undefined) {newPost('',{fromGrid:true});return;}
    if(data.studioDate || data.studioAction==='new') {
      if(!selectionMode){
        const {first,last}=currentRange(),now=today();
        newPost(data.studioDate || (now>=first&&now<=last?now:day));
      }
      return;
    }
    if(data.studioView) {
      if(view!==data.studioView && (view!=='schedule' || !schedule || schedule.canLeave())){
        if(view==='schedule' && schedule?.date)setDay(schedule.date);
        clearReview();view=data.studioView;void load();
      }
      return;
    }
    if(data.studioAction==='feed-prev' || data.studioAction==='feed-next') {
      if(loading)return;
      if(data.studioAction==='feed-prev' && gridPage>0){gridPage--;hasMore=true;}
      else if(data.studioAction==='feed-next' && hasMore)gridPage++;
      else return;
    }
    if(data.studioAction==='today')setDay(today());
    if(data.studioAction==='prev' || data.studioAction==='next'){
      setDay(shiftStudioCalendar(day,view==='calendar'?calendarMode:'month',data.studioAction==='prev'?-1:1));
    }
    if(data.studioAction){clearReview();void load();}
  },options);
  for(const name of ['input','change'])drawer.addEventListener(name,syncUnloadWarning,options);
  drawer.addEventListener('change',event=>{
    const preview=drawer.querySelector('[data-studio-preview]');
    if(!preview)return;
    if(event.target.name==='kind')preview.dataset.format=event.target.value;
    if(event.target.name==='artwork'){
      clearPreview();
      const file=event.target.files[0];
      if(artworkExtension(file))previewUrl=browser.URL.createObjectURL(file);
      const src=previewUrl || savedCover;
      const img=preview.querySelector('img');
      if(src)img.src=src;
      else img.removeAttribute('src');
      preview.hidden=!src;
    }
  },options);
  drawer.addEventListener('cancel',event=>{event.preventDefault();requestClose();},options);
  drawer.addEventListener('click',event=>{
    if(busy)return;
    if(event.target===drawer) {requestClose();return;}
    const action=event.target.closest('button')?.dataset.studioAction;
    if(!action)return;
    if(action==='close') {requestClose();return;}
    if(action==='archive') {
      const post=detail?.post;
      if(post && post.status!=='posted' && canEdit(post) && document.defaultView.confirm(
        `Remove "${post.title}" from the calendar and grid? This keeps its history and does not remove anything sent to the client or posted externally.`)) {
        void mutate(()=>repository.archive(clientId,actor,post),{id:post.id,archive:true});
      }
      return;
    }
    if(action==='edit' || action==='cancel') {
      if(!discardChanges())return;
      editing=action==='edit';paintDrawer();drawer.querySelector(editing?'[name="title"]':'.studio-close')?.focus();return;
    }
    act(action);
  },options);
  drawer.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy || !detail?.post)return;
    const form=event.target;
    if(form.dataset.studioForm==='comment') {act('comment',form.elements.comment.value.trim());return;}
    if(form.dataset.studioForm==='decision') {
      const action=event.submitter?.dataset.studioDecision;
      if(action)act(action,form.elements.note.value.trim());
      return;
    }
    if(form.dataset.studioForm==='final-link'){
      const post=detail.post,url=form.elements.drive.value.trim();
      if(!isDriveLink(url)){
        drawer.querySelector('[data-studio-error]').textContent='Enter a valid Google Drive link.';return;
      }
      void mutate(()=>repository.setFinalLink(actor,post,url),{id:post.id});
      return;
    }
    const {title,kind,date,caption,artwork,drive}=form.elements;
    if(!title.value.trim() || !isPlanningDate(date.value)) {
      drawer.querySelector('[data-studio-error]').textContent='Enter a title and a valid date.';return;
    }
    if(drive.value.trim() && !isDriveLink(drive.value.trim())) {
      drawer.querySelector('[data-studio-error]').textContent='Enter a valid Google Drive link.';return;
    }
    const post={...detail.post,title:title.value.trim(),kind:kind.value,planned_on:date.value,caption:caption.value,drive_url:drive.value.trim()};
    void mutate(()=>repository.save(clientId,actor,post,artwork.files[0]),{id:post.id,date:post.planned_on});
  },options);
  return {
    get location() {return {clientId,month:day.slice(0,7),day,calendarMode,view};},
    openContent(id) {if(isCurrent())void openPost(id);},
    refreshContent(date) {
      if(date)setDay(date);
      if(clientId && isCurrent())void load();
    },
    canLeave() {
      if(exporting)return false;
      if(view==='schedule' && schedule && !schedule.canLeave())return false;
      if (!drawer.open) {
        if(selectionMode || reviewNotice || whatsappMessage){clearReview();render();}
        return true;
      }
      if (busy || !discardChanges()) return false;
      closeDrawer();
      return true;
    },
    show(preferred,{refresh=false,restore}={}) {
      const {userId,clients}=context();
      const requested=preferred || restore?.clientId || clientId;
      const next=(userId && (clients.find(client=>client.id===requested)?.id || clients[0]?.id)) || '';
      const changedActor=actor!==userId,changed=changedActor||next!==clientId;
      if(changed){closeDrawer();actor=userId;clientId=next;listVersion++;rows=[];images={};moving=false;resetGrid();clearReview();}
      if(changedActor){day=today();calendarMode='week';showWork=false;holidays='all';view='calendar';}
      const beforeDay=day,beforeView=view,beforeMode=calendarMode;
      if(isPlanningDate(restore?.day))setDay(restore.day);
      else if(typeof restore?.month==='string' && restore.month!==day.slice(0,7))setDay(restore.month+'-01');
      if(['week','month'].includes(restore?.calendarMode))calendarMode=restore.calendarMode;
      if(['calendar','feed','review','schedule'].includes(restore?.view))view=restore.view;
      if(view==='review'&&!canReview())view='calendar';
      const changedLocation=changed || day!==beforeDay || view!==beforeView || calendarMode!==beforeMode
        || (view!=='schedule' && revision!==context().revision);
      if(next && (changedLocation || refresh))void load();
      else if(changedLocation || !workspace.hasChildNodes()) {onLocationChange();render();}
      else if(view==='schedule')schedule?.show(clientId);
    },
    dispose() {listVersion++;schedule?.dispose();closeDrawer();listeners.abort();root.replaceChildren();},
  };
}
