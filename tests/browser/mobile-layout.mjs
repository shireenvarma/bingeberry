import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { resolveRequestPath } from '../../scripts/serve-local.mjs';

// A loopback-only test server seeds the real UI and substitutes Auth/data writes.
// The production application has no fixture mode and tests never contact Supabase.
const root = fileURLToPath(new URL('../../', import.meta.url));
const fakeClient = `const createClient=()=>{const ideas=new Map(),posts=new Map(),planner=new Map(),checks=new Set(),guests=new Map(),feedback=[];
const saveGuests=(id,brand,settings)=>{
 guests.set(id,settings);
 const client=DB.clients.find(item=>item.id===brand);
 if(client&&settings.remember)client.email=[...new Set([...client.email.split(', '),...settings.recipients])].filter(Boolean).join(', ');
};
return {
 auth:{getSession:async()=>({data:{session:{user:{id:'qa-user'}}}}),onAuthStateChange:()=>{}},
 storage:{from:()=>({upload:async()=>({data:{}}),remove:async()=>({}),createSignedUrls:async paths=>({data:paths.map(path=>({path,signedUrl:window.location.origin+(path==='art-proof-broken'?'/assets/missing-cover.png':'/assets/bingeberry-mark.png')}))})})},
 rpc(name,args){
  if(name==='calendar_occurrence_keys')return {order(){return this;},range:async()=>({data:[],error:null})};
  return (async()=>{
  if(name==='save_content_idea_with_references'){
   ideas.set(args.p_id,{id:args.p_id,client_id:args.p_client,title:args.p_title,note:args.p_note,reference_urls:args.p_reference_urls,created_by:'qa-user',revision:args.p_revision+1});return {data:null};
  }
  if(name==='save_studio_post'||name==='save_studio_deliverable'){
   const old=posts.get(args.p_id);
   const task=DB.tasks.find(task=>task.id===args.p_task);
   const status={approval:'in_review',final:'ready_to_send'}[args.p_stage]||'draft';
   posts.set(args.p_id,{...old,id:args.p_id,client_id:args.p_client,title:args.p_title,kind:args.p_kind,planned_on:args.p_date,caption:args.p_caption,
    drive_url:name==='save_studio_deliverable'?args.p_drive:old?.drive_url,
    production_assignees:name==='save_studio_deliverable'?(task?.assignedIds||old?.production_assignees||[CURRENT_USER.id]):old?.production_assignees,
    feed_order:task?2147483647:old?.feed_order??0,
    artwork:args.p_artwork,status,created_by:'qa-user',version:args.p_version+1,creative_revision:(old?.creative_revision||0)+1});
   if(task)task.status='done';
   return {};
  }
  if(name==='swap_studio_feed_posts'){
   const item=posts.get(args.p_id),target=posts.get(args.p_target);
   if(!item||!target||item.version!==args.p_version||target.version!==args.p_target_version)return {error:{message:'Fixture content changed'}};
   const dates=[item.planned_on,target.planned_on];
   for(const date of new Set(dates)){
    [...posts.values()].filter(post=>post.client_id===args.p_client&&post.kind==='post'
     &&post.planned_on===date&&!post.archived_at).sort((a,b)=>a.feed_order-b.feed_order||b.id.localeCompare(a.id))
     .forEach((post,position)=>{post.feed_order=position+1;});
   }
   [item.feed_order,target.feed_order]=[target.feed_order,item.feed_order];
   [item.planned_on,target.planned_on]=dates.reverse();
   for(const post of [item,target]){
    post.version++;
    if(dates[0]!==dates[1]){post.status='draft';post.creative_revision++;}
   }
   return {};
  }
  if(name==='archive_studio_post'){
   const item=posts.get(args.p_id);
   if(!item||item.version!==args.p_version)return {error:{message:'Fixture content changed'}};
   item.archived_at=new Date().toISOString();item.version++;return {};
  }
  if(name==='act_on_studio_post_internal'){
   const item=posts.get(args.p_id);
   if(!item||item.version!==args.p_version)return {error:{message:'Fixture content changed'}};
   if(args.p_action==='mark_posted'&&!item.drive_url)return {error:{message:'Add the final Google Drive link.'}};
   const next={submit_review:'in_review',approve_internal:'ready_to_send',request_changes:'changes_requested',
    record_sent:'awaiting_client',record_approval:'approved',record_changes:'changes_requested',mark_posted:'posted'}[args.p_action];
   const action={submit_review:'submitted_internal',approve_internal:'approved_internal',record_sent:'sent_to_client',
    record_approval:'client_approval_recorded',record_changes:'client_changes_recorded',mark_posted:'marked_posted'}[args.p_action]||args.p_action;
   if(next){item.status=next;item.version++;}
   feedback.push({post_id:item.id,creative_revision:item.creative_revision,action,body:args.p_body,
    from_client:false,created_by:'qa-user',created_at:new Date().toISOString()});return {};
  }
  if(name==='submit_studio_review_batch'){
   const chosen=args.p_ids.map(id=>posts.get(id));
   if(chosen.some((item,i)=>item?.client_id!==args.p_client||item.version!==args.p_versions[i]||item.status!=='draft'||!item.artwork))
    return {error:{message:'Fixture content changed'}};
   for(const item of chosen){item.status='in_review';item.version++;}
   return {};
  }
  if(name==='set_studio_final_drive_link'){
   const item=posts.get(args.p_id);
   if(item?.status!=='approved'||item.version!==args.p_version)return {error:{message:'Fixture content changed'}};
   item.drive_url=args.p_drive;item.version++;return {};
  }
  if(name==='delete_content_idea'){ideas.delete(args.p_id);return {data:null};}
  if(name==='reorder_tasks'){
   args.p_ids.forEach((id,index)=>{DB.tasks.find(task=>task.id===id).sortOrder=index+1;});
   return {data:null};
  }
  if(name==='get_work_guests')return {data:guests.get(args.p_id)||null};
  if(['save_task','create_social_brief','save_calendar_task','save_invited_task'].includes(name)){
   const task=mapTaskFromRow({...args.p_task,social_format:args.p_format||args.p_social,calendar_color:args.p_color});
   DB.tasks=DB.tasks.filter(old=>old.id!==task.id).concat(task);
   if(args.p_guests)saveGuests(task.id,args.p_task.client_id,args.p_guests);
   return {data:task.id};
  }
  if(['save_planner_entry','save_colored_planner_entry','save_invited_planner_entry','save_planner_meeting_link'].includes(name)){
   const old=planner.get(args.p_id);
   if((old?.version??null)!==args.p_expected)return {error:{message:'Entry changed'}};
   planner.set(args.p_id,{...args.p_entry,id:args.p_id,calendar_color:args.p_color??old?.calendar_color,
    meeting_url:args.p_meeting_url===undefined?old?.meeting_url:args.p_meeting_url,version:(old?.version||0)+1,created_by:old?.created_by||CURRENT_USER.id});
   if(args.p_guests)saveGuests(args.p_id,args.p_entry.client_id,args.p_guests);
   return {data:args.p_id};
  }
  if(name==='set_planner_reminder_checked'){
   if(args.p_checked)checks.add(CURRENT_USER.id+':'+args.p_id);
   else checks.delete(CURRENT_USER.id+':'+args.p_id);
   return {data:null};
  }
  if(name==='delete_planner_entry'){planner.delete(args.p_id);return {data:null};}
  if(name==='update_client_finances'){
   if(CURRENT_USER?.role!=='admin')return {error:{message:'Only admins can manage client finances'}};
   financeEntries.set(args.p_client,args.p_amounts);syncRevenueGoal();return {data:null};
  }
  if(name==='remove_workspace_account')return {data:{id:args.p_user,removed_at:new Date().toISOString(),updated_at:new Date().toISOString()}};
  return {error:{message:'Unexpected fixture RPC'}};
  })();
 },
 from:table=>{
  let patch={},id,kinds,first,last,postId,filterId,filterIds,status,deleteIds,requireProduction,requireArtwork,assigned,assignedPlanner;
  const sort=[];
  const rows=()=>[...(table==='studio_posts'?posts:table==='content_items'?ideas:table==='planner_entries'?planner:new Map()).values()]
   .filter(item=>table!=='planner_entries'||CURRENT_USER.role==='admin'||item.assigned_ids.includes(CURRENT_USER.id))
   .filter(item=>!item.archived_at&&(id===undefined||item.client_id===id)&&(!filterId||item.id===filterId)&&(!filterIds||filterIds.includes(item.id))&&(!kinds||kinds.includes(item.kind))
    &&(!requireProduction||item.production_assignees?.length)&&(!requireArtwork||item.artwork)&&(!assigned||item.production_assignees?.includes(assigned))
    &&(!assignedPlanner||item.assigned_ids?.includes(assignedPlanner))
    &&(!first||(item.planned_on||item.scheduled_on)>=first)&&(!last||(item.planned_on||item.scheduled_on)<=last)&&(!status||item.status===status))
   .sort((a,b)=>{
    for(const [key,sign] of sort){const result=key==='feed_order'?(a[key]||0)-(b[key]||0):String(a[key]??'').localeCompare(String(b[key]??''));if(result)return result*sign;}
    return 0;
   }).map(item=>table==='planner_entries'?{...item,planner_reminder_checks:checks.has(CURRENT_USER.id+':'+item.id)?[{user_id:CURRENT_USER.id}]:[]}:item);
  const query={delete:()=>query,update:value=>{patch=value;return query;},eq:(key,value)=>{if(key==='client_id'||(key==='id'&&table==='tasks'))id=value;
   if(key==='status')status=value;if(key==='kind')kinds=[value];if(key==='id'&&['studio_posts','planner_entries'].includes(table))filterId=value;if(key==='post_id')postId=value;return query;},
   in:(key,values)=>{if(key==='kind')kinds=values;if(key==='id'){if(table==='tasks')deleteIds=values;else filterIds=values;}return query;},
   not:(key)=>{if(key==='production_assignees')requireProduction=true;if(key==='artwork')requireArtwork=true;return query;},
   contains:(key,values)=>{if(key==='production_assignees')assigned=values[0];if(key==='assigned_ids')assignedPlanner=values[0];return query;},
   is:(key,value)=>{if(key==='client_id')id=value;return query;},
   select:()=>table==='tasks'?Promise.resolve({data:deleteIds?DB.tasks.filter(task=>deleteIds.includes(task.id)).map(({id})=>({id})):
    [{...mapTaskToRow(DB.tasks.find(task=>task.id===id)),...patch,updated_at:new Date().toISOString()}],error:null}):query,
   gte:(_key,value)=>{first=value;return query;},lte:(_key,value)=>{last=value;return query;},
   order:(key,options)=>{sort.push([key,options?.ascending===false?-1:1]);return query;},
   then:resolve=>resolve({data:rows(),error:null}),
   range:async(from,to)=>({data:rows().slice(from,to+1)}),
   limit:async max=>({data:(table==='studio_feedback'?feedback.filter(item=>item.post_id===postId).reverse():rows()).slice(0,max)}),
   maybeSingle:async()=>({data:['studio_posts','planner_entries'].includes(table)?rows()[0]||null:table==='profiles'?{role:'admin',approved:true}:null,error:null})};return query;
 }};};`;
