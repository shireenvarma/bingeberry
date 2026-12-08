import {escapeTaskText as e} from '../../task-content.js';

const emailPattern=/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9]([A-Z0-9-]*[A-Z0-9])?(\.[A-Z0-9]([A-Z0-9-]*[A-Z0-9])?)+$/i;
export const defaultGuestSettings={recipients:[],includeAssignees:false,reminderHours:24};
export const invitableKinds=new Set(['meeting','shoot','event']);

export function parseGuestEmails(value,{limit=10,skipInvalid=false}={}) {
  const emails=[...new Set(String(value||'').toLowerCase().split(/[,;\s]+/).filter(Boolean))];
  const valid=email=>email.length<=254&&emailPattern.test(email);
  if(skipInvalid)return emails.filter(valid).slice(0,limit);
  if(!emails.every(valid))throw new Error('Enter valid email addresses, separated by commas.');
  if(emails.length>limit)throw new Error(`Enter up to ${limit} email addresses.`);
  return emails;
}

export async function getWorkGuests(supabase,type,id) {
  const {data,error}=await supabase.rpc('get_work_guests',{p_type:type,p_id:id});
  if(error?.code==='PGRST202')return null;
  if(error)throw error;
  return data;
}

export const hasGuests=value=>Boolean(value?.recipients?.length||value?.includeAssignees);

export function guestFields(settings=defaultGuestSettings) {
  const choices=[[24,'1 day before (3 hours if booked late)'],[3,'3 hours before'],[0,'No advance reminder']];
  return `<details class="work-invites" data-work-guests${hasGuests(settings)?' open':''}>
    <summary>Add members <small>Optional email invitations</small></summary>
    <div class="work-invites-body">
      <label>Guest email addresses
        <textarea class="form-control" data-guest-emails inputmode="email" rows="2" maxlength="2600" aria-label="Guest email addresses"
          placeholder="client@example.com, teammate@example.com">${e(settings.recipients.join(', '))}</textarea>
      </label>
      <p class="planner-context">Separate emails with commas. Guests do not need an account. Each gets a private email with the title and schedule, not the brief or references.</p>
      <div class="work-invites-contacts" data-guest-contacts hidden>
        <label>Saved client email <select class="form-control" data-guest-contact aria-label="Saved client email"></select></label>
        <button type="button" class="btn btn-ghost btn-sm" data-use-guest-contact>Add contact</button>
      </div>
      <label class="work-invites-check" data-guest-remember hidden>
        <input type="checkbox" class="ck" data-remember-guest> Save these emails in Client Details for next time
      </label>
      <label class="work-invites-check"><input type="checkbox" class="ck" data-guest-assignees${settings.includeAssignees?' checked':''}> Email the assigned teammates too</label>
      <label>Advance email reminder <select class="form-control" data-guest-reminder aria-label="Advance email reminder">
        ${choices.map(([value,label])=>`<option value="${value}"${settings.reminderHours===value?' selected':''}>${label}</option>`).join('')}
      </select></label>
      <p class="planner-context">An invitation is queued when you save. A reminder is sent only if there is enough notice. Times are in India Standard Time.</p>
    </div>
  </details>`;
}

export function showGuestContacts(root,brand,canRemember) {
  if(root.dataset.guestBrand===(brand?.id||''))return;
  root.dataset.guestBrand=brand?.id||'';
  const found=parseGuestEmails(brand?.email,{limit:30,skipInvalid:true});
  root.querySelector('[data-guest-contact]').replaceChildren(...found.map(email=>{
    const option=root.ownerDocument.createElement('option');
    option.value=option.textContent=email;
    return option;
  }));
  root.querySelector('[data-guest-contacts]').hidden=!found.length;
  root.querySelector('[data-guest-remember]').hidden=!brand||!canRemember;
  root.querySelector('[data-remember-guest]').checked=false;
}

export function addSavedGuest(root) {
  const input=root.querySelector('[data-guest-emails]'),email=root.querySelector('[data-guest-contact]').value;
  if(email&&!parseGuestEmails(input.value,{skipInvalid:true}).includes(email)) {
    input.value=[input.value.trim(),email].filter(Boolean).join(', ');
    input.dispatchEvent(new root.ownerDocument.defaultView.Event('input',{bubbles:true}));
  }
}

export function readGuestFields(root,prior=defaultGuestSettings) {
  if(!root)return null;
  const enabled=!root.hidden;
  const recipients=enabled?parseGuestEmails(root.querySelector('[data-guest-emails]').value):[];
  const includeAssignees=enabled&&root.querySelector('[data-guest-assignees]').checked;
  const remember=enabled&&!root.querySelector('[data-guest-remember]').hidden&&root.querySelector('[data-remember-guest]').checked;
  const reminderHours=Number(root.querySelector('[data-guest-reminder]').value);
  if(!hasGuests({recipients,includeAssignees})&&!hasGuests(prior))return null;
  if(!remember&&includeAssignees===prior.includeAssignees&&reminderHours===prior.reminderHours&&
    recipients.length===prior.recipients.length&&recipients.every(email=>prior.recipients.includes(email)))return null;
  return {recipients,includeAssignees,reminderHours,remember};
}
