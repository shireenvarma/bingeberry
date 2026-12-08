import {fetchAll} from '../../app-utils.js';
import {getWorkGuests} from './guest-invitations.js';

const summary='id,client_id,scheduled_on,starts_at,kind,format,title,assigned_ids,created_by,version';
const mapEntry=row=>({id:row.id,clientId:row.client_id,date:row.scheduled_on,time:row.starts_at,
  kind:row.kind,format:row.format,title:row.title,brief:row.brief,refs:row.refs,
  assignees:row.assigned_ids,creator:row.created_by,version:row.version,calendarColor:row.calendar_color,meetingUrl:row.meeting_url,
  checked:Boolean(row.planner_reminder_checks?.length)});
const upgraded=summary+',calendar_color,planner_reminder_checks(user_id)';
const migrationMissing=error=>['42703','PGRST200','PGRST202','PGRST204','42P01'].includes(error?.code);

function check(result) {
  if (result.error) throw result.error;
  return result.data;
}

export function createPlannerRepository(supabase,ensureSession) {
  async function verify(actor) {
    if ((await ensureSession()).user.id!==actor) throw new Error('Account changed. Reopen the calendar.');
  }
  return {
    async list(actor,{first,last,client,kind,mine=false}) {
      await verify(actor);
      const read=fields=>fetchAll(()=>{
        const query=supabase.from('planner_entries').select(fields).order('scheduled_on').order('id');
        if(first)query.gte('scheduled_on',first);
        if(last)query.lte('scheduled_on',last);
        if(mine)query.contains('assigned_ids',[actor]);
        if(kind)query.eq('kind',kind);
        return client==='personal' ? query.is('client_id',null) : client ? query.eq('client_id',client) : query;
      });
      let data;
      try {({data}=await read(upgraded));}
      catch(error){if(!migrationMissing(error))throw error;({data}=await read(summary));}
      return data.map(mapEntry);
    },
    async get(actor,id) {
      await verify(actor);
      const query=fields=>supabase.from('planner_entries').select(fields+',brief,refs').eq('id',id).maybeSingle();
      let result=await query(upgraded+',meeting_url');
      if(migrationMissing(result.error))result=await query(upgraded);
      if(migrationMissing(result.error))result=await query(summary);
      const row=check(result);
      if(!row)throw new Error('This entry is no longer available.');
      return {...mapEntry(row),guests:await getWorkGuests(supabase,'planner',id)};
    },
    async save(actor,entry) {
      await verify(actor);
      const args={p_id:entry.id,p_expected:entry.version??null,p_entry:{
        client_id:entry.clientId||null,scheduled_on:entry.date,starts_at:entry.time||null,
        kind:entry.kind,format:entry.kind==='social'?entry.format:null,title:entry.title,
        brief:entry.brief,refs:entry.refs,assigned_ids:entry.assignees,
      }};
      if(entry.meetingUrlChanged) {
        const result=await supabase.rpc('save_planner_meeting_link',{
          ...args,p_color:entry.calendarColor||null,p_meeting_url:entry.meetingUrl||null,p_guests:entry.guestChanges||null,
        });
        if(result.error?.code==='PGRST202')throw new Error('Google Meet links are not set up yet. Ask your admin to apply the meeting email migration.');
        return check(result);
      }
      if(entry.guestChanges) {
        const result=await supabase.rpc('save_invited_planner_entry',
          {...args,p_color:entry.calendarColor||null,p_guests:entry.guestChanges});
        if(result.error?.code==='PGRST202')throw new Error('Guest emails are not set up yet. Ask your admin to apply the invitations migration.');
        return check(result);
      }
      return check(await supabase.rpc(entry.calendarColor||entry.clearColor?'save_colored_planner_entry':'save_planner_entry',
        entry.calendarColor||entry.clearColor?{...args,p_color:entry.calendarColor||null}:args));
    },
    async setChecked(actor,id,checked) {
      await verify(actor);
      check(await supabase.rpc('set_planner_reminder_checked',{p_id:id,p_checked:checked}));
    },
    async savedOccurrences(actor,{first,last}) {
      await verify(actor);
      const read=()=>supabase.rpc('calendar_occurrence_keys',{p_first:first,p_last:last}).order('due_date').order('template_id');
      try {return (await fetchAll(read)).data;}
      catch(error){if(migrationMissing(error))return [];throw error;}
    },
    async remove(actor,entry) {
      await verify(actor);
      check(await supabase.rpc('delete_planner_entry',{p_id:entry.id,p_expected:entry.version}));
    },
  };
}