const seed = `
CURRENT_USER={id:'qa-user',name:'QA Administrator',username:'qa',email:'qa@example.com',role:'admin',clients:['brand'],approved:true,color:'#c8f065'};
DB.users=[CURRENT_USER,{id:'teammate',name:'A teammate with a longer display name',email:'teammate@example.com',role:'team',clients:['brand'],approved:true,color:'#6eb5ff'},
 {id:'former-staff',name:'Former staff member',role:'team',clients:[],approved:true,updatedAt:'2026-11-23T00:00:00Z'},
 {id:'client-contact',name:'Client Contact',email:'contact@example.com',role:'client',clients:[],approved:true}];
DB.clients=[{id:'brand',name:'Caffena Seasonal Campaign',type:'Branding',color:'#ffb547',sortOrder:1,paperFee:0,actualFee:0,timeline:[],guidelines:'Brand guidelines and campaign context. '.repeat(20),contact:'Client contact',email:'marketing@example.com',drive:'https://example.com/references'}];
financeEntries.set('brand',{fee:83000,paper_fee:80000,actual_fee:75000});
DB.tasks=['todo','progress','review','blocked','done'].map((status,i)=>({id:'task-'+i,name:i?'Launch campaign asset '+i:'Build a complete content calendar for the upcoming seasonal campaign',brief:'Campaign objective and deliverables. '.repeat(150),clientIds:['brand'],assignedIds:['qa-user','teammate'],type:'Branding',status,priority:'High',due:todayStr,sortOrder:i+1,updatedAt:'2026-11-13T00:00:00Z',refs:'https://pin.it/concept,https://pinterest.com/pin/reference'}));
DB.recurring=[{...DB.tasks[0],repeatType:'monthly',anchorDate:todayStr}];
loadWorkspace=async()=>{
 plannerRevision++;
 const former=DB.users.find(user=>user.id==='former-staff');
 if(former?.removedAt)former.loginPurgeAt=new Date(Date.parse(former.removedAt)+30*24*60*60*1000).toISOString();
};
if(new URLSearchParams(window.location.search).has('restore-navigation')){
 DB.clients.push({...DB.clients[0],id:'second-brand',name:'Second brand',sortOrder:2});
 CURRENT_USER=null;
 ensureProfile=async()=>({role:'admin',approved:true});
 checkRecurringGeneration=async()=>{};
 void bootstrap();
} else {
 bindBaseEvents();showApp();initApp();showPage('tasks');
}
window.__mobileQA={setPage:showPage,setRole:(role,viewGoals=false)=>{CURRENT_USER.role=role;CURRENT_USER.permissions={viewGoals};renderAll();},setTimer:()=>{focusTimerState={...focusTimerState,running:true,remainingMs:72*3600000,endsAt:Date.now()+72*3600000};setFocusRunningView('floating');showPage('tasks');},stopTimer:()=>{focusTimerState.running=false;renderAll();},showAuth:mode=>{showAuthScreen();setAuthMode(mode);},confirmEmail:()=>openSignupConfirmation('a-teammate-with-a-long-email-address@example.com'),
 showPlannerMonth:date=>{plannerCursor={date,view:'month'};renderTasksPage();},
 seedOverview:()=>{
  const base=DB.tasks[0],offset=days=>{
   const date=new Date(todayStr+'T12:00:00');date.setDate(date.getDate()+days);return localDate(date);
  };
  DB.tasks=[
   {...base,id:'overview-late',name:'Late delivery',due:offset(-1),status:'todo'},
   {...base,id:'overview-current',name:'Today delivery',due:todayStr,status:'todo'},
   {...base,id:'overview-later',name:'Later delivery',due:offset(8),status:'todo'},
   {...base,id:'overview-done',name:'Completed delivery',due:todayStr,status:'done'},
  ];
  showPage('dashboard');
 },
 seedProofExtras:async date=>{
  for(let i=0;i<8;i++)await supabase.rpc('save_studio_deliverable',{p_client:'brand',p_id:'proof-'+i,p_version:0,p_title:'Proof extra '+i,p_kind:'post',
   p_date:date,p_caption:'Extra caption '+i,p_artwork:'art-proof-'+i,p_drive:'https://drive.google.com/file/d/proof'+i+'/view',p_stage:'approval'});
  await supabase.rpc('save_studio_deliverable',{p_client:'brand',p_id:'proof-broken',p_version:0,p_title:'Unavailable cover',p_kind:'reel',
   p_date:date,p_caption:'Hidden',p_artwork:'art-proof-broken',p_drive:'https://drive.google.com/file/d/broken/view',p_stage:'approval'});
  DB.tasks.push({...DB.tasks[0],id:'proof-unfinished',name:'Unfinished proof brief',clientIds:['brand'],due:date,socialFormat:'reel',status:'todo'});
  plannerRevision++;
  studio.refreshContent(date);
 },
 seedLegacyStory:async()=>{
  const prefix=localDate().slice(0,8);
  await supabase.rpc('save_studio_post',{p_id:'legacy-story',p_client:'brand',p_title:'Private story',p_date:prefix+'14',p_caption:'',p_kind:'story',p_version:0});
  return prefix;
 },
 seedGrid:async()=>{
  const now=new Date();
  const add=(id,title,date)=>supabase.rpc('save_studio_post',{p_id:id,p_client:'brand',p_title:title,p_date:date,p_caption:'',p_kind:'post',p_version:0});
  for(let i=1;i<=10;i++)await add('grid-'+i,'Grid post '+i,localDate(now).slice(0,8)+String(i).padStart(2,'0'));
  await add('grid-archive','Previous month post',localDate(new Date(now.getFullYear(),now.getMonth()-1,10)));
 },
 seedGridSwap:async(reviewed)=>{
  const month=localDate().slice(0,7);
  for(const [id,title,day] of [['grid-move','Move this post','22'],['grid-anchor','Swap with this post','16'],
    ['grid-middle-a','Keep in the first row','20'],['grid-middle-b','Another neighboring post','18']]){
   await supabase.rpc('save_studio_post',{p_id:id,p_client:'brand',p_title:title,p_date:month+'-'+day,p_caption:'',p_kind:'post',p_version:0,p_artwork:id+'.png'});
   if(reviewed&&id==='grid-anchor'){
    await supabase.rpc('act_on_studio_post_internal',{p_id:id,p_version:1,p_action:'submit_review'});
    await supabase.rpc('act_on_studio_post_internal',{p_id:id,p_version:2,p_action:'approve_internal'});
   }
  }
  return month;
 },
 signInAsLegacyClient:async()=>{ensureProfile=async()=>({id:'client-contact',role:'client',approved:true});await hydrateFromSession({id:'client-contact'});}};
`;
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png' };
const server = http.createServer(async (req,res) => {
  try {
    const url=new URL(req.url,'http://localhost');
    const file=resolveRequestPath(url.pathname,root);
    if (!file || !types[path.extname(file)]) { res.writeHead(404);res.end();return; }
    let body=await readFile(file);
    if (file === path.join(root,'index.html') && url.searchParams.has('baseline')) body=Buffer.from(body.toString().replace(/<link[^>]*href="\.\/mobile\.css"[^>]*>/,''));
    if (file === path.join(root,'app.js')) body=Buffer.from(body.toString().replace(/^import \{ createClient \} from .*;$/m,fakeClient).replace(/bootstrap\(\);\s*$/,seed));
    res.writeHead(200,{'Content-Type':types[path.extname(file)],'Cache-Control':'no-store'});res.end(body);
  } catch {res.writeHead(404);res.end();}
});
let browser;
try {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',isMobile:true,hasTouch:true});
  await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  let page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const visit=async(url=base)=>{
    await page.goto(url);await page.locator('#app.active').waitFor();
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  };
  const noOverflow=async(label)=>{
    const result=await page.evaluate(()=>{
      const elements=[document.documentElement,document.querySelector('.app-topbar'),document.querySelector('.page.active')];
      return elements.map(el=>({name:el.id||el.className||el.tagName,width:el.clientWidth,scroll:el.scrollWidth})).filter(el=>el.scroll>el.width+1);
    });
    assert.deepEqual(result,[],label);
  };
  const desktopGeometry=()=>page.evaluate(()=>[...document.querySelectorAll('.app-topbar,.topbar-logo-mark,.sidebar,.page.active,.page.active .card,.page.active .task-table th,.page.active .task-table td,.page.active .form-control')].map(el=>{
    const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height];
  }));
  const checkTopbarLogo=async width=>{
    const header=page.locator('.app-topbar');
    const bar=await header.boundingBox();
    const logo=await header.getByRole('img',{name:'BingeBerry logo'}).boundingBox();
    const signout=await header.getByRole('button',{name:'Sign out'}).boundingBox();
    assert.equal(await header.locator('#topbar-month').count(),0);
    assert.ok(logo.width>=115&&logo.x+logo.width<signout.x&&signout.x+signout.width<=bar.x+bar.width+1,
      `Readable logo without overlapping sign-out at ${width}px (logo width: ${logo.width}px)`);
    if(width===390||width===1280)await header.screenshot({path:`/tmp/bingeberry-topbar-${width}.png`});
  };
  const changedPixelRatio=(before,after)=>page.evaluate(async([a,b])=>{
    const read=async(data)=>{const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);return ctx.getImageData(0,0,img.width,img.height).data;};
    const first=await read(a);const second=await read(b);let changed=0;
    for(let i=0;i<first.length;i+=4)if([0,1,2,3].some(c=>first[i+c]!==second[i+c]))changed++;
    return changed/(first.length/4);
  },[before.toString('base64'),after.toString('base64')]);
  const assertProfileTile=async tile=>{
    const {width,height}=await tile.boundingBox();
    assert.ok(Math.abs(height-width*4/3)<0.1,`Expected a 3:4 tile, got ${width} x ${height}`);
  };
  const planContent=async width=>{
    await page.evaluate(()=>showPage('studio'));
    await page.getByRole('button',{name:'Month',exact:true}).click();
    const toolbarTabs=page.locator('.studio-toolbar [aria-label="Content view"]');
    const tabLayout=()=>toolbarTabs.evaluate(el=>{
      const bar=el.closest('.studio-toolbar').getBoundingClientRect();
      const {x,y,width,height}=el.getBoundingClientRect();
      return [x-bar.x,y-bar.y,width,height];
    });
    const calendarTabs=await tabLayout();
    await toolbarTabs.getByRole('button',{name:'Work schedule',exact:true}).click();
    const schedule=page.getByRole('region',{name:'Brand work schedule'});
    const span=schedule.getByRole('group',{name:'Calendar span'});
    const previousSpan=await span.locator('[aria-pressed="true"]').innerText();
    await span.getByRole('button',{name:'Week',exact:true}).click();
    assert.equal(await span.getByRole('button',{name:'Week',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await schedule.locator('.planner-day').count(),7);
    await span.getByRole('button',{name:'Day',exact:true}).click();
    assert.equal(await schedule.locator('.planner-day').count(),1);
    await span.getByRole('button',{name:'3 days',exact:true}).click();
    assert.equal(await schedule.locator('.planner-day').count(),3);
    await span.getByRole('button',{name:previousSpan,exact:true}).click();
    assert.deepEqual(await tabLayout(),calendarTabs,`Studio toolbar moved at ${width}px`);
    assert.equal(await page.getByRole('button',{name:'+ New content',exact:true}).count(),0);
    await noOverflow(`Brand Work Schedule at ${width}px`);
    await toolbarTabs.getByRole('button',{name:'SM Calendar',exact:true}).click();
    assert.deepEqual(await tabLayout(),calendarTabs,`Studio toolbar did not restore at ${width}px`);
    if(width<=640)assert.equal(await page.locator('.app-topbar').evaluate(el=>getComputedStyle(el).gridTemplateRows),'56px');
    const close=page.getByRole('button',{name:'Close content',exact:true});
    const save=page.getByRole('button',{name:'Save draft',exact:true});
    const date=page.getByLabel('Planned date',{exact:true});
    const postTitle='Spring launch';
    const kind=width===430?'carousel':'reel';
    const formatLabel=kind==='reel'?'Reel':'Carousel';
    const postButton=page.getByRole('button',{name:formatLabel+': '+postTitle,exact:true});
    const grid=page.getByRole('group',{name:'Feed post tiles'});
    const showGrid=page.getByRole('button',{name:'Instagram grid',exact:true});
    const datePrefix=await page.evaluate(()=>window.__mobileQA.seedLegacyStory());
    await showGrid.click();
    const emptyTile=grid.getByRole('button',{name:'Add post, tile 5',exact:true});
    await emptyTile.waitFor();
    await assertProfileTile(emptyTile);
    assert.equal(await grid.getByRole('button').count(),9);
    assert.equal(await grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length),3);
    if(width===1440)await emptyTile.press('Enter');
    else await emptyTile.click();
    await page.getByRole('heading',{name:'New post',exact:true}).waitFor();
    assert.equal(await page.locator('dialog[open]').evaluate(el=>el.ownerDocument.activeElement.name),'artwork');
    await page.getByLabel('Title',{exact:true}).fill(postTitle);
    await page.getByLabel('Caption',{exact:true}).fill('This caption will be reviewed.');
    const format=page.getByLabel('Format',{exact:true});
    assert.deepEqual(await format.locator('option').evaluateAll(options=>options.map(option=>option.value)),['post','reel','carousel']);
    await format.selectOption(kind);
    await page.locator('[name="artwork"]').setInputFiles(path.join(root,'assets/bingeberry-mark.png'));
    assert.equal(await page.locator(`[data-studio-preview] [data-format-badge="${kind}"]`).isVisible(),true);
    assert.match(await page.locator('[data-studio-preview] img').getAttribute('src'),/^blob:/);
    await assertProfileTile(page.locator('[data-studio-preview]'));
    assert.equal(await date.inputValue(),'');
    await save.click();
    assert.equal(await date.evaluate(el=>el.validity.valueMissing),true);
    await date.fill(datePrefix+'12');
    assert.equal(await page.getByLabel('Google Drive link',{exact:true}).evaluate(el=>el.required),false);
    await save.click();
    await page.getByRole('heading',{name:postTitle,exact:true}).waitFor();
    await page.locator('dialog[open] .studio-artwork img').waitFor();
    await close.click();
    const gridId=await postButton.getAttribute('data-studio-open');
    await assertProfileTile(postButton);
    assert.equal(await postButton.locator('img').evaluate(el=>getComputedStyle(el).objectFit),'cover');
    assert.equal(await postButton.locator(`[data-format-badge="${kind}"]`).isVisible(),true);
    assert.equal(await grid.locator('[data-studio-feed-tile]').count(),9);
    await page.getByRole('button',{name:'SM Calendar',exact:true}).click();
    assert.equal(await postButton.getAttribute('data-studio-open'),gridId);
    await postButton.click();
    await page.getByRole('heading',{name:postTitle,exact:true}).waitFor();
    assert.equal(await page.locator('dialog[open]').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    if(width===390||width===1440)await page.screenshot({path:`/tmp/bingeberry-studio-drawer-${width}.png`,animations:'disabled'});
    await page.keyboard.press('Escape');
    await showGrid.click();
    await postButton.click();
    await page.getByRole('button',{name:'Submit for internal review',exact:true}).click();
    await page.locator('dialog[open] .studio-status-in_review').waitFor();
    await page.getByRole('button',{name:'Approve draft',exact:true}).click();
    await page.locator('dialog[open] .studio-status-ready_to_send').waitFor();
    if(width===1440) {
      await page.getByRole('button',{name:'Edit content',exact:true}).click();
      await page.locator('[name="artwork"]').setInputFiles(path.join(root,'assets/bingeberry-logo.png'));
      await save.click();
      await page.locator('dialog[open] .studio-status-draft').waitFor();
      await page.getByText('Earlier version',{exact:true}).first().waitFor();
      assert.equal(await page.getByRole('button',{name:'Mark as sent',exact:true}).count(),0);
      await page.getByRole('button',{name:'Submit for internal review',exact:true}).click();
      await page.getByRole('button',{name:'Approve draft',exact:true}).click();
      await page.locator('dialog[open] .studio-status-ready_to_send').waitFor();
    }
    assert.equal(await page.getByRole('button',{name:'Mark as posted',exact:true}).count(),0);
    await page.getByLabel('Shared link (optional)',{exact:true}).fill('https://drive.google.com/example');
    await page.getByRole('button',{name:'Mark as sent',exact:true}).click();
    await page.locator('dialog[open] .studio-status-awaiting_client').waitFor();
    await page.getByLabel('Client response',{exact:true}).fill('Approved by the brand lead on WhatsApp.');
    await page.getByRole('button',{name:'Record client approval',exact:true}).click();
    await page.locator('dialog[open] .studio-status-approved').waitFor();
    assert.equal(await page.getByRole('link',{name:'Open shared draft',exact:true}).getAttribute('href'),'https://drive.google.com/example');
    assert.equal(await page.getByRole('button',{name:'Mark as posted',exact:true}).count(),0);
    await page.getByLabel('Final Google Drive link',{exact:true}).fill('https://drive.google.com/file/d/spring/view');
    await page.getByRole('button',{name:'Save final link',exact:true}).click();
    await page.locator('dialog[open] .studio-status-approved').waitFor();
    await page.getByRole('button',{name:'Mark as posted',exact:true}).click();
    await page.locator('dialog[open] .studio-status-posted').waitFor();
    await close.click();
    await postButton.waitFor();
    await noOverflow(`Instagram grid at ${width}px`);
    if(width===390||width===1440)await page.screenshot({path:`/tmp/bingeberry-studio-grid-${width}.png`,animations:'disabled'});
    assert.equal(await page.getByRole('button',{name:'Story: Private story',exact:true}).count(),0);
    await page.getByRole('button',{name:'SM Calendar',exact:true}).click();
    await page.getByRole('button',{name:'Story: Private story',exact:true}).waitFor();
    await noOverflow(`Studio at ${width}px`);
  };
  const editGrid=async width=>{
    const month=await page.evaluate(reviewed=>window.__mobileQA.seedGridSwap(reviewed),width===1440);
    const gridView=page.getByRole('button',{name:'Instagram grid',exact:true});
    const calendarView=page.getByRole('button',{name:'SM Calendar',exact:true});
    const anchor=page.getByRole('button',{name:'Post: Swap with this post',exact:true});
    const movable=page.getByRole('button',{name:'Post: Move this post',exact:true});
    const posted=page.getByRole('button',{name:'Reel: Spring launch',exact:true});
    const close=page.getByRole('button',{name:'Close content',exact:true});
    const point=async tile=>{
      const box=await tile.boundingBox();
      return {x:box.x+box.width*.4,y:box.y+box.height*.4};
    };
    const mouseDrop=async(from,to)=>{
      const start=await point(from),end=await point(to);
      await page.mouse.move(start.x,start.y);await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:8});await page.mouse.up();
    };
    const touchWith=async run=>{
      const session=await page.context().newCDPSession(page);
      try {await run((type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints}));}
      finally {await session.detach();}
    };
    await gridView.click();
    const image=movable.locator('img');
    await image.waitFor();
    assert.equal(await page.getByRole('group',{name:'Feed post tiles'}).getByRole('button').count(),9);
    assert.equal(await posted.getAttribute('data-studio-movable'),null);
    if(width===390)await movable.tap();
    else await movable.press('Enter');
    await page.getByRole('heading',{name:'Move this post',exact:true}).waitFor();
    await close.click();
    if(width===320) {
      await movable.press('m');await movable.press('Escape');
      assert.equal(await movable.getAttribute('data-feed-picked'),null);
      await movable.press('m');await posted.press('Enter');
      await page.getByText('Posted content is locked.',{exact:true}).waitFor();
      await movable.press('m');await anchor.press('Enter');
    } else if(width===390){
      await page.setViewportSize({width,height:520});
      const swipe=await movable.evaluate(async tile=>{
        tile.scrollIntoView({block:'center',behavior:'instant'});
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const main=document.getElementById('main-content');
        const bounds=tile.getBoundingClientRect(),panel=main.getBoundingClientRect();
        const top=Math.max(bounds.top,panel.top),bottom=Math.min(bounds.bottom,panel.bottom,innerHeight);
        const before=main.scrollTop;
        const distance=main.scrollHeight-main.clientHeight-before>50?-75:75;
        return {x:bounds.left+bounds.width/2,y:(top+bottom)/2,before,distance,visible:bottom>top};
      });
      assert.equal(swipe.visible,true,JSON.stringify(swipe));
      const scrollSession=await page.context().newCDPSession(page);
      try {
        await scrollSession.send('Input.synthesizeScrollGesture',{
          x:swipe.x,y:swipe.y,yDistance:swipe.distance,speed:800,gestureSourceType:'touch',preventFling:true,
        });
      } finally {await scrollSession.detach();}
      await page.waitForFunction(before=>document.getElementById('main-content').scrollTop!==before,swipe.before,{timeout:3500});
      assert.equal(await movable.getAttribute('data-feed-picked'),null);
      await page.setViewportSize({width,height:844});
      await page.locator('#main-content').evaluate(el=>{
        el.scrollTo({top:0,behavior:'instant'});
        return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      await image.scrollIntoViewIfNeeded();
      const from=await point(image);
      await touchWith(async touch=>{
        await touch('touchStart',[from]);
        await page.locator('[data-studio-feed-tile="grid-move"][data-feed-picked]').waitFor();
        await touch('touchMove',[await point(anchor)]);
        await page.locator('[data-feed-drop]').waitFor();
        await touch('touchEnd',[]);
      });
    } else {
      await image.scrollIntoViewIfNeeded();
      page.once('dialog',async dialog=>{assert.match(dialog.message(),/Both posts will return to Draft/);await dialog.accept();});
      await mouseDrop(image,anchor);
    }
    await page.getByText('The calendar has been updated.',{exact:false}).waitFor();
    await movable.waitFor();
    const ordered=await page.locator('.studio-feed [data-studio-open]').evaluateAll(tiles=>tiles.map(tile=>tile.dataset.studioOpen));
    assert.deepEqual(ordered.slice(0,4),['grid-anchor','grid-middle-a','grid-middle-b','grid-move']);
    if(width===320)assert.equal(await movable.evaluate(el=>el===document.activeElement),true);
    await calendarView.click();await movable.waitFor();
    const onDay=(day,id)=>page.locator(`.studio-day:has([data-studio-date="${month}-${day}"]) [data-studio-open="${id}"]`);
    assert.equal(await onDay('16','grid-move').count(),1);
    assert.equal(await onDay('22','grid-anchor').count(),1);
    assert.equal(await onDay('16','grid-anchor').count(),0);
    assert.equal(await onDay('22','grid-move').count(),0);

    if(width===1440){
      await gridView.click();await image.scrollIntoViewIfNeeded();
      await mouseDrop(image,page.getByRole('button',{name:/^Add post, tile/}).first());
      await page.getByRole('heading',{name:'Reschedule post',exact:true}).waitFor();
      assert.equal(await page.locator('dialog[open]').evaluate(el=>el.ownerDocument.activeElement.name),'date');
      await page.getByLabel('Planned date',{exact:true}).fill(month+'-18');
      await page.getByRole('button',{name:'Save draft',exact:true}).click();
      await page.getByRole('heading',{name:'Move this post',exact:true}).waitFor();
      await close.click();
      await calendarView.click();await movable.waitFor();
      assert.equal(await onDay('18','grid-move').count(),1);
      assert.equal(await onDay('22','grid-anchor').count(),1);
    }
    await gridView.click();await movable.click();
    const remove=page.getByRole('button',{name:'Delete from plan',exact:true});
    page.once('dialog',dialog=>dialog.dismiss());await remove.click();
    assert.equal(await remove.isVisible(),true);
    page.once('dialog',dialog=>dialog.accept());await remove.click();
    await page.getByText('Removed from the plan. The calendar has been updated.',{exact:true}).waitFor();
    await anchor.waitFor();
    assert.equal(await movable.count(),0);
    await calendarView.click();await anchor.waitFor();
    assert.equal(await movable.count(),0);
  };
  for (const width of [320,390,430,640]) {
    await page.setViewportSize({width,height:844});await visit();
    for (const name of ['dashboard','tasks','week','month','monthly','goals','guidelines','clients','team','recurring','settings','calendar','focus','mywork']) {
      await page.evaluate(name=>window.__mobileQA.setPage(name),name);await noOverflow(`${name} at ${width}px`);
    }
    await page.evaluate(()=>showPage('clients'));
    await page.getByRole('combobox',{name:'Filter by client'}).selectOption('brand');
    assert.equal(await page.locator('#clients-grid .client-card').count(),1);
    await page.getByRole('combobox',{name:'Filter by client'}).selectOption('');
    await noOverflow(`client directory filter at ${width}px`);
    assert.equal(await page.getByRole('button',{name:'Open client',exact:true}).count(),0);
    await page.getByRole('button',{name:'Caffena Seasonal Campaign',exact:true}).click();
    await page.getByRole('heading',{name:'Content studio',exact:true}).waitFor();
    await page.evaluate(()=>showPage('clients'));
    await page.getByRole('button',{name:'Idea Station',exact:true}).click();
    await page.getByRole('textbox',{name:'Title or hook'}).fill('Behind the scenes at Caffena');
    await page.getByRole('button',{name:'Save idea',exact:true}).click();
    await page.getByRole('heading',{name:'Behind the scenes at Caffena',exact:true}).waitFor();
    await page.getByRole('button',{name:'Edit idea',exact:true}).click();
    await page.getByRole('textbox',{name:'Title or hook'}).fill('Launch-day behind the scenes');
    await page.getByText('Notes and reference links',{exact:false}).click();
    await page.getByText('Separate links with commas.',{exact:false}).waitFor();
    await page.getByRole('textbox',{name:'Reference links',exact:true}).fill('https://pin.it/abc, https://www.pinterest.com/pin/123');
    await page.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.getByRole('heading',{name:'Launch-day behind the scenes',exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'Reference 1 (pin.it)'}).getAttribute('href'),'https://pin.it/abc');
    assert.equal(await page.getByRole('link',{name:'Reference 2 (www.pinterest.com)'}).getAttribute('href'),'https://www.pinterest.com/pin/123');
    await noOverflow(`Idea Station at ${width}px`);
    await planContent(width);
    if(width===320||width===390)await editGrid(width);
    await page.evaluate(()=>showPage('client-ideas'));
    await page.getByRole('link',{name:'Reference 2 (www.pinterest.com)'}).waitFor();
    if(width===390){
      await page.screenshot({path:'/tmp/bingeberry-idea-station-mobile.png',animations:'disabled'});
      await page.evaluate(()=>showPage('settings'));
      assert.equal(await page.getByRole('button',{name:'Reset to Defaults',exact:true}).count(),0);
      assert.match(await page.locator('#work-export-note').textContent(),/Excludes Studio.*not a full backup/);
      const exportButton=page.getByRole('button',{name:'Export Work data (JSON)',exact:true});
      await exportButton.waitFor();
      const exported=page.waitForEvent('download');
      await exportButton.click();
      const download=await exported;
      assert.equal(download.suggestedFilename(),'bingeberry-work-export.json');
      const workData=JSON.parse(await readFile(await download.path(),'utf8'));
      assert.ok(workData.tasks.length);
      assert.equal(workData.ideas[0].title,'Launch-day behind the scenes');
      assert.equal(workData.ideas.length,1);
      assert.deepEqual(workData.ideas[0].reference_urls,['https://pin.it/abc','https://www.pinterest.com/pin/123']);
    }
    await page.evaluate(()=>showPage('team'));
    assert.equal(await page.locator('[data-person-remove="qa-user"]').count(),0);
    assert.equal(await page.locator('[data-person-remove="client-contact"]').count(),0);
    page.once('dialog',dialog=>dialog.accept());await page.locator('[data-person-remove="former-staff"]').click();
    await page.locator('[data-person-remove="former-staff"]').waitFor({state:'detached'});
    await page.locator('[data-people-status]').selectOption('removed');
    await page.getByRole('button',{name:'Review access',exact:true}).waitFor();
    await page.getByText('Restore before',{exact:false}).waitFor();
    await noOverflow(`people directory at ${width}px`);
    if(width===390)await page.screenshot({path:'/tmp/bingeberry-people-mobile.png',animations:'disabled'});
    assert.equal(await page.locator('#u-role [value="client"],#page-onboarding,#page-client-sharing').count(),0);
    await page.getByRole('button',{name:'Menu',exact:true}).click();
    await page.locator('#workspace-navigation [data-page="tasks"]').click();
    await page.getByLabel('Task scope').selectOption('today');
    assert.equal(await page.locator('#tasks-page-title').textContent(),'Today');
    assert.equal(await page.locator('.mobile-menu').getAttribute('aria-expanded'),'false');
    await page.getByLabel('Task scope').selectOption('all');
    await page.getByRole('button',{name:'Filters',exact:true}).click();
    await page.locator('#filter-bar [name="assigned"]').selectOption('teammate');await noOverflow(`expanded filters at ${width}px`);
    await page.getByRole('button',{name:'Filters (1 active)',exact:true}).click();
    assert.equal(await page.locator('#main-task-body [data-task-id="task-0"]').evaluate(el=>getComputedStyle(el).display),'grid');
    await page.getByRole('button',{name:'Menu',exact:true}).click();
    assert.equal(await page.locator('#main-content').evaluate(el=>el.inert),true);
    await page.getByRole('button',{name:'Close navigation'}).click();
    assert.equal(await page.locator('#main-content').evaluate(el=>el.inert),false);
    for (const [action,id] of [['openClientModal','client-modal'],['openGoalModal','goal-modal'],['openRecurringModal','recurring-modal'],['editUser','user-modal']]) {
      await page.evaluate(([action])=>window[action](action==='editUser'?'teammate':undefined),[action]);
      const bounds=await page.locator(`#${id} .modal`).boundingBox();
      assert.ok(bounds.x>=0 && bounds.x+bounds.width<=width+1 && bounds.y+bounds.height<=845,`${id} at ${width}px`);
      assert.equal(await page.locator(`#${id} .modal`).evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await page.locator(`#${id} .modal-close`).click();
    }
    await page.locator('#mobile-quick-add').click();await page.locator('#qa-name').fill('Keep this mobile draft');
    const firstTask=page.locator('#main-task-body [data-task-id="task-0"]');
    assert.equal(await firstTask.getByRole('checkbox').count(),1);
    assert.match(await firstTask.getByRole('checkbox').getAttribute('aria-label'),/^Complete /);
    await page.getByRole('button',{name:'Select tasks',exact:true}).click();
    await noOverflow(`Task selection at ${width}px`);
    assert.equal(await firstTask.getByRole('checkbox').count(),1);
    await firstTask.getByRole('checkbox',{name:/^Select /}).check();
    assert.equal(await page.locator('#task-selection-count').textContent(),'1 selected');
    await page.getByRole('group',{name:'Bulk task actions'}).getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal(await page.locator('#qa-name').inputValue(),'Keep this mobile draft');
    assert.match(await firstTask.getByRole('checkbox').getAttribute('aria-label'),/^Complete /);
    await page.getByRole('button',{name:'Board',exact:true}).click();
    await noOverflow(`Board at ${width}px`);
    const ownLane=page.locator('#task-board [data-board-lane="qa-user"]');
    const peerLane=page.locator('#task-board [data-board-lane="teammate"]');
    assert.equal(await page.locator('#task-board details[open]').count(),0);
    assert.equal(await peerLane.locator('[data-task-id="task-0"]').isVisible(),false);
    await peerLane.locator('summary').click();
    assert.equal(await peerLane.locator('[data-task-id="task-0"]').isVisible(),true);
    await peerLane.locator('summary').click();
    await ownLane.locator('summary').click();
    const ownCard=ownLane.locator('[data-task-id="task-0"]');
    assert.equal(await ownCard.getAttribute('draggable'),'true');
    assert.ok((await ownCard.boundingBox()).width>width-100,'Mobile Board cards have room for task titles');
    if(width===390){
      const title=ownCard.locator('[data-open-task]');
      await title.tap();
      await page.getByRole('button',{name:'Close task details'}).click();
      await title.scrollIntoViewIfNeeded();
      const box=await title.boundingBox();
      const track=await ownLane.locator('.board-lane-columns').boundingBox();
      const y=box.y+box.height/2;
      const x=box.x+box.width/2;
      const session=await page.context().newCDPSession(page);
      const send=(type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
      try {
        await send('touchStart',[{x,y}]);
        await ownCard.and(page.locator('.board-drag-source')).waitFor();
        const edge=track.x+track.width-10;
        await send('touchMove',[{x:edge,y}]);
        await ownLane.locator('[data-board-status="progress"].board-drop-target').waitFor({timeout:3500});
        await send('touchEnd',[]);
        await ownLane.locator('[data-board-status="progress"] [data-task-id="task-0"]').waitFor();
        assert.equal(await page.locator('dialog[open]').count(),0);
      } finally {await session.detach();}
    }
    await ownLane.locator('[data-task-id="task-0"] .board-move').selectOption('review');
    await ownLane.locator('[data-board-status="review"] [data-task-id="task-0"]').waitFor();
    await page.getByRole('button',{name:'Table',exact:true}).click();
    assert.equal(await page.locator('#qa-name').inputValue(),'Keep this mobile draft');
    if(width===390){
      await page.locator('#task-view-calendar').click();
      const calendar=page.getByRole('region',{name:'Tasks calendar'});
      assert.equal(await calendar.getByLabel('Calendar view').inputValue(),'day');
      await calendar.getByLabel('Calendar view').selectOption('month');
      assert.ok(await calendar.locator('.planner-day').count()>=28);
      await noOverflow('Tasks calendar month on mobile');
      await calendar.getByLabel('Calendar brand').selectOption('personal');
      await calendar.getByRole('button',{name:'+ Add entry',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'Calendar entry'});
      await dialog.waitFor({timeout:5000}).catch(error=>{throw new Error(`${error.message}; browser errors: ${errors.join(', ')}`);});
      await dialog.getByLabel('Type',{exact:true}).selectOption('reminder');
      await dialog.getByText('Calendar reminder only.',{exact:false}).waitFor();
      const box=await dialog.boundingBox();
      assert.ok(box.width<=390 && box.height<=844);
      await dialog.getByLabel('Title',{exact:true}).fill('Mobile checklist reminder');
      await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
      await calendar.getByRole('button',{name:/^1 pending on /}).click();
      const mobileReminder=calendar.getByRole('checkbox',{name:'Complete reminder: Mobile checklist reminder',exact:true});
      await mobileReminder.click();
      await calendar.getByRole('button',{name:'Reminder: Mobile checklist reminder, Done',exact:true}).waitFor();
      await calendar.getByLabel('Calendar view').selectOption('month');
      const completedDay=calendar.getByRole('button',{name:/^0 pending, 1 done on /});
      assert.equal(await completedDay.innerText(),'Done');
      await completedDay.click();
      assert.equal(await mobileReminder.isChecked(),true);
      await mobileReminder.click();
      await calendar.getByRole('button',{name:'Reminder: Mobile checklist reminder',exact:true}).waitFor();
      await calendar.getByLabel('Calendar view').selectOption('month');
      await calendar.getByRole('button',{name:/^1 pending on /}).waitFor();
      await calendar.getByLabel('Calendar brand').selectOption('');
      await page.locator('#task-view-table').click();
      assert.equal(await page.locator('#qa-name').inputValue(),'Keep this mobile draft');
    }
    await page.locator('#main-task-body [data-task-id="task-0"] [data-open-task]').click();
    assert.equal((await page.locator('#detail-brief').inputValue()).length>1000,true);
    assert.equal(await page.locator('#detail-brief').evaluate(el=>getComputedStyle(el).fontSize),'16px');
    assert.equal(await page.locator('#task-details').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await page.getByRole('button',{name:'Close task details'}).click();
    await page.getByRole('button',{name:'+ Add Task',exact:true}).click();
    await page.setViewportSize({width,height:500});
    const modal=await page.locator('#task-modal .modal').boundingBox();
    assert.ok(modal.x>=0 && modal.x+modal.width<=width+1 && modal.y+modal.height<=501,`task modal at ${width}px`);
    assert.equal(await page.locator('#task-modal .form-row').first().evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
    await page.locator('#task-modal .modal-close').click();
    await page.setViewportSize({width,height:844});
    await page.evaluate(()=>window.__mobileQA.setTimer());await noOverflow(`floating timer at ${width}px`);
    const timer=await page.locator('#focus-floating-window').boundingBox();assert.ok(timer.x>=0 && timer.x+timer.width<=width+1);
    await page.evaluate(()=>setFocusRunningView('fullscreen',true));await noOverflow(`fullscreen timer at ${width}px`);
    assert.equal(await page.locator('.app-topbar').isVisible(),false);
    await page.getByRole('button',{name:'Pause',exact:true}).click();
    assert.equal(await page.locator('.app-topbar').isVisible(),true);
    await page.evaluate(()=>showPage('tasks'));
    await page.evaluate(()=>window.__mobileQA.stopTimer());
    await page.evaluate(()=>window.__mobileQA.setRole('team'));
    assert.equal(await page.locator('#mobile-quick-add').isVisible(),false);
    assert.equal(await page.getByRole('button',{name:'Select tasks',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'+ Add Task',exact:true}).isVisible(),true);
    await page.evaluate(()=>showPage('studio'));
    await page.getByRole('button',{name:'Story: Private story',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Internal review',exact:true}).count(),0);
    await page.evaluate(()=>showPage('tasks'));
    console.log(`PASS mobile ${width}px: pages, drawer, cards, Board, drafts, forms, permissions and timer`);
    await checkTopbarLogo(width);
    if (width===390) {
      await page.screenshot({path:'/tmp/bingeberry-mobile-390.png'});
      await page.evaluate(()=>showPage('monthly'));
      const title=page.locator('#monthly-checklist-title');
      const original=await title.textContent();
      await page.getByRole('button',{name:'Previous checklist month'}).click();
      assert.notEqual(await title.textContent(),original);
      await page.getByRole('button',{name:'Next checklist month'}).click();
      assert.equal(await title.textContent(),original);
      await page.evaluate(()=>showPage('tasks'));
    }
    await page.evaluate(()=>window.__mobileQA.signInAsLegacyClient());
    await page.getByText('This workspace is for agency staff only. Client sign-in is disabled.',{exact:true}).waitFor();
    assert.equal(await page.locator('#app').isVisible(),false);
    assert.equal(await page.locator('#client-portal').count(),0);
    assert.equal(await page.evaluate(()=>showPage('tasks')),false);
    assert.equal(await page.evaluate(()=>showPage('studio')),false);
    for (const mode of ['signin','signup','recovery']) {
      await page.evaluate(mode=>window.__mobileQA.showAuth(mode),mode);
      assert.equal(await page.locator('.auth-box').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      const box=await page.locator('.auth-box').boundingBox();assert.ok(box.x>=0 && box.x+box.width<=width+1);
      assert.equal(await page.locator('#auth-user').evaluate(el=>getComputedStyle(el).fontSize),'16px');
    }
    await page.evaluate(()=>window.__mobileQA.confirmEmail());
    assert.equal(await page.locator('.signup-confirmation').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  }
  await context.close();
  const desktop=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  await desktop.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  page=await desktop.newPage();page.on('pageerror',error=>errors.push(error.message));
  for (const width of [641,1280,1440]) {
    await page.setViewportSize({width,height:900});
    for (const name of ['tasks','dashboard','settings','clients']) {
      await visit(`${base}/?baseline=1`);await page.evaluate(name=>showPage(name),name);
      const geometry=await desktopGeometry();
      const before=await page.screenshot({animations:'disabled'});
      await visit();await page.evaluate(name=>showPage(name),name);
      assert.deepEqual(await desktopGeometry(),geometry,`Desktop geometry changed for ${name} at ${width}px`);
      const after=await page.screenshot({animations:'disabled'});
      const ratio=before.equals(after)?0:await changedPixelRatio(before,after);
      if (ratio>0.0001) {
        await writeFile('/tmp/bingeberry-desktop-before.png',before);
        await writeFile('/tmp/bingeberry-desktop-after.png',after);
      }
      assert.ok(ratio<=0.0001,`Desktop ${name} changed at ${width}px (${ratio} changed pixels)`);
      assert.equal(await page.locator('#mobile-quick-add').isVisible(),false);
    }
    await checkTopbarLogo(width);
    console.log(`PASS desktop ${width}px: identical geometry; screenshots match within 0.01% raster tolerance`);
  }
  await page.setViewportSize({width:1440,height:1000});await visit();
  const tableRow=id=>page.locator(`#main-task-body [data-task-id="${id}"]`);
  const manualOrder=()=>page.locator('#main-task-body [data-task-id]').evaluateAll(rows=>rows.map(row=>row.dataset.taskId));
  const rowAnchor=tableRow('task-0').locator('[data-open-task]');
  const targetRow=tableRow('task-2');
  const targetBox=await targetRow.boundingBox();
  await rowAnchor.dragTo(targetRow,{targetPosition:{x:100,y:targetBox.height-8}});
  await page.waitForFunction(()=>document.querySelector('#main-task-body [data-task-id]')?.dataset.taskId==='task-1');
  assert.deepEqual((await manualOrder()).slice(0,3),['task-1','task-2','task-0']);
  await rowAnchor.press('Alt+ArrowUp');
  await page.waitForFunction(()=>document.querySelectorAll('#main-task-body [data-task-id]')[1]?.dataset.taskId==='task-0');
  await page.getByRole('button',{name:'Board',exact:true}).click();
  assert.equal(await page.locator('#task-board details[open]').count(),0);
  const desktopLane=page.locator('#task-board [data-board-lane="qa-user"]');
  await desktopLane.locator('summary').click();
  const boardTitle=desktopLane.locator('[data-task-id="task-0"] [data-open-task]');
  await boardTitle.dragTo(desktopLane.locator('[data-board-status="progress"] h3'));
  await desktopLane.locator('[data-board-status="progress"] [data-task-id="task-0"]').waitFor();
  assert.equal(await page.locator('dialog[open]').count(),0);
  console.log('PASS desktop: drag whole table rows and Board cards, keyboard reorder, collapsed assignees');
  await page.getByRole('button',{name:'Table',exact:true}).click();
  await tableRow('task-0').getByRole('checkbox',{name:/^Complete /}).click();
  await tableRow('task-0').getByRole('checkbox',{name:/^Reopen /,checked:true}).waitFor();
  await page.getByRole('button',{name:'Select tasks',exact:true}).click();
  await tableRow('task-1').getByRole('checkbox',{name:/^Select /}).press('Space');
  await tableRow('task-2').getByRole('checkbox',{name:/^Select /}).check();
  assert.equal(await page.locator('#task-selection-count').textContent(),'2 selected');
  page.once('dialog',dialog=>dialog.dismiss());
  await page.getByRole('button',{name:'Delete selected',exact:true}).click();
  assert.equal(await tableRow('task-1').count(),1);
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Delete selected',exact:true}).click();
  await tableRow('task-1').waitFor({state:'detached'});
  assert.equal(await tableRow('task-2').count(),0);
  assert.equal(await tableRow('task-0').getByRole('checkbox',{name:/^Reopen /,checked:true}).count(),1);
  console.log('PASS desktop: one-click completion, keyboard selection and confirmed bulk deletion');
  await page.getByRole('button',{name:'Dark mode',exact:true}).click();
  await visit();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.getByRole('button',{name:'Light mode',exact:true}).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await page.evaluate(()=>showPage('clients'));
  await page.getByRole('button',{name:'Caffena Seasonal Campaign',exact:true}).press('Enter');
  await page.getByRole('heading',{name:'Content studio',exact:true}).waitFor();
  await page.getByRole('button',{name:'Work',exact:true}).click();
  await page.getByRole('heading',{name:'Clients',exact:true}).waitFor();
  await planContent(1440);
  await editGrid(1440);
  await page.evaluate(()=>window.__mobileQA.seedGrid());
  await page.getByRole('button',{name:'Instagram grid',exact:true}).click();
  const nextGrid=page.getByRole('button',{name:'Next grid page',exact:true});
  const gridTiles=page.getByRole('group',{name:'Feed post tiles'});
  await nextGrid.click();
  await gridTiles.getByRole('button',{name:'Post: Grid post 2',exact:true}).waitFor();
  assert.equal(await nextGrid.isDisabled(),true);
  assert.equal(await gridTiles.locator('[data-studio-feed-tile]').count(),9);
  await page.getByRole('button',{name:'Previous month',exact:true}).click();
  await gridTiles.getByRole('button',{name:'Post: Previous month post',exact:true}).waitFor();
  assert.equal(await nextGrid.count(),0);
  await page.getByRole('button',{name:'Next month',exact:true}).click();
  await gridTiles.getByRole('button',{name:'Reel: Spring launch',exact:true}).waitFor();
  assert.equal(await nextGrid.isEnabled(),true);

  page=await desktop.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{window.print=()=>{throw new Error('Studio PDF export must not call print()');};});
  await visit(`${base}/?restore-navigation`);
  assert.equal(await page.locator('#page-dashboard.active').isVisible(),true);
  const taskView=page.getByLabel('Task scope');
  await page.locator('[data-nav-group="work"]').evaluate(group=>{group.open=true;});
  await page.locator('[data-page="tasks"]').click();
  await taskView.selectOption('week');
  await page.goBack();
  assert.equal(await taskView.inputValue(),'all');
  await page.goBack();
  await page.locator('#page-dashboard.active').waitFor();
  await page.goForward();
  await page.locator('#page-tasks.active').waitFor();
  await page.goForward();
  assert.equal(await taskView.inputValue(),'week');
  const reloadWorkspace=async()=>{await page.reload();await page.locator('#app.active').waitFor();};
  await reloadWorkspace();
  assert.equal(await page.locator('#page-tasks.active').isVisible(),true);
  assert.equal(await taskView.inputValue(),'week');
  await page.getByRole('button',{name:'Studio',exact:true}).click();
  const brand=page.getByRole('combobox',{name:'Brand',exact:true});
  await brand.selectOption('second-brand');
  await page.getByRole('button',{name:'Month',exact:true}).click();
  await page.getByRole('button',{name:'Next month',exact:true}).click();
  await page.getByRole('button',{name:'Instagram grid',exact:true}).click();
  await page.getByRole('group',{name:'Feed post tiles'}).waitFor();
  const month=await page.locator('.studio-surface-head p').textContent();
  await page.getByRole('button',{name:'Add post, tile 1',exact:true}).click();
  await page.locator('dialog[open]').waitFor();
  await reloadWorkspace();
  await page.getByRole('group',{name:'Feed post tiles'}).waitFor();
  assert.equal(await brand.inputValue(),'second-brand');
  assert.equal(await page.locator('.studio-surface-head p').textContent(),month);
  assert.equal(await page.locator('dialog[open]').count(),0);
  await page.getByRole('button',{name:'Add post, tile 1',exact:true}).click();
  await page.getByLabel('Title',{exact:true}).fill('Draft survives a cancelled Back');
  page.once('dialog',dialog=>dialog.dismiss());
  await page.goBack();
  await page.waitForFunction(()=>history.state?.['bb-workspace-location']?.location.page==='studio');
  assert.equal(await page.getByLabel('Title',{exact:true}).inputValue(),'Draft survives a cancelled Back');
  page.once('dialog',dialog=>dialog.accept());
  await page.goBack();
  await page.locator('#page-tasks.active').waitFor();
  assert.equal(await taskView.inputValue(),'week');
  await page.goForward();
  await page.getByRole('group',{name:'Feed post tiles'}).waitFor();
  assert.equal(await brand.inputValue(),'second-brand');
  assert.equal(await page.locator('.studio-surface-head p').textContent(),month);
  assert.equal(await page.locator('dialog[open]').count(),0);
  await page.getByRole('button',{name:'Add post, tile 1',exact:true}).click();
  const draftTitle=page.getByLabel('Title',{exact:true});
  await draftTitle.fill('Unsaved Studio draft');
  page.once('dialog',dialog=>dialog.dismiss());
  await page.getByRole('button',{name:'Close content',exact:true}).click();
  assert.equal(await draftTitle.inputValue(),'Unsaved Studio draft');
  let reloadPrompt;
  page.once('dialog',async dialog=>{reloadPrompt=dialog.type();await dialog.accept();});
  await reloadWorkspace();
  assert.equal(reloadPrompt,'beforeunload');
  await page.getByRole('group',{name:'Feed post tiles'}).waitFor();
  assert.equal(await brand.inputValue(),'second-brand');
  assert.equal(await page.locator('dialog[open]').count(),0);
  await page.getByRole('button',{name:'Work',exact:true}).click();
  assert.equal(await page.locator('#page-tasks.active').isVisible(),true);
  assert.equal(await taskView.inputValue(),'week');
  console.log('PASS reload restores the selected task view and Studio brand, month and grid');
  console.log('PASS Studio warns before discarding a dirty drawer on close or reload');
  console.log('PASS Back and Forward restore workspace views and protect an unsaved Studio draft');
  await page.locator('[data-page="clients"]').click();
  assert.doesNotMatch(await page.locator('#clients-grid').textContent(),/revenue|80,000/i);
  await page.locator('#clients-grid').getByRole('button',{name:'Edit',exact:true}).first().click();
  assert.equal(await page.locator('#client-modal input[name="fee"],#client-modal #c-fee').count(),0);
  await page.locator('#client-modal').getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('button',{name:'Business Goals',exact:true}).click();
  await page.getByRole('button',{name:'Client finances',exact:true}).click();
  const financeDialog=page.getByRole('dialog',{name:'Client finances',exact:true});
  assert.equal(await financeDialog.getByLabel('Project Fee (₹)',{exact:true}).inputValue(),'83000');
  await financeDialog.getByLabel('Actual Revenue (₹)',{exact:true}).fill('79500.50');
  await financeDialog.getByRole('button',{name:'Save finances',exact:true}).click();
  await financeDialog.waitFor({state:'hidden'});
  assert.match(await page.locator('#goals-grid').textContent(),/79,500/);
  await page.evaluate(()=>window.__mobileQA.setRole('manager',true));
  assert.equal(await page.getByRole('button',{name:'Business Goals',exact:true}).count(),0);
  await page.evaluate(()=>{showPage('goals');openClientFinances();});
  assert.equal(await financeDialog.isVisible(),false);
  assert.equal(await page.locator('#goals-grid').textContent(),'');
  console.log('PASS finance editor is admin-only and separated from the normal client details');

  page.setDefaultTimeout(12000);
  await page.evaluate(()=>{window.__mobileQA.setRole('admin');showPage('tasks');});
  await page.locator('#task-view-calendar').click();
  const work=page.getByRole('region',{name:'Tasks calendar'});
  const dialog=page.getByRole('dialog',{name:'Calendar entry'});
  await work.getByLabel('Calendar view').selectOption('week');
  assert.equal(await work.locator('.planner-day').count(),7);
  await work.getByLabel('Calendar view').selectOption('month');
  await work.getByRole('button',{name:'Previous period',exact:true}).click();
  assert.ok(await work.locator('.calendar-past').count()>0);
  await page.evaluate(()=>window.__mobileQA.showPlannerMonth('2027-01-26'));
  await work.getByText('Republic Day',{exact:true}).waitFor();
  await work.getByLabel('Holiday layer').selectOption('none');
  assert.equal(await work.getByText('Republic Day',{exact:true}).count(),0);
  await work.getByLabel('Holiday layer').selectOption('all');
  await work.getByRole('button',{name:'Today',exact:true}).click();
  await work.getByLabel('Calendar view').selectOption('three');
  assert.equal(await work.locator('.planner-day').count(),3);
  await work.getByLabel('Calendar view').selectOption('day');
  await work.getByRole('button',{name:'Today',exact:true}).click();
  const getDay=()=>work.locator('.planner-day-add').getAttribute('data-planner-add');
  const date=await getDay();
  await work.getByRole('button',{name:'+ Add entry',exact:true}).click();
  assert.equal(await dialog.getByLabel('Type',{exact:true}).locator('option').count(),6);
  await dialog.getByLabel('Type',{exact:true}).selectOption('meeting');
  await dialog.getByLabel('Title',{exact:true}).fill('Personal meeting');
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  await work.getByRole('button',{name:'Meeting: Personal meeting',exact:true}).waitFor();
  await work.getByRole('button',{name:'+ Add entry',exact:true}).click();
  await dialog.getByLabel('Type',{exact:true}).selectOption('reminder');
  await dialog.getByLabel('Title',{exact:true}).fill('Bring the sample');
  await dialog.locator('[name="color"]').selectOption('amber');
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  const reminderEntry=work.getByRole('button',{name:'Reminder: Bring the sample',exact:true});
  await reminderEntry.waitFor();
  assert.equal(await reminderEntry.getAttribute('data-color'),'amber');
  await page.locator('#task-view-reminders').click();
  const personal=page.getByRole('region',{name:'My reminders',exact:true});
  assert.equal(await personal.getByRole('button',{name:'Personal meeting',exact:true}).count(),0);
  assert.equal(await page.locator('#task-table-view').isVisible(),false);
  await personal.getByRole('checkbox',{name:'Complete reminder: Bring the sample',exact:true}).click();
  await personal.getByText('No pending reminders.',{exact:true}).waitFor();
  const completed=personal.locator('details');
  assert.equal(await completed.getAttribute('open'),null);
  await completed.locator('summary').click();
  await completed.getByRole('checkbox',{name:'Reopen reminder: Bring the sample',checked:true,exact:true}).click();
  await personal.getByRole('checkbox',{name:'Complete reminder: Bring the sample',exact:true}).click();
  await personal.getByText('No pending reminders.',{exact:true}).waitFor();
  await page.locator('#task-view-calendar').click();
  await work.getByLabel('Calendar brand').selectOption('brand');
  await work.locator('.planner-day').click({position:{x:3,y:65}});
  await dialog.getByLabel('Type',{exact:true}).selectOption('social');
  await dialog.locator('[name="socialFormat"]').selectOption('reel');
  await dialog.getByRole('button',{name:'Continue to task',exact:true}).click();
  await page.locator('#t-social-hint').getByText('Reel brief.',{exact:false}).waitFor();
  await page.locator('#t-name').fill('December showcase');
  await page.locator('#t-brief').fill('Show the product in use.');
  await page.locator('#t-refs').fill('https://pin.it/planner');
  const assignTeammate=async()=>{
    const picker=page.locator('#t-assigned-list');
    await picker.locator('[data-picker-remove="qa-user"]').click();
    await picker.locator('summary').click();
    const search=picker.getByRole('searchbox',{name:'Search assignees',exact:true});
    await search.fill('team');
    await search.press('ArrowDown');
    await picker.locator('[data-picker-option="teammate"]').press('Enter');
    await picker.locator('[data-picker-option="teammate"]').press('Escape');
    assert.equal(await picker.locator('[data-picker-remove="teammate"]').isVisible(),true);
    assert.equal(await picker.locator('details').getAttribute('open'),null);
  };
  await assignTeammate();
  await page.locator('#task-modal [onclick="saveTask()"]').click();
  await work.getByRole('button',{name:'Reel: December showcase',exact:true}).waitFor();
  assert.equal(await work.getByRole('button',{name:'Meeting: Personal meeting',exact:true}).count(),0);
  await work.locator('.planner-day-add').click();
  await dialog.getByRole('button',{name:'Continue to task',exact:true}).click();
  assert.equal(await page.locator('#t-due').inputValue(),date);
  assert.equal(await page.locator('#t-client-list [data-picker-remove="brand"]').isVisible(),true);
  await page.locator('#t-name').fill('Prepare December brief');
  await page.locator('#t-brief').fill('Develop the brief before the shoot.');
  await page.locator('#t-refs').fill('https://pin.it/taskref');
  await page.locator('#t-priority').selectOption('High');
  const swatch=page.locator('#t-color-options .task-color-option[data-color="rose"]');
  assert.equal(await swatch.locator('i').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(185, 97, 115)');
  await swatch.click();
  await assignTeammate();
  await page.locator('#task-modal [onclick="saveTask()"]').click();
  await work.getByRole('button',{name:'Task: Prepare December brief',exact:true}).waitFor();
  await page.evaluate(()=>showPage('studio',{clientId:'brand',studio:{view:'schedule',calendarMode:'week'}}));
  const schedule=page.getByRole('region',{name:'Brand work schedule'});
  await schedule.getByRole('button',{name:'Reel: December showcase',exact:true}).waitFor();
  assert.equal(await schedule.getByRole('button',{name:'Task: Prepare December brief',exact:true}).count(),1);
  assert.equal(await schedule.getByRole('button',{name:'Meeting: Personal meeting',exact:true}).count(),0);
  await schedule.getByRole('button',{name:'+ Add entry',exact:true}).click();
  await dialog.getByLabel('Type',{exact:true}).selectOption('reminder');
  await dialog.getByLabel('Title',{exact:true}).fill('Review the shoot notes');
  await dialog.locator('[name="color"]').selectOption('amber');
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  const reminderCheck=region=>region.getByRole('checkbox',{name:'Complete reminder: Review the shoot notes',exact:true});
  const pendingReminder=region=>region.getByRole('button',{name:'Reminder: Review the shoot notes',exact:true});
  const doneReminder=region=>region.getByRole('button',{name:'Reminder: Review the shoot notes, Done',exact:true});
  const cardBackground=button=>button.evaluate(el=>getComputedStyle(el.closest('.calendar-reminder-card')).backgroundColor);
  await pendingReminder(schedule).waitFor();
  const pendingBackground=await cardBackground(pendingReminder(schedule));
  await reminderCheck(schedule).click();
  await doneReminder(schedule).waitFor();
  const doneBackground=await cardBackground(doneReminder(schedule));
  assert.notEqual(doneBackground,pendingBackground);
  await page.getByRole('button',{name:'SM Calendar',exact:true}).click();
  const sm=page.getByRole('region',{name:'SM Calendar'});
  assert.equal(await sm.getByRole('button',{name:'Week',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await sm.getByRole('button',{name:'Task: Prepare December brief',exact:true}).count(),0);
  await sm.getByText('View options',{exact:true}).click();
  await sm.getByRole('checkbox',{name:'Show work',exact:true}).check();
  await doneReminder(sm).waitFor();
  assert.equal(await reminderCheck(sm).isChecked(),true);
  assert.equal(await cardBackground(doneReminder(sm)),doneBackground);
  await reminderCheck(sm).click();
  await pendingReminder(sm).waitFor();
  assert.equal(await reminderCheck(sm).isChecked(),false);
  await reminderCheck(sm).click();
  await doneReminder(sm).waitFor();
  await page.getByRole('button',{name:'Work schedule',exact:true}).click();
  await doneReminder(schedule).waitFor();
  await reminderCheck(schedule).click();
  await pendingReminder(schedule).waitFor();
  await page.getByRole('button',{name:'SM Calendar',exact:true}).click();
  await pendingReminder(sm).waitFor();
  await sm.getByRole('button',{name:'Task: Prepare December brief',exact:true}).waitFor();
  assert.equal(await sm.getByRole('button',{name:'Task: Prepare December brief',exact:true}).getAttribute('data-color'),'rose');
  await sm.getByRole('button',{name:'Reel: December showcase',exact:true}).waitFor();
  await sm.locator('.studio-day').filter({has:page.locator(`[data-studio-date="${date}"]`)}).click({position:{x:3,y:65}});
  await page.getByRole('heading',{name:'Plan content',exact:true}).waitFor();
  await page.getByRole('button',{name:'Close content',exact:true}).click();
  await page.getByRole('button',{name:'Instagram grid',exact:true}).click();
  const previewGrid=page.getByRole('group',{name:'Feed post tiles'});
  const briefTile=previewGrid.getByRole('button',{name:'Reel: December showcase',exact:true});
  await briefTile.getByText('In process',{exact:true}).waitFor();
  const linkedId=await briefTile.getAttribute('data-studio-task');
  assert.equal(await briefTile.getAttribute('data-studio-movable'),null);
  await page.getByRole('button',{name:'Export this grid as PDF',exact:true}).click();
  await page.getByText('No posts in this period have a cover image.',{exact:true}).waitFor();
  await briefTile.click();
  assert.equal(await page.locator('#detail-brief').inputValue(),'Show the product in use.');
  await page.getByRole('button',{name:'Close task details'}).click();
  await page.getByRole('button',{name:'Work',exact:true}).click();
  await page.locator('#task-view-table').click();
  const workRow=page.locator(`#main-task-body [data-task-id="${linkedId}"]`);
  const checkbox=workRow.getByRole('checkbox',{name:'Complete December showcase',exact:true});
  await checkbox.click();
  const handoff=page.getByRole('dialog',{name:'Complete social brief'});
  assert.equal(await handoff.getByLabel('Planned date',{exact:true}).inputValue(),date);
  await handoff.getByRole('button',{name:'Close content',exact:true}).click();
  assert.equal(await checkbox.isChecked(),false);
  await checkbox.click();
  await handoff.getByRole('button',{name:'Complete and submit',exact:true}).click();
  assert.equal(await handoff.locator('[name="artwork"]').evaluate(el=>el.validity.valueMissing),true);
  assert.equal(await handoff.locator('[name="drive"]').evaluate(el=>el.required),false);
  await handoff.locator('[name="artwork"]').setInputFiles(path.join(root,'assets/bingeberry-mark.png'));
  await handoff.getByLabel('Caption',{exact:true}).fill('See the product in use.');
  await handoff.getByRole('button',{name:'Complete and submit',exact:true}).click();
  await workRow.getByRole('checkbox',{name:'Delivered December showcase',checked:true}).waitFor();
  await page.locator('#task-view-calendar').click();
  await work.getByRole('button',{name:'Reel: December showcase',exact:true}).waitFor();
  assert.equal(await work.getByRole('button',{name:'Reel: December showcase',exact:true}).getAttribute('data-planner-content'),linkedId);
  await page.evaluate(()=>window.__mobileQA.setRole('team'));
  assert.equal(await work.getByRole('button',{name:'Task: Prepare December brief',exact:true}).count(),0);
  await work.getByLabel('Calendar brand').selectOption('personal');
  await work.getByRole('button',{name:'Meeting: Personal meeting',exact:true}).waitFor();
  await page.evaluate(()=>showPage('studio',{clientId:'brand',studio:{view:'schedule'}}));
  await schedule.locator('.planner-grid[aria-busy="false"]').waitFor();
  assert.equal(await schedule.getByRole('button',{name:'Reel: December showcase',exact:true}).count(),0);
  assert.equal(await schedule.getByRole('button',{name:'Task: Prepare December brief',exact:true}).count(),0);
  await page.evaluate(()=>window.__mobileQA.setRole('admin'));
  await schedule.locator('.planner-day').click({position:{x:3,y:65}});
  await dialog.getByLabel('Type',{exact:true}).selectOption('social');
  await dialog.getByLabel('Social media stage',{exact:true}).selectOption('final');
  await dialog.locator('[name="socialFormat"]').selectOption('carousel');
  await dialog.getByRole('button',{name:'Continue to content',exact:true}).click();
  const finalPost=page.getByRole('dialog',{name:'Final post'});
  await finalPost.getByLabel('Title',{exact:true}).fill('Product carousel');
  await finalPost.getByLabel('Caption',{exact:true}).fill('Take a closer look.');
  await finalPost.locator('[name="artwork"]').setInputFiles(path.join(root,'assets/bingeberry-mark.png'));
  await finalPost.getByLabel('Google Drive link',{exact:true}).fill('https://drive.google.com/file/d/carousel/view');
  await finalPost.getByRole('button',{name:'Save final post',exact:true}).click();
  await schedule.getByRole('button',{name:'Carousel: Product carousel',exact:true}).waitFor();
  await page.getByRole('button',{name:'Instagram grid',exact:true}).click();
  await briefTile.locator('img').waitFor();
  assert.equal(await briefTile.getAttribute('data-studio-open'),linkedId);
  assert.equal(await briefTile.getByText('In process',{exact:true}).count(),0);
  await briefTile.click();
  await page.getByRole('button',{name:'Approve draft',exact:true}).click();
  await page.locator('dialog[open] .studio-status-ready_to_send').waitFor();
  await page.getByRole('button',{name:'Close content',exact:true}).click();
  await page.evaluate(date=>window.__mobileQA.seedProofExtras(date),date);
  await previewGrid.getByRole('button',{name:'Post: Proof extra 7',exact:true}).waitFor();
  const visibleOrder=await previewGrid.locator('[data-studio-open]').evaluateAll(items=>items.map(item=>item.getAttribute('aria-label').split(': ')[1]));
  const [download]=await Promise.all([page.waitForEvent('download'),
    page.getByRole('button',{name:'Export this grid as PDF',exact:true}).click()]);
  assert.equal(await download.failure(),null);
  assert.match(download.suggestedFilename(),new RegExp(' - Instagram - '+date.slice(0,7)+'\\.pdf$'));
  const pdfPath='/tmp/bingeberry-approval-pack.pdf';
  await download.saveAs(pdfPath);
  const pdf=await readFile(pdfPath,'latin1');
  assert.match(pdf,/^%PDF-/);
  assert.match(pdf,/\/Width 480\s+\/Height 640\b/);
  assert.match(pdf,/\/Width 1254\s+\/Height 796\b/);
  assert.equal((pdf.match(/\/Type \/Page\b/g)||[]).length,12);
  assert.equal((pdf.match(/\/URI \(https:\/\/drive\.google\.com\//g)||[]).length,9);
  assert.match(pdf,/INSTAGRAM GRID.+GRID 1 OF 2/);
  assert.match(pdf,/INSTAGRAM GRID.+GRID 2 OF 2/);
  assert.doesNotMatch(pdf,/Unfinished proof brief|Unavailable cover/);
  assert.match(pdf,/Extra caption 7/);
  const order=visibleOrder.filter(title=>title!=='Unavailable cover').map(title=>pdf.indexOf('('+title+')'));
  assert.ok(order.length>=8&&order.every((position,i)=>position>(i?order[i-1]:-1)));
  await page.getByText('PDF downloaded. 1 post was omitted because its cover could not be loaded.',{exact:true}).waitFor();
  console.log('PASS shared planner: full-day clicks, brand Work tasks, placeholders, required handoff assets, assignment privacy, and direct grid-ordered PDF download');

  await page.evaluate(day=>showPage('studio',{clientId:'brand',studio:{view:'calendar',day,calendarMode:'week'}}),date);
  const studioDialog=page.locator('dialog[open].studio-drawer');
  const batchCard=title=>sm.getByRole('button',{name:'Post: '+title,exact:true});
  await sm.getByText('View options',{exact:true}).click();
  await sm.getByRole('checkbox',{name:'Show work',exact:true}).uncheck();
  await sm.getByText('View options',{exact:true}).click();
  const weekDates=await sm.locator('.studio-week [data-studio-date]').evaluateAll(items=>items.map(el=>el.dataset.studioDate));
  for(const [title,withArtwork,offset] of [['Rough plan',false,1],['First batch post',true,3],['Second batch post',true,5]]){
    await page.getByRole('button',{name:'+ New content',exact:true}).click();
    await studioDialog.getByLabel('Title',{exact:true}).fill(title);
    await studioDialog.getByLabel('Planned date',{exact:true}).fill(weekDates[offset]);
    if(withArtwork)await studioDialog.locator('[name="artwork"]').setInputFiles(path.join(root,'assets/bingeberry-mark.png'));
    await studioDialog.getByRole('button',{name:'Save draft',exact:true}).click();
    await studioDialog.getByRole('heading',{name:title,exact:true}).waitFor();
    await studioDialog.getByRole('button',{name:'Close content',exact:true}).click();
    await batchCard(title).waitFor();
  }
  const studioScreenshot=async path=>{
    await page.locator('#main-content').evaluate(el=>{el.scrollTo({top:0,behavior:'instant'});});
    await page.screenshot({path,animations:'disabled',style:'#toast-container { visibility: hidden }'});
  };
  await studioScreenshot('/tmp/bingeberry-studio-week.png');
  await sm.getByRole('button',{name:'Request approvals',exact:true}).click();
  assert.equal(await batchCard('Rough plan').isDisabled(),true);
  await batchCard('First batch post').click();await batchCard('Second batch post').click();
  const selection=sm.getByRole('group',{name:'Review selection'});
  await selection.getByText('2 selected',{exact:true}).waitFor();
  await studioScreenshot('/tmp/bingeberry-studio-batch.png');
  await selection.getByRole('button',{name:'Submit for internal review',exact:true}).click();
  await sm.getByText('2 posts submitted for internal review.',{exact:true}).waitFor();
  await batchCard('First batch post').getByText('Post · Internal review',{exact:true}).waitFor();
  await batchCard('Second batch post').getByText('Post · Internal review',{exact:true}).waitFor();
  await sm.getByRole('button',{name:'Prepare client proof',exact:true}).click();
  assert.equal(await batchCard('First batch post').isDisabled(),true);
  await sm.getByRole('button',{name:'Reel: December showcase',exact:true}).click();
  const [clientDownload]=await Promise.all([page.waitForEvent('download'),
    selection.getByRole('button',{name:'Download client proof',exact:true}).click()]);
  const clientPdfPath='/tmp/bingeberry-client-proof.pdf';
  await clientDownload.saveAs(clientPdfPath);
  const clientPdf=await readFile(clientPdfPath,'latin1');
  assert.match(clientPdf,/BINGEBERRY \/ CLIENT REVIEW/);
  assert.equal((clientPdf.match(/\/Type \/Page\b/g)||[]).length,2);
  assert.match(clientPdf,/December showcase/);
  assert.doesNotMatch(clientPdf,/Product carousel|First batch post|Open file in Google Drive/);
  assert.match(await sm.getByLabel('WhatsApp message').inputValue(),/attached PDF/);
  await sm.getByRole('button',{name:'Reel: December showcase',exact:true}).getByText('Reel · Ready to send',{exact:true}).waitFor();
  console.log('PASS Studio week: rough drafts without assets, atomic batch request UI, and selected client proofs without Drive links or automatic sending');

  await page.evaluate(()=>showPage('tasks',{taskView:'calendar'}));
  await work.getByLabel('Calendar brand').selectOption('brand');
  await work.getByRole('button',{name:'+ Add entry',exact:true}).click();
  await dialog.getByLabel('Type',{exact:true}).selectOption('meeting');
  await dialog.getByLabel('Title',{exact:true}).fill('Client kick-off');
  const meet=dialog.getByLabel('Google Meet link');
  await meet.fill('https://meet.google.com.example.test/abc-defg-hij');
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  await dialog.getByText('Paste a valid Google Meet link',{exact:false}).waitFor();
  await meet.fill('https://meet.google.com/abc-defg-hij?hs=224');
  await dialog.getByText('Add members',{exact:false}).first().click();
  await dialog.getByRole('button',{name:'Add contact',exact:true}).click();
  assert.equal(await dialog.getByLabel('Guest email addresses').inputValue(),'marketing@example.com');
  await dialog.getByLabel('Guest email addresses').fill('marketing@example.com, Partner@example.com');
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  await dialog.getByText('Choose a time before emailing members.',{exact:true}).waitFor();
  await dialog.getByLabel('Time (IST)').fill('11:30');
  await dialog.getByLabel('Advance email reminder').selectOption('3');
  await dialog.getByLabel('Save these emails in Client Details for next time').check();
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  await work.getByRole('button',{name:'Meeting: Client kick-off',exact:true}).click();
  await dialog.getByText('Email guests: marketing@example.com, partner@example.com',{exact:true}).waitFor();
  assert.equal(await dialog.getByRole('link',{name:'Join Google Meet'}).getAttribute('href'),'https://meet.google.com/abc-defg-hij');
  await dialog.getByRole('button',{name:'Edit entry',exact:true}).click();
  assert.equal(await dialog.getByLabel('Advance email reminder').inputValue(),'3');
  assert.deepEqual(await dialog.getByLabel('Saved client email').locator('option').allTextContents(),['marketing@example.com','partner@example.com']);
  await meet.fill('https://meet.google.com/jkl-mnop-qrs');
  await dialog.getByLabel('Time (IST)').fill('12:00');
  await dialog.getByRole('button',{name:'Save entry',exact:true}).click();
  await work.getByRole('button',{name:'Meeting: Client kick-off',exact:true}).click();
  assert.equal(await dialog.getByRole('link',{name:'Join Google Meet'}).getAttribute('href'),'https://meet.google.com/jkl-mnop-qrs');
  page.once('dialog',async prompt=>{assert.match(prompt.message(),/Cancel this meeting/);await prompt.accept();});
  await dialog.getByRole('button',{name:'Cancel meeting',exact:true}).click();
  await work.getByRole('button',{name:'Meeting: Client kick-off',exact:true}).waitFor({state:'detached'});
  await work.getByRole('button',{name:'+ Add entry',exact:true}).click();
  await dialog.getByRole('button',{name:'Continue to task',exact:true}).click();
  const taskForm=page.locator('#task-modal');
  await taskForm.locator('#t-name').fill('Partner follow-up');
  await taskForm.getByText('Add members',{exact:false}).first().click();
  await taskForm.getByLabel('Saved client email').selectOption('partner@example.com');
  await taskForm.getByRole('button',{name:'Add contact',exact:true}).click();
  await taskForm.getByRole('button',{name:'Save Task',exact:true}).click();
  await work.getByRole('button',{name:'Task: Partner follow-up',exact:true}).waitFor();
  console.log('PASS meeting and task invitations: saved contact picker, required time, reminder choice and reusable client email');
  await page.evaluate(()=>window.__mobileQA.seedOverview());
  const overview=page.locator('#page-dashboard');
  const overviewFilters=overview.getByRole('group',{name:'Overview task filters'});
  const overviewList=overview.getByRole('table',{name:'Overview tasks'});
  const visibleOverviewTasks=()=>overviewList.locator('[data-task-id]').evaluateAll(rows=>rows.map(row=>row.dataset.taskId));
  await overviewFilters.getByRole('button',{name:'Overdue 1',exact:true}).waitFor();
  assert.deepEqual(await visibleOverviewTasks(),['overview-late']);
  assert.equal(await overview.getByRole('table').count(),1);
  await overviewFilters.getByRole('button',{name:'Due this week 1',exact:true}).click();
  assert.deepEqual(await visibleOverviewTasks(),['overview-current']);
  await overviewFilters.getByRole('button',{name:'All active 3',exact:true}).click();
  assert.deepEqual(await visibleOverviewTasks(),['overview-late','overview-current','overview-later']);
  await page.setViewportSize({width:390,height:844});
  await noOverflow('Overview filters on mobile');
  await overviewFilters.getByRole('button',{name:'Overdue 1',exact:true}).click();
  await overviewList.getByRole('button',{name:'Late delivery',exact:true}).click();
  await page.getByRole('button',{name:'Close task details'}).click();
  await overviewList.getByRole('checkbox',{name:'Complete Late delivery',exact:true}).click();
  await overviewFilters.getByRole('button',{name:'Overdue 0',exact:true}).waitFor();
  await overviewList.getByText('No overdue tasks.',{exact:true}).waitFor();
  assert.equal(await overview.getByRole('region',{name:"Today's progress"}).isVisible(),true);
  console.log('PASS Overview: one task list, counted scopes, mobile layout, and live updates after completion');
  assert.deepEqual(errors,[],'Browser JavaScript errors');
  console.log('PASS mobile layout suite (local fixtures; no live backend requests)');
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
