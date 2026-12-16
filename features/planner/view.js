import {safeUrl} from '../../app-utils.js';
import {escapeTaskText as e} from '../../task-content.js';
import {ENTRY_KINDS,FORMATS,isCalendarEntryDone,isCompletedReminder,PLANNER_VIEWS,plannerDateLabel} from './model.js';
import {CALENDAR_COLORS,CALENDAR_LAYERS,calendarColor,calendarHolidays} from './calendar-options.js';
import {guestFields,hasGuests} from './guest-invitations.js';

const option = (id,label,selected) => `<option value="${e(id)}"${id===selected?' selected':''}>${e(label)}</option>`;
const choices = (labels,selected) => Object.entries(labels).map(([id,label])=>option(id,label,selected)).join('');
const brandOptions = (clients,selected,empty) => option('',empty,selected)+clients.map(c=>option(c.id,c.name,selected)).join('');
const kindLabel = item => FORMATS[item.format] || ENTRY_KINDS[item.kind];
const displayTime = time => time?.slice(0,5) || '';

export function calendarSpanControl(active,workSchedule=false) {
  const views=workSchedule?['week','month','three','day']:['week','month'];
  const attribute=workSchedule?'data-planner-span':'data-studio-span';
  return `<div class="studio-segment" role="group" aria-label="Calendar span">
    ${views.map(view=>`<button type="button" ${attribute}="${view}" aria-pressed="${view===active}">${PLANNER_VIEWS[view]}</button>`).join('')}</div>`;
}

export function reminderCheckbox(entry,actor,scope='planner') {
  if(entry.kind!=='reminder' || !entry.assignees?.includes(actor))return '';
  const attribute=scope==='studio'?'data-studio-check':'data-planner-check';
  return `<input type="checkbox" class="ck" ${attribute}="${e(entry.id)}" aria-label="Complete reminder: ${e(entry.title)}"${entry.checked?' checked':''}>`;
}

function dayTile(entry,brand,actor) {
  const label=kindLabel(entry);
  const checked=isCompletedReminder(entry);
  return `<div class="planner-entry-row${entry.kind==='reminder'?' calendar-reminder-card':''}"${checked?' data-checked':''}>${reminderCheckbox(entry,actor)}
    <button type="button" class="planner-entry" data-color="${calendarColor(entry.calendarColor)}" data-kind="${e(entry.kind)}" data-planner-${entry.series?'series':entry.task?'task':entry.content?'content':'item'}="${e(entry.id)}"
    title="${e(entry.title)}" aria-label="${e(label)}: ${e(entry.title)}${checked?', Done':''}">
    <small>${e(label)}${entry.time?` &middot; ${e(displayTime(entry.time))}`:''}${checked||entry.status==='done'?' &middot; Done':entry.priority==='High'?' &middot; High':''}</small>
    <span>${e(entry.title)}</span>${brand||entry.series?`<small>${e(brand)}${entry.series?' &middot; Repeats':''}</small>`:''}</button></div>`;
}

