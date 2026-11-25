const fields='id,client_id,kind,title,body,links,revision,shared_at';
export const PORTAL_PAGE_SIZE=20;

export function portalError(error) {
  if (['42P01','42703','PGRST200','PGRST202','PGRST204','PGRST205'].includes(error?.code)) {
    return new Error('Client portal is not installed. An administrator must run 20261123_client_onboarding.sql, then 20261123_client_portal.sql in Supabase SQL Editor.');
  }
  return new Error(error?.message||'Unable to reach the client portal. Please retry.');
}

export function createPortalRepository(client,ensureSession) {
  async function check(actor) {
    const session=await ensureSession();
    if (session.user.id!==actor) throw new Error('Your account changed. Sign in again.');
  }
  async function result(request) {
    const response=await request;
    if(response.error)throw portalError(response.error);
    return response.data;
  }
  return {
    async clients(actor) {
      await check(actor);return result(client.rpc('client_portal_clients'));
    },
    async list(clientId,actor,offset=0) {
      await check(actor);
      return result(client.from('client_portal_publications').select(fields).eq('client_id',clientId)
        .order('shared_at',{ascending:false}).order('id').range(offset,offset+PORTAL_PAGE_SIZE-1));
    },
    async publish(clientId,id,expected,document,actor) {
      await check(actor);
      return result(client.rpc('publish_client_portal',{p_client:clientId,p_id:id,p_expected:expected,p_document:document}));
    },
    async unpublish(id,expected,actor) {
      await check(actor);await result(client.rpc('unpublish_client_portal',{p_id:id,p_expected:expected}));
    },
    async access(userId,actor) {
      await check(actor);return result(client.from('client_portal_access').select('client_id').eq('user_id',userId));
    },
    async saveAccount(id,profile,clients,actor) {
      await check(actor);await result(client.rpc('save_client_account',{p_id:id,p_profile:profile,p_clients:clients}));
    },
  };
}
