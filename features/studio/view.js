import {escapeTaskText as e} from '../../task-content.js';
import {safeUrl} from '../../app-utils.js';
import {canSelectReviewPost,FEED_FORMATS,FEED_PAGE_SIZE,isDriveLink,planningDateLabel,PROFILE_TILE,
  REVIEW_BATCH_LIMIT,shiftStudioCalendar,studioCalendarWindow} from './model.js';
import {CALENDAR_LAYERS,calendarColor,calendarHolidays} from '../planner/calendar-options.js';
import {ENTRY_KINDS,plannerDateLabel} from '../planner/model.js';
import {calendarSpanControl,reminderCheckbox} from '../planner/view.js';

export const STATUS={
  draft:'Draft',in_review:'Internal review',changes_requested:'Changes requested',ready_to_send:'Ready to send',
  awaiting_client:'Awaiting client',approved:'Client approved',posted:'Posted',
};
const activityLabels={
  ...STATUS,submitted_internal:'Submitted for internal review',approved_internal:'Approved internally',
  sent_to_client:'Sent to client',client_changes_recorded:'Client changes recorded',client_approval_recorded:'Client approval recorded',
  marked_posted:'Marked as posted',rescheduled:'Rescheduled',
};
const kindName=kind=>kind==='story'?'Story':FEED_FORMATS[kind] || ENTRY_KINDS[kind] || 'Post';
const formatIcons={
  reel:'<rect x="3" y="3" width="14" height="14" rx="3"/><path d="M3 8h14M6 3l3 5m2-5 3 5"/><path d="m9 11 4 2.5L9 16z" fill="currentColor" stroke="none"/>',
  carousel:'<path d="M7 4h8a2 2 0 0 1 2 2v8"/><rect x="3" y="7" width="10" height="10" rx="2"/>',
};
const formatBadge=kind=>Object.hasOwn(formatIcons,kind)?`<span class="studio-format-badge" data-format-badge="${kind}" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">${formatIcons[kind]}</svg></span>`:'';
const calendarIcon='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true"><rect x="3" y="5" width="14" height="12" rx="2"/><path d="M3 9h14M7 3v4m6-4v4"/></svg>';
const feedIcon='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2"/><path d="M3 10h14M10 3v14"/></svg>';
const mark=(className,contents)=>`<span class="${className}">${contents}</span>`;
const art=(image,kind)=>image && safeUrl(image)!=='#'
  ?`<img src="${safeUrl(image)}" alt="" loading="lazy" draggable="false">`
  :`<span class="studio-artwork-empty">${kindName(kind)}<small>No artwork yet</small></span>`;
const statusPill=status=>`<span class="studio-status studio-status-${e(status)}">${STATUS[status] || 'Draft'}</span>`;
const profileAspect=`style="--studio-profile-aspect:${PROFILE_TILE.width}/${PROFILE_TILE.height}"`;

function feedGrid(rows,images,canMove) {
  const tiles=Array.from({length:FEED_PAGE_SIZE},(_,i)=>{
    const row=rows[i];
    if(!row) return `<button class="studio-feed-tile studio-feed-add" type="button" data-studio-feed-tile="" data-studio-grid-add="${i+1}" aria-label="Add post, tile ${i+1}">
      <span class="studio-feed-plus" aria-hidden="true">+</span><span>Add post</span>
    </button>`;
    return `<button class="studio-feed-tile${row.placeholder?' studio-feed-pending':''}" type="button" data-studio-feed-tile="${e(row.id)}"
      ${entryTarget(row)} data-format="${e(row.kind)}" aria-label="${kindName(row.kind)}: ${e(row.title)}" aria-describedby="studio-tile-state-${i}"${canMove(row)?' data-studio-movable aria-keyshortcuts="M"':''}>
      ${row.placeholder?'<span class="studio-artwork-empty"><span>In process</span><small>Cover pending</small></span>':art(images[row.artwork],row.kind)}
      ${formatBadge(row.kind)}
      <span class="studio-feed-caption"><i class="studio-dot" data-stage="${e(row.status)}" aria-hidden="true"></i><span>${e(row.title)}</span></span>
      <span class="sr-only" id="studio-tile-state-${i}">${entryState(row)} &middot; ${planningDateLabel(row.planned_on)}</span>
    </button>`;
  }).join('');
  return `<div class="studio-feed" ${profileAspect} role="group" aria-label="Feed post tiles"${rows.some(canMove)?' aria-describedby="studio-feed-instructions"':''}>${tiles}</div>`;
}

