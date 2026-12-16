import {fetchAll} from '../../app-utils.js';
import {artworkExtension,FEED_FORMATS,FEED_PAGE_SIZE,feedOrder,isDriveLink} from './model.js';

const metadata='id,title,kind,planned_on,status,artwork,created_by,version';
const gridMigration='20261125_studio_grid_editing.sql';
const missingGridOrder=error=>['42703','PGRST204'].includes(error?.code) && /feed_order/.test(error.message || '');
function checked({data,error}) {
  if (error) {
    if(error.code==='PGRST202' && error.message?.includes('save_studio_deliverable')) {
      throw new Error('Apply 20261207_social_deliverables.sql in Supabase before saving deliverables.');
    }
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
    if(error.code==='PGRST202' && /submit_studio_review_batch|set_studio_final_drive_link/.test(error.message || '')) {
      throw new Error('Apply 20261216_studio_review_workflow.sql in Supabase to use this action.');
    }
    if (['42P01','PGRST205','PGRST202'].includes(error.code)) {
      throw new Error('Studio is not set up yet. Apply 20261123_studio.sql in Supabase.');
    }
    throw new Error(error.message || 'Could not reach Studio. Try again.');
  }
  return data;
}

export function createStudioRepository(supabase,ensureSession) {
  const posts=(client,fields=metadata)=>supabase.from('studio_posts').select(fields).eq('client_id',client);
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
    async list(client,actor,range,view,gridPage=0,briefs=[],{assignedOnly=false}={}) {
      await check(actor);
      if(view==='feed') {
        const offset=gridPage*FEED_PAGE_SIZE;
        if(briefs.length) {
          // Only thumbnails on the selected page need signed URLs.
          const query=(fields=metadata)=>posts(client,fields).in('kind',Object.keys(FEED_FORMATS))
            .gte('planned_on',range.first).lte('planned_on',range.last).order('planned_on',{ascending:false});
          const {data:creative}=await fetchAll(()=>query(metadata+',feed_order').order('feed_order').order('id',{ascending:false}));
          const existing=new Set(creative.map(row=>row.id));
          const merged=[...creative,...briefs.filter(row=>!existing.has(row.id))].sort(feedOrder);
          const rows=merged.slice(offset,offset+FEED_PAGE_SIZE);
          return {rows,gridEditing:true,hasMore:merged.length>offset+FEED_PAGE_SIZE,
            images:await artwork(rows.map(row=>row.artwork).filter(Boolean))};
        }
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
        const query=fields=>view==='review'?posts(client).eq('status','in_review'):
          posts(client,fields).gte('planned_on',range.first).lte('planned_on',range.last);
        const read=fields=>fetchAll(()=>query(fields).order('planned_on').order('id'));
        const restrict=view==='calendar'&&assignedOnly;
        let result;
        try {result=await read(view==='calendar'?metadata+',calendar_color'+(restrict?',production_assignees':''):metadata);}
        catch(error) {
          if(view!=='calendar' || !['42703','PGRST204'].includes(error?.code))throw error;
          result=await read(metadata);
        }
        const rows=restrict?result.data.filter(row=>row.production_assignees?.length
          ? row.production_assignees.includes(actor):row.created_by===actor):result.data;
        return {rows,images:view==='calendar'&&range.days?.length===7
          ?await artwork(rows.map(row=>row.artwork).filter(Boolean).slice(0,50)).catch(()=>({})):{}};
      } catch(error) {checked({error});}
    },
    async detail(client,actor,id) {
      await check(actor);
      const read=columns=>posts(client,columns).eq('id',id).maybeSingle();
      let result=await read(metadata+',caption,creative_revision,drive_url');
      if(['42703','PGRST204'].includes(result.error?.code) && /drive_url/.test(result.error.message||'')) {
        result=await read(metadata+',caption,creative_revision');
      }
      const post=checked(result);
      if (!post) throw new Error('This content is no longer available.');
      const [feedback,images]=await Promise.all([
        supabase.from('studio_feedback').select('id,action,body,from_client,creative_revision,created_by,created_at')
          .eq('post_id',id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100),
        artwork(post.artwork?[post.artwork]:[]),
      ]);
      return {post,feedback:checked(feedback).reverse(),image:images[post.artwork]};
    },
    async save(client,actor,post,file,{stage='draft',task}={}) {
      await check(actor);
      let path=post.artwork || null;
      if(post.drive_url && !isDriveLink(post.drive_url))throw new Error('Enter a valid Google Drive link.');
      if(stage!=='draft' && !file && !path)throw new Error('Add a cover image before review.');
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
        const payload={
          p_client:client,p_id:post.id,p_version:post.version,p_title:post.title,p_kind:post.kind,p_date:post.planned_on,
          p_caption:post.caption,p_artwork:path,
        };
        checked(await supabase.rpc('save_studio_deliverable',{
          ...payload,p_drive:post.drive_url||null,p_stage:stage,p_task:task?.id??null,p_task_version:task?.updatedAt??null
        }));
      } catch(error) {
        // Storage policies prevent discarding an asset if the save committed.
        if (uploaded) await storage().remove([uploaded]).catch(()=>{});
        throw error;
      }
    },
    async approvalPack(client,actor,{first,last},selection) {
      await check(actor);
      const {data}=await fetchAll(()=>{
        const query=posts(client,metadata+',caption,drive_url')
          .in('kind',Object.keys(FEED_FORMATS)).not('artwork','is',null)
          .gte('planned_on',first).lte('planned_on',last)
          .order('planned_on',{ascending:false}).order('feed_order').order('id',{ascending:false});
        return selection?query.in('id',[...selection.keys()]).eq('status','ready_to_send'):query;
      });
      if(selection && (data.length!==selection.size || data.some(row=>selection.get(row.id)!==row.version))){
        throw new Error('Some selected posts changed. Refresh before preparing the client proof.');
      }
      const rows=data;
      if(!rows.length)throw new Error('No posts in this period have a cover image.');
      const images={};
      for(let i=0;i<rows.length;i+=50)Object.assign(images,await artwork(rows.slice(i,i+50).map(row=>row.artwork)));
      const available=rows.filter(row=>images[row.artwork]);
      if(!available.length)throw new Error('Could not load any eligible covers. Try exporting again.');
      return {rows:available,images,skipped:rows.length-available.length};
    },
    async plannerEntries(actor,{first,last,client},admin) {
      if(client==='personal')return [];
      await check(actor);
      const read=(withColor)=>fetchAll(()=>{
        const query=supabase.from('studio_posts')
          .select('id,client_id,title,kind,planned_on,status'+(withColor?',calendar_color':''))
          .not('production_assignees','eq','{}').order('planned_on').order('id');
        if(first)query.gte('planned_on',first);
        if(last)query.lte('planned_on',last);
        if(client)query.eq('client_id',client);
        if(!admin)query.contains('production_assignees',[actor]);
        return query;
      });
      const missingColumn=error=>['42703','PGRST204'].includes(error?.code);
      const {data}=await read(true).catch(error=>{
        if(!missingColumn(error))throw error;
        return read(false).catch(fallback=>{
          if(!missingColumn(fallback))throw fallback;
          return {data:[]};
        });
      });
      return data.map(row=>({id:row.id,clientId:row.client_id,title:row.title,date:row.planned_on,
        kind:'social',format:row.kind,status:row.status,calendarColor:row.calendar_color,content:true}));
    },
    async action(actor,post,action,body='') {
      await check(actor);
      checked(await supabase.rpc('act_on_studio_post_internal',{p_id:post.id,p_version:post.version,p_action:action,p_body:body}));
    },
    async submitReviewBatch(client,actor,selection) {
      await check(actor);
      checked(await supabase.rpc('submit_studio_review_batch',{
        p_client:client,p_ids:[...selection.keys()],p_versions:[...selection.values()],
      }));
    },
    async setFinalLink(actor,post,url) {
      await check(actor);
      checked(await supabase.rpc('set_studio_final_drive_link',{p_id:post.id,p_version:post.version,p_drive:url}));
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
