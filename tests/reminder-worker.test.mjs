import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createGmailTransport} from '../supabase/functions/task-reminders/gmail.mjs';
import {buildGuestMessage,resendCalendarAttachment} from '../supabase/functions/task-reminders/guest-message.mjs';

const source=fs.readFileSync(new URL('../supabase/functions/task-reminders/index.ts',import.meta.url),'utf8')
 .replace(/^import .+\n/gm,'');
const grant=Buffer.from(JSON.stringify({email:'contact@bingeberry.com',clientId:'test-client',
 clientSecret:'test-secret',refreshToken:'test-refresh'})).toString('base64url');
const gmailSettings={WORK_INVITES_PROVIDER:'gmail',WORK_INVITES_FROM:'BingeBerry <contact@bingeberry.com>',
 WORK_INVITES_GMAIL_OAUTH:grant,RESEND_API_KEY:null};
const schedulerRequest=()=>new Request('https://example.com',{headers:{authorization:'Bearer scheduler-secret'}});
const meetingId='20000000-0000-0000-0000-000000000432';
const meetingLink='https://meet.google.com/abc-defg-hij';
function worker(overrides={},providerStatus=200,tokenStatus=200,legacy=false) {
 const env={REMINDER_CRON_SECRET:'scheduler-secret',RESEND_API_KEY:'provider-secret',REMINDER_FROM:'tasks@example.com',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'service-secret',...overrides};
 const calls=[];let handler;
 vm.runInNewContext(source,{Deno:{env:{get:key=>env[key]},serve:fn=>{handler=fn;}},createGmailTransport,buildGuestMessage,resendCalendarAttachment,Request,Response,AbortSignal,setTimeout:fn=>fn(),fetch:async(url,options)=>{
   calls.push({url,...options});
   if(url.endsWith('claim_task_reminders'))return Response.json([{id:'job',email:'team@example.com',task_name:'Campaign',due_date:'2026-11-13',attempt:1}]);
   if(legacy&&url.endsWith('claim_work_guest_deliveries_v2'))return Response.json({code:'PGRST202'},{status:404});
   if(url.includes('/rpc/claim_work_guest_deliveries'))return Response.json([
     {id:'invite',email:'outside@example.com',stage:'invite',title:'Review creative',kind:'meeting',starts_at:'2026-12-10T05:30:00Z',reply_to:'organizer@example.com',attempt:1,
       ...(legacy?{}:{meeting_id:meetingId,meeting_url:meetingLink,recipient_name:'Priya'})},
     {id:'reminder',email:'another@example.com',stage:'reminder',title:'Review creative',kind:'meeting',starts_at:'2026-12-10T05:30:00Z',attempt:2,
       ...(legacy?{}:{meeting_id:meetingId,meeting_url:meetingLink})},
   ]);
   if(url.includes('api.resend.com'))return new Response('{}',{status:providerStatus});
   if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'access-token',expires_in:3600},{status:tokenStatus});
   if(url.startsWith('https://gmail.googleapis.com/'))return Response.json({id:'gmail-id'},{status:providerStatus});
   return new Response(null,{status:204});
 }});
 return {handler,calls};
}
test('reminder worker rejects unauthenticated invocations and missing provider settings',async()=>{
 const {handler,calls}=worker();assert.equal((await handler(new Request('https://example.com'))).status,401);assert.equal(calls.length,0);
 const missing=worker({RESEND_API_KEY:null});assert.equal((await missing.handler(new Request('https://example.com',{headers:{authorization:'Bearer scheduler-secret'}}))).status,503);
});