const entryTarget=row=>`data-studio-${row.workTask?'task':row.plannerEntry?'plan':'open'}="${e(row.id)}"`;
const entryState=row=>row.placeholder?'In process':row.workTask?(row.status==='done'?'Completed':'Work task'):
  row.plannerEntry?(row.plan?.checked?'Done':kindName(row.kind)):STATUS[row.status] || 'Draft';

export function studioWorkspace({clients,clientId,actor,canReview,canEdit,view,day,calendarMode,today,rows,images,loading,error,
  gridPage=0,hasMore=false,gridEditing=false,gridNotice='',moving=false,exporting=false,holidays='all',showWork=false,
  selectionMode='',selection=new Map(),reviewNotice='',whatsappMessage=''}) {
  const client=clients.find(item=>item.id===clientId);
  if (!client) return '<section class="studio-empty"><h3>No brands in Studio</h3><p>Add a client in Work or ask an admin to assign you to a client.</p></section>';
  const canMove=row=>!row.placeholder && gridEditing && !moving && !exporting && row.status!=='posted' && canEdit(row);
  const mode=view==='calendar'?calendarMode:'month';
  const {label,first,last,days,prefix,suffix}=studioCalendarWindow(day,mode);
  const inWeek=mode==='week';
  const canSelect=(row,action=selectionMode)=>canSelectReviewPost(row,action,canEdit);
  const requestReady=rows.some(row=>canSelect(row,'internal'));
  const proofReady=rows.some(row=>canSelect(row,'client'));
  const listByDay=new Map();
  if(view==='calendar') {
    for (const row of rows) {
      if(!listByDay.has(row.planned_on))listByDay.set(row.planned_on,[]);
      listByDay.get(row.planned_on).push(row);
    }
  }
  const entry=row=>{
    const picked=selection.has(row.id),state=entryState(row);
    const isReminder=row.kind==='reminder' && row.plannerEntry;
    const checked=isReminder && row.plan.checked;
    const label=`${kindName(row.kind)}: ${e(row.title)}`;
    const cover=inWeek && !row.placeholder?images[row.artwork]:null;
    const attributes=selectionMode?`data-studio-pick="${e(row.id)}" aria-pressed="${picked}"${canSelect(row)&&(picked||selection.size<REVIEW_BATCH_LIMIT)&&!exporting?'':' disabled'}`:entryTarget(row);
    const card=`<button class="studio-event studio-event-${e(row.kind)}${inWeek?' studio-week-card':''}" data-color="${calendarColor(row.calendar_color)}" type="button" ${attributes} aria-label="${label}${checked?', Done':''}" title="${label} &middot; ${state}">
      ${cover?`<img src="${safeUrl(cover)}" alt="" loading="lazy" draggable="false">`:''}
      <span class="studio-event-copy"><i class="studio-dot" data-stage="${e(row.status)}" aria-hidden="true"></i><span>${e(row.title)}</span></span>
      ${inWeek?`<small>${state===kindName(row.kind)?state:`${kindName(row.kind)} &middot; ${state}`}</small>`:checked?'<small>Done</small>':''}
    </button>`;
    return isReminder?`<div class="calendar-reminder-card studio-reminder-row"${checked?' data-checked':''}>
      ${selectionMode?'':reminderCheckbox(row.plan,actor,'studio')}${card}</div>`:card;
  };
  const holidayByDay=new Map(days.map(day=>[day,calendarHolidays(day,holidays)]));
  const renderHolidays=day=>`<div class="calendar-holidays">${holidayByDay.get(day).map(item=>`<span title="${e(item.label)}: ${e(item.name)}">${e(item.name)}</span>`).join('')}</div>`;
  const agendaDays=inWeek?days:days.filter(day=>listByDay.has(day)||holidayByDay.get(day).length);
  const dayButton=(date,label)=>`<button class="studio-day-number" type="button" data-studio-date="${date}" aria-label="Plan content for ${planningDateLabel(date)}"${selectionMode?' disabled':''}>${label}</button>`;
  return `<div class="studio-toolbar">
    <div class="studio-context"><h1>Content studio</h1>
    ${clients.length>1?`<label class="studio-brand-control"><span class="sr-only">Brand</span><select aria-label="Brand" data-studio-client>${clients.map(item=>`<option value="${e(item.id)}"${item.id===clientId?' selected':''}>${e(item.name)}</option>`).join('')}</select></label>`:
      `<strong>${e(client.name)}</strong>`}</div>
    <div class="studio-segment" aria-label="Content view">
      <button type="button" data-studio-view="calendar" aria-pressed="${view==='calendar'}">${calendarIcon} SM Calendar</button>
      <button type="button" data-studio-view="feed" aria-pressed="${view==='feed'}">${feedIcon} Instagram grid</button>
      ${canReview?`<button type="button" data-studio-view="review" aria-pressed="${view==='review'}">Internal review</button>`:''}
      <button type="button" data-studio-view="schedule" aria-pressed="${view==='schedule'}">Work schedule</button>
    </div>
    <button class="studio-primary studio-compose" type="button" data-studio-action="new"${view==='schedule'?' disabled aria-hidden="true"':''}>+ New content</button>
  </div>
  ${view==='schedule'?'<div data-studio-schedule></div>':`<section class="studio-surface" aria-busy="${loading || moving || exporting}" aria-label="${view==='feed'?'Instagram feed preview':view==='review'?'Review queue':'SM Calendar'}">
    <header class="studio-surface-head">
      <div class="studio-date-heading">
        ${view==='calendar'?calendarSpanControl(mode):''}
        ${view!=='review'?`<div class="studio-controls" role="group" aria-label="Navigate ${inWeek?'weeks':'months'}">
          <button type="button" class="studio-quiet" data-studio-action="prev" aria-label="Previous ${mode}"${shiftStudioCalendar(day,mode,-1)?'':' disabled'}>&lsaquo;</button>
          <button type="button" class="studio-quiet" data-studio-action="next" aria-label="Next ${mode}"${shiftStudioCalendar(day,mode,1)?'':' disabled'}>&rsaquo;</button>
          ${today<first||today>last?'<button type="button" class="studio-quiet" data-studio-action="today">Today</button>':''}</div>`:''}
        <div><h2>${view==='feed'?'Planned Instagram grid':view==='review'?'Waiting for internal review':label}</h2>
        ${view==='feed'?`<p>${label} &middot; Feed posts, latest planned date first</p>`:''}</div>
      </div>
      <div class="studio-controls">
        ${view==='calendar'?`<details class="studio-filters"><summary class="studio-quiet">View options</summary><div>
          <label class="studio-overlay-control"><input type="checkbox" data-studio-work${showWork?' checked':''}> Show work</label>
          <label>Holiday layer <select class="form-control" data-studio-holidays>
            ${Object.entries(CALENDAR_LAYERS).map(([id,label])=>`<option value="${id}"${id===holidays?' selected':''}>${e(label)}</option>`).join('')}</select></label>
        </div></details>
        <button type="button" class="studio-quiet" data-studio-action="review-start"${selectionMode||loading||!requestReady?' disabled':''}>Request approvals</button>
        ${proofReady?`<button type="button" class="studio-quiet" data-studio-action="proof-start"${selectionMode||loading?' disabled':''}>Prepare client proof</button>`:''}`:''}
        <button type="button" class="studio-quiet" data-studio-action="refresh" aria-label="Refresh content">&#x21bb;</button>
        ${view==='feed'?`<button type="button" class="studio-quiet" data-studio-action="export"${exporting||loading?' disabled':''}>${exporting?'Preparing PDF...':'Export this grid as PDF'}</button>`:''}
      </div>
    </header>
    ${view==='calendar'&&reviewNotice?`<p class="studio-feed-message" role="status">${e(reviewNotice)}</p>`:''}
    ${view==='calendar'&&whatsappMessage?`<div class="studio-proof-note studio-controls"><textarea aria-label="WhatsApp message" readonly rows="2">${e(whatsappMessage)}</textarea><button type="button" class="studio-quiet" data-studio-action="copy-proof">Copy WhatsApp message</button></div>`:''}
    ${view==='feed'?`<p class="sr-only" role="status" data-studio-feed-hint></p>
      ${rows.some(canMove)?'<p class="studio-feed-message" id="studio-feed-instructions">Drag posts to swap dates. On touch, press and hold. With a keyboard, press M and choose a tile.</p>':''}
      ${gridNotice?`<p class="studio-feed-message" role="status">${e(gridNotice)}</p>`:''}
      ${!loading&&!error&&!gridEditing?'<p class="studio-feed-message">To move or delete posts, apply 20261125_studio_grid_editing.sql in Supabase.</p>':''}`:''}
    ${error?`<div class="studio-empty" role="alert"><h3>Could not load content</h3><p>${e(error)}</p></div>`:loading?
      '<div class="studio-empty" role="status">Loading content...</div>':view==='feed'?feedGrid(rows,images,canMove):view==='review'?
      `<div class="studio-review-list">${rows.length?rows.map(row=>`<div>${entry(row)}<time datetime="${e(row.planned_on)}">${planningDateLabel(row.planned_on)}</time></div>`).join(''):
        '<div class="studio-empty"><h3>No drafts to review</h3><p>Drafts submitted for review appear here.</p></div>'}</div>`:
      `<div class="studio-month${inWeek?' studio-week':''}">
        ${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>mark('studio-weekday',day)).join('')}
        ${mark('studio-spacer','').repeat(prefix)}
        ${days.map(day=>`<div class="studio-day${day===today?' studio-day-today':day<today?' calendar-past':''}">
          ${dayButton(day,Number(day.slice(8)))}
          ${renderHolidays(day)}
          ${(listByDay.get(day)||[]).map(entry).join('')}
        </div>`).join('')}
        ${mark('studio-spacer','').repeat(suffix)}
      </div>
      <div class="studio-agenda">
        ${agendaDays.length?agendaDays.map(day=>`<section${day<today?' class="calendar-past"':''}><h3>${dayButton(day,plannerDateLabel(day)+' +')}</h3>${renderHolidays(day)}${(listByDay.get(day)||[]).map(entry).join('')}</section>`).join(''):
          '<div class="studio-empty"><h3>No content this month</h3><p>Choose New content to plan a post.</p></div>'}
      </div>`}
    ${view==='calendar'&&selectionMode?`<div class="studio-batch-bar studio-controls" role="group" aria-label="Review selection">
      <button class="studio-quiet" type="button" data-studio-action="batch-cancel"${exporting?' disabled':''}>Cancel</button>
      <span role="status">${selection.size} selected${selection.size===REVIEW_BATCH_LIMIT?' (limit)':''}</span>
      <button class="studio-primary" type="button" data-studio-action="batch-confirm"${!selection.size||exporting?' disabled':''}>${exporting?'Working...':selectionMode==='client'?'Download client proof':'Submit for internal review'}</button>
    </div>`:''}
    ${view==='feed'&&!error&&(gridPage>0||hasMore)?`<div class="studio-feed-pager studio-controls" role="group" aria-label="Grid pages">
      <button type="button" class="studio-quiet" data-studio-action="feed-prev" aria-label="Previous grid page"${gridPage>0?'':' disabled'}>&lsaquo;</button>
      <span>Page ${gridPage+1}</span>
      <button type="button" class="studio-quiet" data-studio-action="feed-next" aria-label="Next grid page"${hasMore?'':' disabled'}>&rsaquo;</button>
    </div>`:''}
  </section>`}`;
}

