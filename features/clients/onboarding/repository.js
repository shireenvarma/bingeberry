const fields = 'workspace_id,client_id,welcome_message,objectives,audience,tone,channels,owner_id,kickoff_date,checklist,status,revision,updated_at,updated_by,resources:client_onboarding_resources(label,url,kind,position)';

function raise(error) {
  if (!error) return;
  if (['42P01','PGRST200','PGRST202','PGRST205'].includes(error.code)) {
    throw new Error('Onboarding is not installed yet. An administrator must run supabase/migrations/20261123_client_onboarding.sql, then retry. Task management is unaffected.');
  }
  throw new Error(error.message || 'Unable to reach onboarding. Please retry.');
}

export function createOnboardingRepository(client, ensureSession) {
  async function checkActor(actorId) {
    const session=await ensureSession();
    if (session.user.id!==actorId) throw new Error('Your account changed. Reopen onboarding before continuing.');
  }
  return {
    async load(clientId,actorId) {
      await checkActor(actorId);
      const scope=await client.from('agency_clients').select('workspace_id').eq('client_id',clientId).maybeSingle();
      raise(scope.error);
      if(!scope.data)throw new Error('You no longer have access to this client onboarding. Ask an administrator to check your client assignment.');
      const {data,error}=await client.from('client_onboardings').select(fields).eq('client_id',clientId).maybeSingle();
      raise(error);return data;
    },
    async save(clientId,expected,document,actorId) {
      await checkActor(actorId);
      const {resources,...values}=document;
      // The RPC derives workspace ownership and editor identity from the session.
      const {data,error}=await client.rpc('save_client_onboarding',{
        p_client:clientId,p_expected:expected,
        p_document:Object.fromEntries(['welcome_message','objectives','audience','tone','channels','owner_id','kickoff_date','checklist','status'].map(key=>[key,values[key]])),
        p_resources:resources.map(({label,url,kind})=>({label,url,kind})),
      });
      raise(error);
      if (!data || data.client_id!==clientId || !Number.isInteger(data.revision)) throw new Error('The save response was incomplete. Reload onboarding to verify the saved version.');
      return data;
    },
  };
}
