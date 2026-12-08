const dayFormat=new Intl.DateTimeFormat('en-IN',{dateStyle:'full',timeZone:'Asia/Kolkata'});
const timeFormat=new Intl.DateTimeFormat('en-IN',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Asia/Kolkata'});
const scheduleFormat=new Intl.DateTimeFormat('en-IN',{dateStyle:'full',timeStyle:'short',timeZone:'Asia/Kolkata'});
const encoder=new TextEncoder();
const clean=value=>String(value||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim();
const calendarText=value=>value.replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/[,;]/g,'\\$&');
const calendarDate=value=>value.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');

function foldCalendarLine(line) {
  let folded='',length=0;
  for(const char of line) {
    const bytes=encoder.encode(char).length;
    if(length+bytes>75) {folded+='\r\n ';length=1;}
    folded+=char;length+=bytes;
  }
  return folded;
}

function calendarAddress(value) {
  const email=(value.match(/<([^<>]+)>$/)?.[1]||value).trim();
  const match=/^([^@\s<>]+)@([a-z0-9.-]+)$/i.exec(email);
  return match?`mailto:${encodeURIComponent(match[1])}@${match[2]}`:null;
}

function meetingCalendar(job,from,start,link,title,now) {
  if(job.stage==='reminder'||!/^[-a-f0-9]{36}$/i.test(job.meeting_id||''))return undefined;
  const organizer=calendarAddress(from),guest=calendarAddress(job.email);
  if(!organizer||!guest)return undefined;
  const cancel=job.stage==='cancel',method=cancel?'CANCEL':'REQUEST';
  const lines=[
    'BEGIN:VCALENDAR','PRODID:-//BingeBerry//Meeting Invitations//EN','VERSION:2.0',`METHOD:${method}`,
    'BEGIN:VEVENT',`UID:${job.meeting_id}@bingeberry.com`,`SEQUENCE:${job.meeting_revision??0}`,
    `DTSTAMP:${calendarDate(now)}`,`DTSTART:${calendarDate(start)}`,
    `DTEND:${calendarDate(new Date(start.getTime()+30*60_000))}`,`SUMMARY:${calendarText(title)}`,
    `ORGANIZER:${organizer}`,`ATTENDEE${cancel?'':';RSVP=TRUE'}:${guest}`,
    `STATUS:${cancel?'CANCELLED':'CONFIRMED'}`,
  ];
  if(link&&!cancel)lines.push(`LOCATION:${calendarText(link)}`,`URL:${link}`,`DESCRIPTION:Join on Google Meet: ${link}`);
  lines.push('END:VEVENT','END:VCALENDAR');
  const content=lines.map(foldCalendarLine).join('\r\n')+'\r\n';
  return {method,content};
}

export function buildGuestMessage(job,from,now=new Date()) {
  const title=clean(job.title),start=new Date(job.starts_at);
  const response=job.reply_to?`Organizer: ${job.reply_to}\nReply to this email to contact the organizer.`:'';
  if(job.kind==='meeting') {
    const greeted=clean(job.recipient_name);
    const cancel=job.stage==='cancel',reminder=job.stage==='reminder',updated=Boolean(job.meeting_updated);
    const subject=`Meeting ${cancel?'cancelled':reminder?'reminder':updated?'updated':'invitation'}: ${title}`;
    const message=cancel?`Your meeting, "${title}", has been cancelled. You no longer need to join.`
      :reminder?`A quick reminder about your upcoming meeting, "${title}".`
      :updated?`The details for "${title}" have changed. Please use the updated information below.`
      :`You're invited to "${title}". Here are the meeting details:`;
    const link=!cancel&&/^https:\/\/meet\.google\.com\/[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3}$/.test(job.meeting_url||'')?job.meeting_url:'';
    const when=`Date: ${dayFormat.format(start)}\nTime: ${timeFormat.format(start)} (IST)`;
    const text=[`Hi ${greeted||'there'},`,message,when,link&&`Join on Google Meet:\n${link}`,response,'Best,\nBingeBerry'].filter(Boolean).join('\n\n');
    return {subject,text,calendar:meetingCalendar(job,from,start,link,title,now)};
  }
  const task=job.kind==='task',kind={shoot:'Shoot',event:'Event',task:'Task'}[job.kind]||'Calendar entry';
  const when=(task?dayFormat:scheduleFormat).format(start);
  return {
    subject:`${kind} ${job.stage==='invite'?'scheduled':'reminder'}: ${title}`,
    text:`${title}\n${task?'Due':'When'}: ${when}${task?'':' (IST)'}\n\n${response||'This email was sent by BingeBerry.'}`,
  };
}

export function resendCalendarAttachment(calendar) {
  return {filename:'meeting.ics',content:btoa(Array.from(encoder.encode(calendar.content),value=>String.fromCharCode(value)).join(''))};
}