const decisionButton=(action,label,style='primary')=>`<button class="studio-${style}" type="submit" data-studio-decision="${action}">${label}</button>`;
function workflowDecision(status,canReview,canEdit) {
  if(status==='in_review' && canReview) return `<form data-studio-form="decision">
    <label>Review note<textarea name="note" rows="2" maxlength="2000" placeholder="Optional for approval; required for changes"></textarea></label>
    <div class="studio-controls">${decisionButton('approve_internal','Approve draft')}${decisionButton('request_changes','Request changes','quiet')}</div>
  </form>`;
  if(status==='ready_to_send' && canEdit) return `<form data-studio-form="decision">
    <p class="studio-note">Share the draft on WhatsApp, then record it here. Studio does not send it.</p>
    <label>Shared link (optional)<input type="url" name="note" maxlength="2000" placeholder="https://drive.google.com/..."></label>
    <div class="studio-controls">${decisionButton('record_sent','Mark as sent')}</div>
  </form>`;
  if(status==='awaiting_client' && canEdit) return `<form data-studio-form="decision">
    <label>Client response<textarea name="note" rows="2" maxlength="2000" required placeholder="Who replied, when, and what they said"></textarea></label>
    <div class="studio-controls">${decisionButton('record_approval','Record client approval')}${decisionButton('record_changes','Record requested changes','quiet')}</div>
  </form>`;
  return '';
}

