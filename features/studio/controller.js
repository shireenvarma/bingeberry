import {localDate} from '../../app-utils.js';
import {artworkExtension,BRIEF_FEED_ORDER,calendarMonth,isDriveLink,isPlanningDate,planningDateLabel,shiftMonth} from './model.js';
import {studioDrawer,studioWorkspace} from './view.js';
import {bindFeedDrag} from './feed-drag.js';
import {approvalPackFilename,createApprovalPack,downloadApprovalPack} from './export.js';
import {CALENDAR_LAYERS} from '../planner/calendar-options.js';

export function createStudio({root,repository,getContext,today=localDate,onLocationChange=()=>{},createSchedule,
  getWork=()=>[],getLegacySocial=async()=>[],openWork=()=>{}}) {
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
  let actor,clientId='',month=today().slice(0,7),view='calendar',listVersion=0,detailVersion=0;
  let rows=[],images={},loading=false,busy=false,editing=false,detail=null,lastFocused=null,error='';
  let gridPage=0,hasMore=false,gridEditing=false,moving=false,gridNotice='';
  let previewUrl='',savedCover='';
  const scheduleRoot=document.createElement('div');
  let schedule=null;
  let holidays='all';
  let revision,exporting=false;
  const context=()=>getContext();
  const visible=()=>context().clients.some(client=>client.id===clientId);
  const isCurrent=()=>!options.signal.aborted && context().userId===actor && visible();
  const canReview=()=>context().canManage(clientId);
  const canEdit=post=>post?.created_by===actor || canReview();
  const sameFocus=(element,old)=>['studioAction','studioView','studioOpen','studioTask','studioPlan','studioDate','studioClient','studioGridAdd','studioHolidays']
    .some(key=>old?.dataset?.[key]!==undefined && element.dataset[key]===old.dataset[key]);
  const focusable=()=>[...workspace.querySelectorAll('button,select')].filter(el=>!el.disabled && el.getClientRects().length);
  const activeView=()=>workspace.querySelector('[data-studio-view][aria-pressed="true"]');
  function resetGrid() {gridPage=0;hasMore=false;gridNotice='';}
  function setMonth(next) {
    if(next && next!==month) {month=next;resetGrid();}
  }

  function render() {
    const active=document.activeElement;
    feedDrag.reset();
    workspace.innerHTML=studioWorkspace({clients:context().clients,clientId,canReview:canReview(),
      view,month,today:today(),rows,images,loading,error,gridPage,hasMore,gridEditing,gridNotice,moving,canEdit,exporting,holidays});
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
  async function load({focusPost}={}) {
    if(view==='review'&&!canReview())view='calendar';
    onLocationChange();
    revision=context().revision;
    const token=++listVersion;
    if(view==='schedule'){loading=false;render();return;}
    rows=[];images={};error='';loading=true;render();
    try {
      const range=calendarMonth(month);
      const activeRows=view==='review'?[]:getWork(clientId,range);
      const legacy=view==='review'?[]:(await getLegacySocial(clientId,range,actor)).map(plan=>({
        id:plan.id,title:plan.title,kind:plan.format||'post',planned_on:plan.date,legacyPlan:true,
        plan,placeholder:true,feed_order:BRIEF_FEED_ORDER,
      }));
      if(token!==listVersion || !isCurrent())return;
      const result=await repository.list(clientId,actor,range,view,gridPage,
        view==='feed'?[...activeRows.filter(row=>row.placeholder),...legacy]:[],{assignedOnly:context().assignedOnly});
      if (token===listVersion && isCurrent()) {
        ({rows,images,hasMore=false}=result);
        if(view==='calendar')rows=[...rows,...activeRows,...legacy].sort((a,b)=>a.title.localeCompare(b.title));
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
    return [...drawer.querySelectorAll('[name="note"],[name="comment"]')].some(field=>field.value.length>0);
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
    if(date)setMonth(date.slice(0,7));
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
    const owner=actor,client=clientId,exportMonth=month,range=calendarMonth(month);
    exporting=true;gridNotice='';render();
    try {
      const pack=await repository.approvalPack(client,owner,range);
      if(owner!==actor || client!==clientId || exportMonth!==month || !isCurrent())return;
      const brand=context().clients.find(item=>item.id===client)?.name||'Brand';
      const pdf=await createApprovalPack(document,{...pack,period:range.label,brand},options.signal);
      if(owner!==actor || client!==clientId || exportMonth!==month || !isCurrent())return;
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

  workspace.addEventListener('change',event=>{
    if(event.target.matches('[data-studio-holidays]') && Object.hasOwn(CALENDAR_LAYERS,event.target.value)){
      holidays=event.target.value;render();return;
    }
    if(event.target.matches('[data-studio-client]') && context().clients.some(client=>client.id===event.target.value)) {
      if(moving || exporting || (view==='schedule' && schedule && !schedule.canLeave())){event.target.value=clientId;return;}
      closeDrawer();clientId=event.target.value;resetGrid();void load();
    }
  },options);
  workspace.addEventListener('click',event=>{
    const data=event.target.closest('button')?.dataset;
    if(!data || moving || exporting || !isCurrent())return;
    if(data.studioOpen) {void openPost(data.studioOpen);return;}
    if(data.studioTask) {openWork(data.studioTask,event.target.closest('button'));return;}
    if(data.studioPlan) {
      const selected=rows.find(row=>row.id===data.studioPlan)?.plan;
      if(selected){view='schedule';void load();schedule?.openEntry(selected);}
      return;
    }
    if(data.studioAction==='export'){void exportGrid();return;}
    if(data.studioGridAdd!==undefined) {newPost('',{fromGrid:true});return;}
    if(data.studioDate || data.studioAction==='new') {newPost(data.studioDate || (today().slice(0,7)===month?today():month+'-01'));return;}
    if(data.studioView) {
      if(view!==data.studioView && (view!=='schedule' || !schedule || schedule.canLeave())){
        if(view==='schedule' && schedule?.date)setMonth(schedule.date.slice(0,7));
        view=data.studioView;void load();
      }
      return;
    }
    if(data.studioAction==='feed-prev' || data.studioAction==='feed-next') {
      if(loading)return;
      if(data.studioAction==='feed-prev' && gridPage>0){gridPage--;hasMore=true;}
      else if(data.studioAction==='feed-next' && hasMore)gridPage++;
      else return;
    }
    if(data.studioAction==='today')setMonth(today().slice(0,7));
    if(data.studioAction==='prev' || data.studioAction==='next')setMonth(shiftMonth(month,data.studioAction==='prev'?-1:1));
    if(data.studioAction)void load();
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
    const {title,kind,date,caption,artwork,drive}=form.elements;
    if(!title.value.trim() || !isPlanningDate(date.value)) {
      drawer.querySelector('[data-studio-error]').textContent='Enter a title and a valid date.';return;
    }
    if((!detail.post.version || drive.value.trim()) && !isDriveLink(drive.value.trim())) {
      drawer.querySelector('[data-studio-error]').textContent='Enter a valid Google Drive link.';return;
    }
    const post={...detail.post,title:title.value.trim(),kind:kind.value,planned_on:date.value,caption:caption.value,drive_url:drive.value.trim()};
    void mutate(()=>repository.save(clientId,actor,post,artwork.files[0]),{id:post.id,date:post.planned_on});
  },options);
  return {
    get location() {return {clientId,month,view};},
    openContent(id) {if(isCurrent())void openPost(id);},
    refreshContent(date) {
      if(date)setMonth(date.slice(0,7));
      if(clientId && isCurrent())void load();
    },
    canLeave() {
      if(view==='schedule' && schedule && !schedule.canLeave())return false;
      if (!drawer.open) return true;
      if (busy || !discardChanges()) return false;
      closeDrawer();
      return true;
    },
    show(preferred,{refresh=false,restore}={}) {
      const {userId,clients}=context();
      const requested=preferred || restore?.clientId || clientId;
      const next=(userId && (clients.find(client=>client.id===requested)?.id || clients[0]?.id)) || '';
      const changed=actor!==userId || next!==clientId;
      if(changed){closeDrawer();actor=userId;clientId=next;listVersion++;rows=[];images={};moving=false;resetGrid();}
      const beforeMonth=month,beforeView=view;
      if(typeof restore?.month==='string' && isPlanningDate(restore.month+'-01'))setMonth(restore.month);
      if(['calendar','feed','review','schedule'].includes(restore?.view))view=restore.view;
      if(view==='review'&&!canReview())view='calendar';
      const changedLocation=changed || month!==beforeMonth || view!==beforeView
        || (view!=='schedule' && revision!==context().revision);
      if(next && (changedLocation || refresh))void load();
      else if(changedLocation || !workspace.hasChildNodes()) {onLocationChange();render();}
      else if(view==='schedule')schedule?.show(clientId);
    },
    dispose() {listVersion++;schedule?.dispose();closeDrawer();listeners.abort();root.replaceChildren();},
  };
}
