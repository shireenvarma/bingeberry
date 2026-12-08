import { createGmailTransport } from './gmail.mjs';

// Deploy with --no-verify-jwt. A separate scheduler secret protects this endpoint.
let gmailSettings,gmailTransport;
Deno.serve(async (request) => {
  const secret = Deno.env.get('REMINDER_CRON_SECRET');
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const providerKey = Deno.env.get('RESEND_API_KEY');
  const sender = Deno.env.get('REMINDER_FROM');
  const inviteSender = Deno.env.get('WORK_INVITES_FROM');
  const inviteProvider = Deno.env.get('WORK_INVITES_PROVIDER') || 'resend';
  if(inviteProvider==='gmail') {
    const oauth = Deno.env.get('WORK_INVITES_GMAIL_OAUTH');
    const settings = JSON.stringify([inviteSender,oauth]);
    if(settings!==gmailSettings) {
      gmailTransport=createGmailTransport(fetch,inviteSender,oauth);
      gmailSettings=settings;
    }
  }
  const gmail=inviteProvider==='gmail'?gmailTransport:null;
  const hasInternalSender=Boolean(providerKey&&sender);
  const hasGuestSender=Boolean(inviteSender&&(gmail||(inviteProvider==='resend'&&providerKey)));
  if(!hasInternalSender&&!hasGuestSender)return new Response('Reminder delivery is not configured', {status:503});
  const base = Deno.env.get('SUPABASE_URL');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  async function rpc(name, args = {}) {
    const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: service, authorization: `Bearer ${service}`, 'content-type': 'application/json' },
      body: JSON.stringify(args), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Database operation failed (${response.status})`);
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  }
  let nextSendAt=0;
  async function sendWithResend(key, email) {
    const wait=nextSendAt-Date.now();
    if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
    nextSendAt=Date.now()+550;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${providerKey}`, 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(email), signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`Email provider returned ${response.status}`);
  }

  try {
    const jobs = hasInternalSender ? await rpc('claim_task_reminders') : [];
    let sent = 0;
    for (const job of jobs) {
      let error = null;
      try {
        await sendWithResend(`task-reminder-${job.id}`, { from: sender, to: [job.email], subject: `Task reminder: ${job.task_name}`,
          text: `${job.task_name}\nDue: ${job.due_date}\n\nOpen BingeBerry: ${Deno.env.get('APP_URL') || 'https://shireenvarma.github.io/bingeberry/'}` });
        sent++;
      } catch (cause) { error = cause instanceof Error ? cause.message : 'Delivery failed'; }
      await rpc('finish_task_reminder', { p_id: job.id, p_attempt: job.attempt, p_error: error });
    }
    // Do not consume queue retries when authorizing the mailbox itself fails.
    if(gmail) {
      try {await gmail.connect();}
      catch {return Response.json({sent,claimed:jobs.length,error:'Gmail authorization failed'}, {status:503});}
    }
    const guests = hasGuestSender ? await rpc('claim_work_guest_deliveries') : [];
    const sendInvitation=gmail?gmail.send:sendWithResend;
    let guestSent=0;
    for (const job of guests) {
      let error = null;
      try {
        const kind = { meeting: 'Meeting', shoot: 'Shoot', event: 'Event', task: 'Task' }[job.kind] || 'Calendar entry';
        const when = new Intl.DateTimeFormat('en-IN', {
          dateStyle: 'full', ...(job.kind==='task' ? {} : { timeStyle: 'short' }), timeZone: 'Asia/Kolkata',
        }).format(new Date(job.starts_at));
        const title = job.title.replace(/[\r\n]+/g, ' ');
        await sendInvitation(`work-guest-${job.id}`, {
          from: inviteSender, to: [job.email],
          ...(job.reply_to ? { reply_to: job.reply_to } : {}),
          subject: `${kind} ${job.stage==='invite' ? 'scheduled' : 'reminder'}: ${title}`,
          text: `${title}\n${job.kind==='task' ? 'Due' : 'When'}: ${when}${job.kind==='task' ? '' : ' (IST)'}\n\n${job.reply_to
            ? `Organizer: ${job.reply_to}\nReply to this email to contact the organizer.` : 'This email was sent by BingeBerry.'}`,
        });
        guestSent++;
      } catch (cause) { error = cause instanceof Error ? cause.message : 'Delivery failed'; }
      await rpc('finish_work_guest_delivery', { p_id: job.id, p_attempt: job.attempt, p_error: error });
    }
    return Response.json({ sent, claimed: jobs.length, guestSent, guestClaimed: guests.length });
  } catch { return new Response('Reminder processing failed; delivery will retry', { status: 500 }); }
});