export function studioDrawer({detail,editing,canReview,canEdit,nameFor=()=>null,error=''}) {
  const {post,feedback=[],image,fromGrid=false,reschedule=false,deliverableStage,completing}=detail||{};
  const requireArtwork=completing||deliverableStage==='approval'||deliverableStage==='final';
  const cover= safeUrl(image);
  const close='<button type="button" class="studio-quiet studio-close" data-studio-action="close" aria-label="Close content">&times;</button>';
  const heading=editing?(completing?'Complete social brief':deliverableStage==='approval'?'Post for approval':deliverableStage==='final'?'Final post':reschedule?'Reschedule post':post?.version?'Edit content':fromGrid?'New post':'Plan content'):post?.title||'Content';
  return `<header class="studio-drawer-head"><div><p class="studio-kicker">${e(post?kindName(post.kind):'Studio')}</p>
    <h2 id="studio-drawer-title">${e(heading)}</h2></div>${close}</header>
    <div class="studio-drawer-body">
      <p data-studio-error role="status">${e(error)}</p>
      ${!post?(error?'':'<p>Loading content...</p>'):editing?`<form data-studio-form="post">
        ${reschedule?'<p class="studio-note">This tile has no date. Choose a planned date to move the post.</p>':''}
        <label>Title<input name="title" maxlength="140" required value="${e(post.title)}" placeholder="Spring menu launch"></label>
        <div class="studio-fields">
          <label>Format<select name="kind" aria-label="Format">${Object.entries(FEED_FORMATS).map(([kind,label])=>
            `<option value="${kind}"${post.kind===kind?' selected':''}>${label}</option>`).join('')}
            ${post.kind==='story'?'<option value="story" selected>Legacy story</option>':''}</select></label>
          <label>Planned date<input type="date" name="date" min="0001-01-01" max="9999-12-31" required value="${e(post.planned_on)}"></label>
        </div>
        <label>Artwork <small>JPG, PNG or WebP up to 6 MB. ${requireArtwork?'Required for review.':'You can add a cover later.'} 1080 x 1440 fits the profile grid.</small><input type="file" name="artwork" accept="image/jpeg,image/png,image/webp"${requireArtwork&&!post.artwork?' required':''}></label>
        <div class="studio-edit-thumb" ${profileAspect} data-studio-preview data-format="${e(post.kind)}"${cover==='#'?' hidden':''}>
          <img alt="${post.kind==='story'?'Cover preview':'Profile grid crop preview'}"${cover==='#'?'':` src="${cover}"`}>
          ${formatBadge('reel')}${formatBadge('carousel')}
        </div>
        <label>Caption<textarea name="caption" rows="5" maxlength="5000" placeholder="Write the copy the client will review">${e(post.caption)}</textarea></label>
        <label>Google Drive link <small>Optional until posting.</small><input aria-label="Google Drive link" type="url" name="drive" maxlength="2000" placeholder="https://drive.google.com/..." value="${e(post.drive_url||'')}"></label>
        ${post.status && post.status!=='draft'?'<p class="studio-note">Saving an edit returns this item to Draft. Send it for review again when ready.</p>':''}
        <div class="studio-controls"><button class="studio-primary" type="submit">${completing?'Complete and submit':deliverableStage==='approval'?'Submit for internal review':deliverableStage==='final'?'Save final post':'Save draft'}</button>
          ${post.version?'<button class="studio-quiet" type="button" data-studio-action="cancel">Cancel edit</button>':''}
        </div>
      </form>`:`
        <div class="studio-post-meta">${statusPill(post.status)}<span>${planningDateLabel(post.planned_on)}</span></div>
        <div class="studio-artwork${post.kind==='story'?' studio-artwork-story':''}" data-format="${e(post.kind)}">${art(image,post.kind)}${formatBadge(post.kind)}</div>
        ${post.caption?`<section class="studio-caption"><h3>Caption</h3><p>${e(post.caption)}</p></section>`:''}
        ${post.drive_url && safeUrl(post.drive_url)!=='#'?`<p><a class="brief-link" href="${safeUrl(post.drive_url)}" target="_blank" rel="noopener noreferrer">Open Google Drive file</a></p>`:''}
        ${canEdit?`<div class="studio-controls">
          ${post.status!=='posted'?'<button class="studio-quiet" type="button" data-studio-action="edit">Edit content</button>':''}
          ${post.status==='draft'&&post.artwork?'<button class="studio-primary" type="button" data-studio-action="submit_review">Submit for internal review</button>':''}
          ${post.status==='approved'&&isDriveLink(post.drive_url)?'<button class="studio-primary" type="button" data-studio-action="mark_posted">Mark as posted</button>':''}
          ${post.status!=='posted'?'<button class="studio-quiet studio-danger" type="button" data-studio-action="archive">Delete from plan</button>':''}
        </div>
        ${post.status==='draft'&&!post.artwork?'<p class="studio-note">Add artwork before submitting for review.</p>':''}
        ${post.status==='approved'?(isDriveLink(post.drive_url)?
          '<p class="studio-note">Post manually on Instagram, then mark it as posted here.</p>':
          `<form data-studio-form="final-link"><label>Final Google Drive link<input type="url" name="drive" maxlength="2000" placeholder="https://drive.google.com/..." required></label>
          <p class="studio-note">Add the final file before posting. This keeps the client approval intact.</p>
          <div class="studio-controls"><button class="studio-primary" type="submit">Save final link</button></div></form>`):''}`:''}
        ${workflowDecision(post.status,canReview,canEdit)}
        ${post.status!=='draft' || feedback.length?`<section class="studio-feedback">
          <h3>Review activity</h3>
          ${feedback.length?`<ul>${feedback.map(comment=>`<li>
            <strong>${e(nameFor(comment.created_by) || (comment.from_client?'Client':'Studio team'))}</strong>
            ${comment.created_at?mark('studio-action-label',e(new Date(comment.created_at).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}))):''}
            ${comment.action==='comment'?'':mark('studio-action-label',activityLabels[comment.action]||'')}
            ${comment.creative_revision!==post.creative_revision?mark('studio-action-label','Earlier version'):''}
            ${comment.body?(comment.action==='sent_to_client'&&safeUrl(comment.body)!=='#'
              ?`<p><a href="${safeUrl(comment.body)}" target="_blank" rel="noopener noreferrer">Open shared draft</a></p>`:`<p>${e(comment.body)}</p>`):''}
          </li>`).join('')}</ul>`:'<p class="studio-note">No feedback yet.</p>'}
          ${post.status!=='draft'?`<form data-studio-form="comment">
            <label>Feedback<textarea name="comment" rows="2" maxlength="2000" placeholder="Leave a note on this version"></textarea></label>
            <div class="studio-controls">
              <button class="studio-quiet" type="submit">Send comment</button>
            </div>
          </form>`:''}
        </section>`:''}
      `}
    </div>`;
}