export function plannerSurface({ctx,state,window,today,entries,loading,error,locked}) {
  const byDay=new Map();
  for (const entry of entries) {
    if (state.kind!=='all' && state.kind!==entry.kind) continue;
    if (!byDay.has(entry.date)) byDay.set(entry.date,[]);
    byDay.get(entry.date).push(entry);
  }
  const weekdays = state.view==='month' || state.view==='week';
  const heads=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  return `<section class="planner" aria-label="${locked?'Brand work schedule':'Tasks calendar'}">
    <div class="planner-head">
      ${locked?calendarSpanControl(state.view,true):''}
      <div class="planner-title"><p>${ctx.admin?'Workspace plan':'Assigned to you'}</p><h2>${e(window.label)}</h2></div>
      <div class="planner-navigation" role="group" aria-label="Calendar navigation">
        <button type="button" class="btn btn-ghost btn-sm" data-planner-action="previous" aria-label="Previous period">&lsaquo;</button>
        <button type="button" class="btn btn-ghost btn-sm" data-planner-action="today">Today</button>
        <button type="button" class="btn btn-ghost btn-sm" data-planner-action="next" aria-label="Next period">&rsaquo;</button>
      </div>
      ${locked?'':`<label class="planner-view-field"><span class="sr-only">Calendar view</span><select class="form-control" data-planner-select="view">${choices(PLANNER_VIEWS,state.view)}</select></label>`}
    </div>
    <div class="planner-toolbar">
      ${locked?'':`<label><span class="sr-only">Calendar brand</span><select class="form-control" data-planner-select="client">${brandOptions([{id:'personal',name:'Personal only'},...ctx.clients],state.client,'All brands & personal')}</select></label>`}
      <label><span class="sr-only">Calendar entry type</span><select class="form-control" data-planner-select="kind">${choices({all:'All entry types',...ENTRY_KINDS},state.kind)}</select></label>
      <label><span class="sr-only">Holiday layer</span><select class="form-control" data-planner-select="holidays">${choices(CALENDAR_LAYERS,state.holidays)}</select></label>
      <button type="button" class="btn btn-primary btn-sm" data-planner-add="${state.date}">+ Add entry</button>
    </div>
    ${error?`<p class="planner-notice" role="status">${e(error)} <button class="btn btn-ghost btn-sm" type="button" data-planner-action="retry">Retry</button></p>`:
      loading?'<p class="sr-only" role="status">Loading scheduled items</p>':''}
    <div class="planner-grid" data-view="${state.view}" style="--planner-columns:${weekdays?7:window.days.length}" aria-busy="${loading}">
      ${weekdays?heads.map(day=>`<div class="planner-weekday">${day}</div>`).join(''):''}
      ${window.days.map(date=>{
        const list=(byDay.get(date)||[]).sort((a,b)=>Number(isCompletedReminder(a))-Number(isCompletedReminder(b)));
        const pending=list.filter(entry=>!isCalendarEntryDone(entry)).length;
        const completed=list.length-pending;
        const full=plannerDateLabel(date);
        const limit=state.view==='month'?3:list.length;
        const holidays=calendarHolidays(date,state.holidays);
        return `<section class="planner-day${date<today?' calendar-past':''}${date.slice(0,7)!==state.date.slice(0,7)&&state.view==='month'?' planner-off-month':''}"${date===today?' aria-current="date"':''}>
          <button type="button" class="planner-day-add" data-planner-add="${date}" aria-label="Add entry on ${e(full)}" title="Add entry on ${e(full)}">${weekdays?Number(date.slice(8)):e(full)}<span aria-hidden="true">+</span></button>
          <div class="calendar-holidays">${holidays.map(item=>`<span title="${e(item.label)}: ${e(item.name)}">${e(item.name)}</span>`).join('')}</div>
          <div class="planner-day-entries">${list.slice(0,limit).map(entry=>dayTile(entry,!state.client?ctx.brandName(entry.clientId):'',ctx.actor)).join('')}
            ${list.length>limit?`<button type="button" class="planner-more" data-planner-day="${date}">+${list.length-limit} more</button>`:''}
            ${!list.length && !holidays.length && state.view==='day'?'<p class="planner-empty">Nothing scheduled for this day.</p>':''}</div>
          ${list.length?`<button type="button" class="planner-mobile-count" data-planner-day="${date}" aria-label="${pending} pending${completed?`, ${completed} done`:''} on ${e(full)}">${pending||'Done'}</button>`:''}
        </section>`;
      }).join('')}
    </div>
  </section>`;
}