test('Gmail delivers invitations and reminders without Resend or mailbox read access',async()=>{
 const {handler,calls}=worker(gmailSettings);
 const result=await handler(schedulerRequest());
 assert.deepEqual(await result.json(),{sent:0,claimed:0,guestSent:2,guestClaimed:2});
 assert.equal(calls.filter(call=>call.url==='https://oauth2.googleapis.com/token').length,1);
 assert.equal(calls.some(call=>call.url.endsWith('claim_task_reminders')||call.url.includes('resend.com')),false);
 const sends=calls.filter(call=>call.url==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
 assert.equal(sends.length,2);
 const [invite,reminder]=sends.map(call=>Buffer.from(JSON.parse(call.body).raw,'base64url').toString());
 assert.match(invite,/\r\nTo: <outside@example.com>\r\nReply-To: <organizer@example.com>\r\n/);
 assert.match(invite,/Message-ID: <work-guest-invite@bingeberry.com>/);
 assert.match(invite,/Content-Type: text\/calendar; charset=UTF-8; method=REQUEST/);
 assert.doesNotMatch(reminder,/text\/calendar/);
 const decodedCalendar=Buffer.from(invite.match(/filename="meeting\.ics"\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/)[1],'base64').toString('utf8');
 assert.match(decodedCalendar,new RegExp('UID:'+meetingId+'@bingeberry\\.com'));
 assert.match(decodedCalendar,/URL:https:\/\/meet\.google\.com\/abc-defg-hij/);
 assert.match(reminder,/\r\nTo: <another@example.com>\r\nSubject:/);
 assert.equal(sends[0].headers.authorization,'Bearer access-token');
 assert.equal(calls.filter(call=>call.url.endsWith('finish_work_guest_delivery')).length,2);
});

test('rescheduling and cancelling preserve the calendar UID and update the time or omit the link',()=>{
 const job={email:'client@example.com',title:'Review, confirm',kind:'meeting',starts_at:'2026-12-10T05:30:00Z',
   meeting_url:meetingLink,meeting_id:meetingId,meeting_revision:2,meeting_updated:true,recipient_name:'Priya'};
 const from='BingeBerry <contact@bingeberry.com>';
 const update=buildGuestMessage({...job,stage:'invite'},from);
 const cancel=buildGuestMessage({...job,stage:'cancel',meeting_revision:3},from);
 assert.match(update.subject,/Meeting updated/);
 assert.match(update.text,/^Hi Priya,/);
 assert.match(update.text,/Date:.+10 December 2026[\s\S]*Time: 11:00.*IST[\s\S]*https:\/\/meet\.google\.com\/abc-defg-hij/);
 assert.match(update.calendar.content,/METHOD:REQUEST[\s\S]*SEQUENCE:2[\s\S]*DTSTART:20261210T053000Z/);
 assert.match(update.calendar.content,/SUMMARY:Review\\, confirm/);
 assert.match(cancel.subject,/Meeting cancelled/);
 assert.doesNotMatch(cancel.text,/https:\/\/meet\.google\.com/);
 assert.match(cancel.calendar.content,/METHOD:CANCEL[\s\S]*SEQUENCE:3[\s\S]*STATUS:CANCELLED/);
 assert.equal(cancel.calendar.content.match(/UID:.+/)[0],update.calendar.content.match(/UID:.+/)[0]);
 assert.doesNotMatch(cancel.calendar.content,/meet\.google\.com/);
});

test('worker sends plain meeting email when the new migration has not been applied',async()=>{
 const {handler,calls}=worker(gmailSettings,200,200,true);
 assert.equal((await handler(schedulerRequest())).status,200);
 assert.ok(calls.some(call=>call.url.endsWith('claim_work_guest_deliveries_v2')));
 assert.ok(calls.some(call=>call.url.endsWith('claim_work_guest_deliveries')));
 const job=calls.find(call=>call.url.includes('gmail.googleapis.com'));
 assert.doesNotMatch(Buffer.from(JSON.parse(job.body).raw,'base64url').toString(),/text\/calendar/);
});

test('Gmail misconfiguration never falls back to Resend or claims invitation jobs',async()=>{
 const revoked=worker(gmailSettings,200,400);
 assert.equal((await revoked.handler(schedulerRequest())).status,503);
 assert.deepEqual(revoked.calls.map(call=>call.url),['https://oauth2.googleapis.com/token']);
 const mismatched=worker({...gmailSettings,WORK_INVITES_FROM:'wrong@example.com'});
 assert.equal((await mismatched.handler(schedulerRequest())).status,503);
 assert.equal(mismatched.calls.length,0);
});

test('Gmail encodes international subjects and text, validates envelopes, and refreshes rejected access tokens',async()=>{
 let tokenNumber=0,submissions=0,message;
 const gmail=createGmailTransport(async(url,request)=>{
   if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:`access-${++tokenNumber}`,expires_in:3600});
   submissions++;
   message=Buffer.from(JSON.parse(request.body).raw,'base64url').toString('utf8');
   assert.equal(request.headers.authorization,`Bearer access-${submissions}`);
   return new Response(null,{status:submissions===1?401:200});
 },gmailSettings.WORK_INVITES_FROM,grant);
 const subject='Campaign \u{1F680} '.repeat(10).trim(),text='Your meeting\nTomorrow \u{1F680}';
 await gmail.send('work-guest-subject',{subject,text,to:['guest@example.com']});
 assert.equal(tokenNumber,2);
 const [headers,body]=message.split('\r\n\r\n');
 const subjectLine=headers.match(/Subject: ([^\r]+(?:\r\n [^\r]+)*)/)[1];
 const decoded=Array.from(subjectLine.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g),([,word])=>
   Buffer.from(word,'base64').toString('utf8')).join('');
 assert.equal(decoded,subject);
 assert.equal(Buffer.from(body,'base64').toString('utf8'),text.replace('\n','\r\n'));
 await assert.rejects(gmail.send('bad-header',{subject,text,to:['attendee@example.com\r\nBcc: extra@example.com']}),/Invalid email address/);
 assert.equal(submissions,2);
});
test('reminder worker uses provider idempotency and records delivery acknowledgement',async()=>{
 const {handler,calls}=worker();
 assert.equal((await handler(new Request('https://example.com',{headers:{authorization:'Bearer scheduler-secret'}}))).status,200);
 assert.equal(calls[1].headers['idempotency-key'],'task-reminder-job');
 assert.equal(JSON.parse(calls[2].body).p_error,null);
 assert.equal(JSON.parse(calls[2].body).p_attempt,1);
});
test('provider failure is recorded for bounded retries without reporting success',async()=>{
 const {handler,calls}=worker({},429);
 const response=await handler(new Request('https://example.com',{headers:{authorization:'Bearer scheduler-secret'}}));
 assert.equal((await response.json()).sent,0);
 assert.match(JSON.parse(calls[2].body).p_error,/429/);
});

