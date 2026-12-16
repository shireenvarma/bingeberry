export const ENTRY_KINDS = {task:'Task',shoot:'Shoot',meeting:'Meeting',event:'Event',reminder:'Reminder',social:'Social media post'};
export const FORMATS = {post:'Post',reel:'Reel',carousel:'Carousel'};
export const PLANNER_VIEWS = {month:'Month',week:'Week',three:'3 days',day:'Day'};
export const isCompletedReminder = entry => entry.kind==='reminder' && Boolean(entry.checked);
export const isCalendarEntryDone = entry => isCompletedReminder(entry) || entry.status==='done' || entry.status==='posted';
const span = {week:7,three:3,day:1};
const weekday = day => (new Date(day+'T12:00:00Z').getUTCDay()+6)%7;
const iso = date => date.toISOString().slice(0,10);
const from = day => new Date(day+'T12:00:00Z');
const display = (day,options) => new Intl.DateTimeFormat('en-IN',{timeZone:'UTC',...options}).format(from(day));

export function isPlannerDate(day) {
  return typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= '1901-01-01' && day <= '9998-12-31'
    && Number.isFinite(+from(day)) && iso(from(day))===day;
}

function addDays(day,delta) {
  const date=from(day);
  date.setUTCDate(date.getUTCDate()+delta);
  return iso(date);
}

export const plannerDateLabel = day => display(day,{weekday:'short',day:'numeric',month:'short'});

export function plannerWindow(day,view) {
  const monthStart=day.slice(0,7)+'-01';
  const monthEnd=from(monthStart);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth()+1,0);
  const first=view==='month' ? addDays(monthStart,-weekday(monthStart)) : view==='week' ? addDays(day,-weekday(day)) : day;
  const count=view==='month' ? weekday(monthStart)+monthEnd.getUTCDate()+6-weekday(iso(monthEnd)) : span[view];
  const days=Array.from({length:count},(_,i)=>addDays(first,i));
  const last=days.at(-1);
  const label=view==='month' ? display(day,{month:'long',year:'numeric'}) :
    view==='day' ? display(day,{weekday:'long',day:'numeric',month:'long',year:'numeric'}) :
      `${display(first,{day:'numeric',month:'short',...(first.slice(0,4)!==last.slice(0,4)?{year:'numeric'}:{})})} - ${display(last,{day:'numeric',month:'short',year:'numeric'})}`;
  return {first,last,days,label};
}

export function shiftPlannerWindow(day,view,delta) {
  if(view!=='month')return addDays(day,span[view]*delta);
  const date=from(day);
  date.setUTCMonth(date.getUTCMonth()+delta,1);
  return iso(date);
}

// Work already supplies these records. Project them by due date instead of copying them.
export function projectCalendarTasks(tasks,{actor,admin,client,first,last}) {
  if(!actor)return [];
  return tasks.filter(task=>task.date>=first && task.date<=last &&
      !(task.socialFormat && task.status==='done') &&
      (admin || task.assignees.includes(actor)) &&
      (!client || (client==='personal' ? !task.clients.length : task.clients.includes(client))))
    .map(task=>({id:task.id,kind:task.socialFormat?'social':'task',format:task.socialFormat,task:true,date:task.date,title:task.title,status:task.status,
      priority:task.priority,calendarColor:task.calendarColor,assignees:task.assignees,clientId:client==='personal'?null:client || task.clients[0]}));
}

export function projectRecurring(templates,tasks,{actor,admin,client,first,last,today,saved=[]}) {
  const used=new Set([...saved.map(row=>`${row.template_id}:${row.due_date}`),
    ...tasks.filter(task=>task.recurringTemplateId).map(task=>`${task.recurringTemplateId}:${task.date}`)]);
  const entries=[];
  for (const template of templates) {
    if(!template.id || !isPlannerDate(template.anchorDate))continue;
    const clients=template.clientIds||[], assignees=template.assignedIds||[];
    if((!admin && !assignees.includes(actor)) || (client && (client==='personal'?clients.length:!clients.includes(client))))continue;
    const anchor=from(template.anchorDate);
    for(let day=first;day<=last;day=addDays(day,1)) {
      if(day<=today || day<template.anchorDate || used.has(`${template.id}:${day}`))continue;
      const date=from(day);
      const limit=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
      if(template.repeatType!=='daily' &&
        !(template.repeatType==='weekly' && date.getUTCDay()===anchor.getUTCDay()) &&
        !(template.repeatType==='monthly' && date.getUTCDate()===Math.min(anchor.getUTCDate(),limit)))continue;
      entries.push({id:template.id,title:template.name,kind:'task',series:true,date:day,clientId:clients[0],calendarColor:template.calendarColor});
    }
  }
  return entries;
}

export function googleMeetUrl(value) {
  const input=String(value||'').trim();
  if(!input)return '';
  const match=/^(https:\/\/meet\.google\.com\/[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3})\/?(?:[?#][^\s]*)?$/i.exec(input);
  if(!match)throw new Error('Paste a valid Google Meet link, such as https://meet.google.com/abc-defg-hij.');
  return match[1].toLowerCase();
}