export function plannerForm(ctx,entry,locked) {
  const kindList=entry.version ? Object.fromEntries(Object.entries(ENTRY_KINDS).filter(([id])=>id!=='task')) : ENTRY_KINDS;
  const client=ctx.clients.find(item=>item.id===entry.clientId);
  return `<form data-planner-form>
    <div class="planner-dialog-head"><div><p>Work planner</p><h2>${entry.version?'Edit entry':'Add entry'}</h2></div>
      <button type="button" class="btn btn-ghost btn-sm" data-planner-dialog="close" aria-label="Close calendar entry">&times;</button></div>
    <div class="planner-dialog-body">
      <div class="planner-form-row">
        <label>Type <select class="form-control" name="kind" aria-label="Type">${choices(kindList,entry.kind)}</select></label>
        <label>Date <input class="form-control" name="date" type="date" min="1901-01-01" max="9998-12-31" required value="${e(entry.date)}"></label>
      </div>
      ${locked?`<p class="planner-context">Brand: <strong>${e(client?.name)}</strong></p>`:
        `<label>Brand <select class="form-control" name="client">${brandOptions(ctx.clients,entry.clientId||'','Personal / no brand')}</select></label>`}
      ${entry.version?'':`<div class="planner-form-row" data-planner-social hidden>
        <label>Social media stage <select class="form-control" name="socialStage" aria-label="Social media stage">
          <option value="brief">Brief</option><option value="approval">Post for approval</option>
          ${ctx.admin || ctx.manager?'<option value="final">Final post</option>':''}
        </select></label>
        <label>Format <select class="form-control" name="socialFormat" aria-label="Format">${choices(FORMATS,'post')}</select></label>
      </div>`}
      <p class="planner-context" data-planner-task-note>Continue to the task form to add the brief, references, assignees and priority.</p>
      <fieldset data-planner-entry-fields>
        <label>Title <input class="form-control" name="title" required maxlength="180" value="${e(entry.title)}"></label>
        <div class="planner-form-row">
          <label>Time (IST) <input class="form-control" name="time" type="time" value="${e(displayTime(entry.time))}"></label>
          <label data-planner-format>Format <select class="form-control" name="format" aria-label="Format">${choices(FORMATS,entry.format||'post')}</select></label>
        </div>
        <label data-planner-meet hidden>Google Meet link
          <input class="form-control" name="meetingUrl" type="url" maxlength="500" aria-describedby="planner-meet-hint"
            value="${e(entry.meetingUrl||'')}" placeholder="https://meet.google.com/abc-defg-hij">
          <small class="planner-context" id="planner-meet-hint">Optional. Paste a join link from Google Meet. Guests will get it in their invitation and reminder.</small>
        </label>
        <label>Color <select class="form-control" name="color">${choices({'' :'Use type color',...CALENDAR_COLORS},entry.calendarColor||'')}</select></label>
        <label>Assigned to <select class="form-control" name="assignees" multiple size="3" aria-label="Assigned to" aria-describedby="planner-assignment-hint">
          ${ctx.people.map(person=>option(person.id,person.name,entry.assignees.includes(person.id)?person.id:null)).join('')}
        </select></label>
        <p class="planner-context" id="planner-assignment-hint">Defaults to you. Hold Ctrl or Command to select more than one.</p>
        ${guestFields(entry.guests||undefined)}
        <label>Brief <textarea class="form-control" name="brief" maxlength="20000" rows="3">${e(entry.brief)}</textarea></label>
        <label>Reference links <textarea class="form-control" name="refs" maxlength="6000" rows="2" placeholder="Separate links with commas">${e(entry.refs)}</textarea></label>
        <p class="planner-context" data-planner-reminder-note hidden>Calendar reminder only. This entry does not send a notification.</p>
      </fieldset>
      <p class="planner-notice" role="alert" data-planner-error hidden></p>
    </div>
    <div class="planner-dialog-foot"><button type="button" class="btn btn-ghost btn-sm" data-planner-dialog="close">Cancel</button>
      <button type="submit" class="btn btn-primary btn-sm">Save entry</button></div>
  </form>`;
}

export function plannerDetails(entry,ctx,editable,loading=false) {
  const refs=(entry.refs||'').split(/[,\n]+/).map(value=>safeUrl(value.trim())).filter(url=>url!=='#');
  const names=entry.assignees.map(ctx.personName);
  return `<div class="planner-dialog-head"><div><p>${e(kindLabel(entry))}</p><h2>${e(entry.title)}</h2></div>
    <button type="button" class="btn btn-ghost btn-sm" data-planner-dialog="close" aria-label="Close calendar entry">&times;</button></div>
    <div class="planner-dialog-body"><p class="planner-context">${e(plannerDateLabel(entry.date))}${entry.time?' &middot; '+e(displayTime(entry.time)):''}
      &middot; ${e(ctx.brandName(entry.clientId))}</p>
      <p>Assigned to: ${e(names.join(', '))}</p>
      ${entry.kind==='meeting'&&entry.meetingUrl?`<div class="planner-links"><a href="${e(safeUrl(entry.meetingUrl))}" target="_blank" rel="noopener noreferrer">Join Google Meet</a></div>`:''}
      ${entry.brief?`<p class="planner-brief">${e(entry.brief)}</p>`:''}
      ${hasGuests(entry.guests)?`<p class="planner-context">Email guests: ${e(entry.guests.recipients.join(', '))}${entry.guests.includeAssignees?`${entry.guests.recipients.length?' and ':''}assigned teammates`:''}</p>`:''}
      ${loading?'<p class="planner-context" data-planner-detail-loading role="status">Loading entry details...</p>':''}
      ${refs.length?`<div class="planner-links">${refs.map((url,i)=>`<a href="${e(url)}" target="_blank" rel="noopener noreferrer">Reference ${i+1}</a>`).join('')}</div>`:''}
      <p class="planner-notice" role="alert" data-planner-error hidden></p></div>
    <div class="planner-dialog-foot">${editable?`<button type="button" class="btn btn-danger btn-sm" data-planner-dialog="delete">${entry.kind==='meeting'?'Cancel meeting':'Delete'}</button>
      <button type="button" class="btn btn-primary btn-sm" data-planner-dialog="edit">Edit entry</button>`:
      '<button type="button" class="btn btn-ghost btn-sm" data-planner-dialog="close">Close</button>'}</div>`;
}
