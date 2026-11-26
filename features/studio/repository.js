import {fetchAll} from '../../app-utils.js';
import {artworkExtension,FEED_FORMATS,FEED_PAGE_SIZE} from './model.js';

const metadata='id,title,kind,planned_on,status,artwork,created_by,version';
const gridMigration='20261125_studio_grid_editing.sql';
const missingGridOrder=error=>['42703','PGRST204'].includes(error?.code) && /feed_order/.test(error.message || '');
function checked({data,error}) {
  if (error) {
    if(error.code==='23514' && error.message?.includes('studio_posts_kind_check')) {
      throw new Error('Reels and Carousels require 20261126_studio_feed_formats.sql in Supabase.');
    }
    if(error.code==='PGRST202' && error.message?.includes('swap_studio_feed_posts')) {
      throw new Error('Grid swaps are not set up yet. Apply 20261125_studio_grid_swaps.sql in Supabase.');
    }
    if(error.code==='PGRST202' && error.message?.includes('archive_studio_post')) {
      throw new Error(`Grid editing is not set up yet. Apply ${gridMigration} in Supabase.`);
    }
    if(error.code==='PGRST202' && error.message?.includes('act_on_studio_post_internal')) {
      throw new Error('Internal approvals are not set up yet. Apply 20261125_internal_studio.sql in Supabase.');
    }
    if (['42P01','PGRST205','PGRST202'].includes(error.code)) {
      throw new Error('Studio is not set up yet. Apply 20261123_studio.sql in Supabase.');
    }
    throw new Error(error.message || 'Could not reach Studio. Try again.');
  }
  return data;
}

export function createStudioRepository(supabase,ensureSession) {
  const posts=client=>supabase.from('studio_posts').select(metadata).eq('client_id',client);
  const storage=()=>supabase.storage.from('studio-artwork');
  async function check(actor) {
    if ((await ensureSession()).user.id!==actor) throw new Error('Your account changed. Reopen Studio.');
  }
  async function artwork(paths) {
    if (!paths.length) return {};
    const data=checked(await storage().createSignedUrls([...new Set(paths)],300));
    return Object.fromEntries(data.filter(item=>!item.error && item.signedUrl).map(item=>[item.path,item.signedUrl]));
  }
  return {
    async list(client,actor,range,view,gridPage=0) {
      await check(actor);
      if(view==='feed') {
        const offset=gridPage*FEED_PAGE_SIZE;
        const query=()=>posts(client).in('kind',Object.keys(FEED_FORMATS)).gte('planned_on',range.first).lte('planned_on',range.last)
          .order('planned_on',{ascending:false});
        const read=builder=>builder.order('id',{ascending:false}).range(offset,offset+FEED_PAGE_SIZE);
        let result=await read(query().order('feed_order'));
        const gridEditing=!missingGridOrder(result.error);
        if(!gridEditing)result=await read(query());
        const page=checked(result);
        const rows=page.slice(0,FEED_PAGE_SIZE);
        return {rows,gridEditing,hasMore:page.length>FEED_PAGE_SIZE,images:await artwork(rows.map(row=>row.artwork).filter(Boolean))};
      }
      try {
        const query=()=>view==='review'?posts(client).eq('status','in_review'):
          posts(client).gte('planned_on',range.first).lte('planned_on',range.last);
        const {data:rows}=await fetchAll(()=>query().order('planned_on').order('id'));
        return {rows,images:{}};
      } catch(error) {checked({error});}
    },
    async detail(client,actor,id) {
      await check(actor);
      const post=checked(await supabase.from('studio_posts')
        .select(metadata+',caption,creative_revision').eq('client_id',client).eq('id',id).maybeSingle());
      if (!post) throw new Error('This content is no longer available.');
      const [feedback,images]=await Promise.all([
        supabase.from('studio_feedback').select('id,action,body,from_client,creative_revision,created_by,created_at')
          .eq('post_id',id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100),
        artwork(post.artwork?[post.artwork]:[]),
      ]);
      return {post,feedback:checked(feedback).reverse(),image:images[post.artwork]};
    },
    async save(client,actor,post,file) {
      await check(actor);
      let path=post.artwork || null;
      let uploaded;
      if (file) {
        const ext=artworkExtension(file);
        if (!ext) throw new Error('Choose a JPG, PNG or WebP image up to 6 MB.');
        uploaded=`${client}/${post.id}/${actor}/${crypto.randomUUID()}.${ext}`;
        checked(await storage().upload(uploaded,file,{contentType:file.type,upsert:false}));
        path=uploaded;
      }
      try {
        await check(actor);
        checked(await supabase.rpc('save_studio_post',{
          p_client:client,p_id:post.id,p_version:post.version,p_title:post.title,p_kind:post.kind,p_date:post.planned_on,
          p_caption:post.caption,p_artwork:path,
        }));
      } catch(error) {
        // Storage policies prevent discarding an asset if the save committed.
        if (uploaded) await storage().remove([uploaded]).catch(()=>{});
        throw error;
      }
    },
    async action(actor,post,action,body='') {
      await check(actor);
      checked(await supabase.rpc('act_on_studio_post_internal',{p_id:post.id,p_version:post.version,p_action:action,p_body:body}));
    },
    async swap(client,actor,post,target) {
      await check(actor);
      checked(await supabase.rpc('swap_studio_feed_posts',{
        p_client:client,p_id:post.id,p_version:post.version,p_target:target.id,p_target_version:target.version,
      }));
    },
    async archive(client,actor,post) {
      await check(actor);
      checked(await supabase.rpc('archive_studio_post',{p_client:client,p_id:post.id,p_version:post.version}));
    },
  };
}
