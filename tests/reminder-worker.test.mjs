import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createGmailTransport} from '../supabase/functions/task-reminders/gmail.mjs';

const source=fs.readFileSync(new URL('../supabase/functions/task-reminders/index.ts',import.meta.url),'utf8')
 .replace(/^import .+\n/m,'');
const grant=Buffer.from(JSON.stringify({email:'contact@bingeberry.com',clientId:'test-client',
 clientSecret:'test-secret',refreshToken:'test-refresh'})).toString('base64url');
const gmailSettings={WORK_INVITES_PROVIDER:'gmail',WORK_INVITES_FROM:'BingeBerry <contact@bingeberry.com>',
 WORK_INVITES_GMAIL_OAUTH:grant,RESEND_API_KEY:null};
const schedulerRequest=()=>new Request('https://example.com',{headers:{authorization:'Bearer scheduler-secret'}});
function worker(overrides={},providerStatus=200,tokenStatus=200) {
 const env={REMINDER_CRON_SECRET:'scheduler-secret',RESEND_API_KEY:'provider-secret',REMINDER_FROM:'tasks@example.com',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'service-secret',...overrides};
 const calls=[];let handler;
 vm.runInNewContext(source,{Deno:{env:{get:key=>env[key]},serve:fn=>{handler=fn;}},createGmailTransport,Request,Response,AbortSignal,setTimeout:fn=>fn(),fetch:async(url,options)=>{
   calls.push({url,...options});
   if(url.endsWith('claim_task_reminders'))return Response.json([{id:'job',email:'team@example.com',task_name:'Campaign',due_date:'2026-11-13',attempt:1}]);
   if(url.endsWith('claim_work_guest_deliveries'))return Response.json([
     {id:'invite',email:'outside@example.com',stage:'invite',title:'Review creative',kind:'meeting',starts_at:'2026-12-10T05:30:00Z',reply_to:'organizer@example.com',attempt:1},
     {id:'reminder',email:'another@example.com',stage:'reminder',title:'Review creative',kind:'meeting',starts_at:'2026-12-10T05:30:00Z',attempt:2},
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
 assert.match(reminder,/\r\nTo: <another@example.com>\r\nSubject:/);
 assert.equal(sends[0].headers.authorization,'Bearer access-token');
 assert.equal(calls.filter(call=>call.url.endsWith('finish_work_guest_delivery')).length,2);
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
 assert.match(invite.subject,/Meeting scheduled/);assert.match(reminder.subject,/Meeting reminder/);
 assert.match(invite.text,/11:00.*IST/);
 assert.match(invite.text,/Organizer: organizer@example.com/);
 assert.equal(invite.cc,undefined);
 const acknowledgements=calls.filter(item=>item.url.endsWith('finish_work_guest_delivery'));
 assert.deepEqual(acknowledgements.map(item=>JSON.parse(item.body).p_attempt),[1,2]);
});