test('guest emails use the verified invite sender, individual recipients, safe reply-to and IST',async()=>{
 const {handler,calls}=worker({WORK_INVITES_FROM:'BingeBerry <contact@bingeberry.com>'});
 const result=await handler(new Request('https://example.com',{headers:{authorization:'Bearer scheduler-secret'}}));
 assert.deepEqual(await result.json(),{sent:1,claimed:1,guestSent:2,guestClaimed:2});
 const sent=calls.filter(item=>item.headers['idempotency-key']?.startsWith('work-guest-'));
 const invite=JSON.parse(sent[0].body),reminder=JSON.parse(sent[1].body);
 assert.deepEqual(invite.to,['outside@example.com']);
 assert.deepEqual(reminder.to,['another@example.com']);
 assert.equal(invite.from,'BingeBerry <contact@bingeberry.com>');
 assert.equal(invite.reply_to,'organizer@example.com');
 assert.equal(reminder.reply_to,undefined);
 assert.match(invite.subject,/Meeting invitation/);assert.match(reminder.subject,/Meeting reminder/);
 assert.match(invite.text,/11:00.*IST/);
 assert.match(invite.text,/Organizer: organizer@example.com/);
 assert.match(reminder.text,/Join on Google Meet:/);
 assert.equal(invite.cc,undefined);
 const acknowledgements=calls.filter(item=>item.url.endsWith('finish_work_guest_delivery'));
 assert.deepEqual(acknowledgements.map(item=>JSON.parse(item.body).p_attempt),[1,2]);
});
