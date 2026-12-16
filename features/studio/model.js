import {plannerWindow,shiftPlannerWindow} from '../planner/model.js';

export const FEED_PAGE_SIZE = 9;
export const REVIEW_BATCH_LIMIT = 50;
export const PROFILE_TILE = Object.freeze({width:3,height:4});
export const BRIEF_FEED_ORDER = 2147483647;

export function profileTileCrop(width,height) {
  const scale=Math.min(width/PROFILE_TILE.width,height/PROFILE_TILE.height);
  const cropWidth=PROFILE_TILE.width*scale,cropHeight=PROFILE_TILE.height*scale;
  return {x:(width-cropWidth)/2,y:(height-cropHeight)/2,width:cropWidth,height:cropHeight};
}

export function isDriveLink(value) {
  return typeof value==='string' && value.length<=2000 && !/\s|\\/.test(value)
    && /^https:\/\/drive\.google\.com\/.+$/i.test(value);
}

export function feedOrder(a,b) {
  return b.planned_on.localeCompare(a.planned_on) ||
    (a.feed_order??0)-(b.feed_order??0) || b.id.localeCompare(a.id);
}
export const FEED_FORMATS = {post:'Post',reel:'Reel',carousel:'Carousel'};
export const ARTWORK_EXTENSIONS = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
export const ARTWORK_MAX_BYTES = 6 * 1024 * 1024;

export function artworkExtension(file) {
  return file && file.size<=ARTWORK_MAX_BYTES && Object.hasOwn(ARTWORK_EXTENSIONS,file.type)
    ? ARTWORK_EXTENSIONS[file.type] : null;
}

const format = options => new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',...options});
const monthFormat = format({month:'long',year:'numeric'});
const dayFormat = format({weekday:'long',day:'numeric',month:'long',year:'numeric'});
const isoDay = date => date.toISOString().slice(0,10);
const parseDay = value => new Date(value+'T00:00:00Z');

export function isPlanningDate(value) {
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = parseDay(value);
  return Number.isFinite(date.getTime()) && isoDay(date)===value;
}

export function planningDateLabel(date) {return dayFormat.format(parseDay(date));}

export function shiftMonth(month,offset) {
  const date=parseDay(month+'-01');
  date.setUTCMonth(date.getUTCMonth()+offset);
  return date.getUTCFullYear()>=1 && date.getUTCFullYear()<=9999 ? isoDay(date).slice(0,7) : null;
}

export function calendarMonth(month) {
  const first=month+'-01';
  const date=parseDay(first);
  const label=monthFormat.format(date);
  const prefix=(date.getUTCDay()+6)%7;
  date.setUTCMonth(date.getUTCMonth()+1,0);
  const last=isoDay(date);
  const days=Array.from({length:date.getUTCDate()},(_,index)=>month+'-'+String(index+1).padStart(2,'0'));
  return {first,last,label,prefix,days,suffix:(7-(prefix+days.length)%7)%7};
}

export function studioCalendarWindow(day,mode) {
  return mode==='week'?{...plannerWindow(day,'week'),prefix:0,suffix:0}:calendarMonth(day.slice(0,7));
}

export function shiftStudioCalendar(day,mode,offset) {
  const next=mode==='week'?shiftPlannerWindow(day,'week',offset):
    (shiftMonth(day.slice(0,7),offset)||'')+'-01';
  if(!isPlanningDate(next))return null;
  return mode==='week'&&!studioCalendarWindow(next,mode).days.every(isPlanningDate)?null:next;
}

export function canSelectReviewPost(row,mode,canEdit) {
  return Boolean(row.artwork && Object.hasOwn(FEED_FORMATS,row.kind) &&
    !row.workTask && !row.plannerEntry && canEdit(row) &&
    row.status===(mode==='client'?'ready_to_send':'draft'));
}
