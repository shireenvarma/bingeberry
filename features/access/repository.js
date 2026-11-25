import {fetchAll} from '../../app-utils.js';

const profileFields='id,email,full_name,username,role,color,calendar_url,email_reminders,permissions,approved,created_at,updated_at';

export async function loadAccountProfiles(client) {
  const read=fields=>fetchAll(()=>client.from('profiles').select(fields).order('id'));
  const offboardingFields=profileFields+',removed_at';
  // Older databases still load, but no retention deadline is shown or promised.
  for(const [fields,optional] of [[offboardingFields+',login_purge_at,login_deleted_at',/removed_at|login_purge_at|login_deleted_at/],
    [offboardingFields,/removed_at/]]) {
    try {return await read(fields);}
    catch(error) {
      if(!['42703','PGRST204'].includes(error.code)||!optional.test(error.message||''))throw error;
    }
  }
  return read(profileFields);
}

export async function removeWorkspaceAccount(client,ensureSession,user,actor) {
  const session=await ensureSession();
  if(session.user.id!==actor)throw new Error('Your account changed. Reopen People & access.');
  const {data,error}=await client.rpc('remove_workspace_account',{p_user:user.id,p_expected:user.updatedAt});
  if(error) {
    if(['42P01','PGRST202','PGRST204','PGRST205'].includes(error.code))throw new Error('Account removal is not installed. Run 20261123_account_offboarding.sql in Supabase, then retry.');
    throw new Error(error.message||'Unable to remove account access.');
  }
  return data;
}
