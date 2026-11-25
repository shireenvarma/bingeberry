import {fetchAll} from '../../../app-utils.js';

export const IDEA_PAGE_SIZE = 20;
const DRAFT_FIELDS='id,title,note,reference_urls,created_by,updated_at,revision';
const missingPlanningDate=error=>['42703','PGRST204'].includes(error?.code) && /\bscheduled_on\b/.test(error.message || '');

function raise(error) {
  if (!error) return;
  if (['42P01','PGRST205'].includes(error.code)) {
    throw new Error('Idea Station is not installed yet. Apply 20261123_idea_station.sql in Supabase, then refresh.');
  }
  if (['42703','PGRST202','PGRST204'].includes(error.code)) {
    throw new Error('Idea Station needs the reference links update. Apply 20261123_idea_station_references.sql in Supabase, then refresh.');
  }
  throw new Error(error.message || 'Unable to reach Idea Station. Try again.');
}

export function createIdeaRepository(supabase, ensureSession) {
  async function checkSession(actor) {
    const session = await ensureSession();
    if (session.user.id !== actor) throw new Error('Your account changed. Reopen Idea Station.');
  }
  async function checkExportAccess(actor) {
    await checkSession(actor);
    const {data,error} = await supabase.from('profiles').select('role,approved').eq('id',actor).maybeSingle();
    if (error) throw error;
    if (!data?.approved || data.role !== 'admin') throw new Error('Only approved admins can export the workspace.');
  }
  return {
    async list(clientId, actor, offset) {
      await checkSession(actor);
      const {data,error} = await supabase.from('content_items').select(DRAFT_FIELDS)
        .eq('client_id',clientId).order('updated_at',{ascending:false}).order('id',{ascending:false})
        .range(offset,offset+IDEA_PAGE_SIZE-1);
      raise(error);return data || [];
    },
    async listForExport(actor) {
      await checkExportAccess(actor);
      try {
        const fields=DRAFT_FIELDS+',workspace_id,client_id,created_at';
        const read = columns => fetchAll(() => supabase.from('content_items').select(columns).order('id'));
        let result;
        try {result=await read(fields+',scheduled_on');}
        catch (error) {if(!missingPlanningDate(error))throw error;result=await read(fields);}
        await checkExportAccess(actor);
        return result.data;
      } catch (error) {raise(error);}
    },
    async save(clientId, actor, draft) {
      await checkSession(actor);
      const {error} = await supabase.rpc('save_content_idea_with_references',{
        p_client:clientId,p_id:draft.id,p_revision:draft.revision,p_title:draft.title,
        p_note:draft.note,p_reference_urls:draft.reference_urls,
      });
      raise(error);
    },
    async remove(clientId, actor, idea) {
      await checkSession(actor);
      const {error} = await supabase.rpc('delete_content_idea',{p_client:clientId,p_id:idea.id,p_revision:idea.revision});
      raise(error);
    },
  };
}
