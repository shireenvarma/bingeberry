import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { BINGEBERRY_CONFIG } from './supabase/config.js';
import { attachTaskDragAndDrop } from './task-dnd.js';
import { taskBriefContent, escapeTaskText } from './task-content.js';
import { renderTaskFilters } from './task-filters.js';
import { createTaskDetails } from './task-details.js';
import { renderTaskBoard, BOARD_STATUSES } from './task-board.js';
import { createMobileNavigation } from './mobile-navigation.js';
import { createWorkspaceNavigation } from './navigation/workspace-navigation.js';
import { createWorkspaceHistory, createWorkspaceLocation } from './navigation/workspace-location.js';
import { matchesTaskView, overviewTaskGroups, TASK_VIEWS } from './navigation/task-views.js';
import { createIdeaStation } from './features/clients/ideas/controller.js';
import { createIdeaRepository } from './features/clients/ideas/repository.js';
import { createStudio } from './features/studio/controller.js';
import { createStudioRepository } from './features/studio/repository.js';
import { bindTheme } from './navigation/theme.js';
import { canReviewLogin, createPeopleDirectory } from './features/access/directory.js';
import { loadAccountProfiles, removeWorkspaceAccount } from './features/access/repository.js';
import { createClientFinanceEditor } from './features/finance/client-finances.js';
import { createPlanner } from './features/planner/controller.js';
import { createPlannerRepository } from './features/planner/repository.js';
import { createReminderList } from './features/planner/reminders.js';
import { mountTaskPicker, renderTaskColors } from './features/tasks/task-form.js';
import { calendarColor } from './features/planner/calendar-options.js';
import { addSavedGuest, getWorkGuests, guestFields, hasGuests, parseGuestEmails, readGuestFields, showGuestContacts } from './features/planner/guest-invitations.js';
import { createDeliverableDrawer } from './features/studio/deliverable-drawer.js';
import { BRIEF_FEED_ORDER, FEED_FORMATS } from './features/studio/model.js';
import { localDate, safeUrl, safeColor, inlineValue, fetchAll, restoreTimer } from './app-utils.js';

const CONFIG = BINGEBERRY_CONFIG || {};
const SUPABASE_READY = Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
// Supabase consumes the URL fragment during client initialization.
const INITIAL_PASSWORD_RECOVERY = new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';
const supabase = SUPABASE_READY
  ? createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

const TODAY = new Date();
TODAY.setHours(0, 0, 0, 0);
let todayStr = localDate(TODAY);
let checklistMonth = null;

const DOC_KEYS = {
  recurring: 'recurring_templates',
  goals: 'business_goals',
  checklistState: 'monthly_checklist_state',
  checklistDef: 'monthly_checklist_definition',
  settings: 'app_settings',
};

const DEFAULT_CHECKLIST_DEF = {
  BINGE: [
    { label: 'Monthly Strategy', day: 20 },
    { label: 'Content Grid', day: 5 },
    { label: 'Week 1 Stories', day: 6 },
    { label: 'Week 2 Stories', day: 13 },
    { label: 'Week 3 Stories', day: 20 },
    { label: 'Week 4 Stories', day: 27 },
    { label: 'Ads Setup & Launch', day: 8 },
    { label: 'Analytics Report', day: 28 },
  ],
  Kujaku: [
    { label: 'Monthly Strategy', day: 18 },
    { label: 'Content Grid', day: 6 },
    { label: 'Stories W1&W2', day: 8 },
    { label: 'Stories W3&W4', day: 22 },
    { label: 'Analytics Report', day: 28 },
  ],
  'Personal Brand': [
    { label: '4x LinkedIn posts', day: 30 },
    { label: '1 long-form piece', day: 25 },
    { label: 'Plan next month', day: 28 },
  ],
  'Agency Ops': [
    { label: 'Send all invoices', day: 1 },
    { label: 'Business goal check-in', day: 15 },
    { label: 'Finance review', day: 30 },
    { label: 'Follow up on leads', day: 10 },
  ],
};

const EMPTY_SETTINGS = {
  ejsService: '',
  ejsTemplate: '',
  ejsPubkey: '',
  focusPresets: { focusDuration: '00:50:00', breakDuration: '00:10:00', runningView: 'fullscreen' },
  focusSessions: {},
};
const USER_COLORS = ['#c8f065', '#6eb5ff', '#b48fff', '#ff7f6e', '#5fce8a', '#ffb547', '#ff6eb4'];
const DEFAULT_CLIENT_TYPES = ['Retainer', 'Project', 'Branding', 'Adhoc', 'Personal', 'Goals'];
const DEFAULT_REMINDER_TIME = '10:00';
const DEFAULT_TASK_VIEW_PREFS = { tasks: 'manual', week: 'deadline', month: 'deadline', mywork: 'manual' };
const TASK_SORT_LABELS = { manual: 'Manual', priority: 'Priority', deadline: 'Deadline' };
const TASK_PRIORITY_ORDER = { High: 0, Medium: 1, Low: 2 };
const PENDING_SIGNUP_CONFIRMATION_WINDOW_MS = 30 * 60 * 1000;
const RESEND_CONFIRMATION_COOLDOWN_MS = 60 * 1000;

let DB = {
  users: [],
  clients: [],
  tasks: [],
  recurring: [],
  goals: [],
  checklist: {},
  checklistDef: { ...DEFAULT_CHECKLIST_DEF },
  settings: { ...EMPTY_SETTINGS },
};

let CURRENT_USER = null;
let currentPage = 'dashboard';
let activeFilters = { client: 'All', type: 'All', status: 'All', assigned: 'All' };
let activeTaskView = 'all';
let overviewTaskFilter = null;
let overviewFilterOwner = null;
let taskAudience = 'all';
let taskLayout = 'table';
let taskLayoutOwner = null;
let quickTaskDraft = { ownerId: null, fields: [] };
const selectedTaskIds = new Set();
let selectingTasks = false;
let deletingTasks = null;
let signupConfirmationEmail = '';
let resendConfirmationAvailableAt = 0;
let resendConfirmationTimer = null;
let authMode = 'signin';
let recoveringPassword = INITIAL_PASSWORD_RECOVERY;
let goalMetricCount = 0;
let recurringMetricCount = 0;
let taskReminderCount = 0;
let clientTimelineCount = 0;
let focusTimerState = { mode: 'focus', running: false, endsAt: 0, remainingMs: 50 * 60 * 1000, intervalId: null };
const documentVersions = {};
const pendingSaves = new Set();
let taskEditVersion = null;
let clientEditVersion = null;
let userEditVersion = null;
let timerOwnerId = null;
let newTaskId = crypto.randomUUID();
let quickTaskId = crypto.randomUUID();
let newClientId = crypto.randomUUID();
let authEpoch = 0;
let taskDetails = null;
let mobileNavigation = null;
let workspaceNavigation = null;
let clientIdeas = null;
let studio = null;
let taskPlanner = null;
let reminderView = null;
let taskBrandPicker, taskAssigneePicker;
let todayReminderCache = null;
let deliverableDrawer = null;
let taskSocialFormat = '';
let taskGuestSettings = null;
let plannerRevision = 0;
let plannerCursor = null;
const workspaceLocation = createWorkspaceLocation(() => window.sessionStorage);
const workspaceHistory = createWorkspaceHistory(window);
let changingWorkspacePage = false;
let lastWorkLocation = {page:'dashboard'};
let peopleDirectory = null;
let financeEntries = new Map();
let financeEditor = null;
const privatePageTemplates = new Map([...document.querySelectorAll('#app .page')].map(page=>[page.id,page.innerHTML]));
const privateModalTemplates = new Map([...document.querySelectorAll('.overlay')].filter(modal=>modal.id!=='signup-confirmation-modal').map(modal=>[modal.id,modal.innerHTML]));

function isStaffRole(role) { return ['admin','manager','team'].includes(role); }
function internalUsers() { return DB.users.filter(user=>isStaffRole(user.role)&&!user.removedAt); }
function assigneeOptions(selected=[]) {
  return DB.users.filter(user=>isStaffRole(user.role)&&(!user.removedAt||selected.includes(user.id)))
    .map(user=>({id:user.id,label:user.name+(user.removedAt?' (removed)':'')}));
}
function isInternalUser() { return isStaffRole(CURRENT_USER?.role); }
function canManageClient(id) { return Boolean(isAdmin()||(CURRENT_USER?.role==='manager'&&CURRENT_USER.clients?.includes(id))); }

async function refreshClientEmail(clientId) {
  const actor=CURRENT_USER?.id,epoch=authEpoch;
  try {
    const {data,error}=await supabase.from('clients').select('email,updated_at').eq('id',clientId).maybeSingle();
    if(error||!data||actor!==CURRENT_USER?.id||epoch!==authEpoch)return;
    const brand=DB.clients.find(item=>item.id===clientId);
    if(brand)Object.assign(brand,{email:data.email,updatedAt:data.updated_at});
  } catch {
    // The contacts were already saved. A workspace refresh can load them later.
  }
}

function getClientIdeas() {
  clientIdeas ||= createIdeaStation({root:byId('idea-station-root'),repository:createIdeaRepository(supabase,ensureSession),
    getContext:()=>({userId:CURRENT_USER?.id,clients:visibleClients(),canManage:canManageClient}),
    onLocationChange:()=>{if(currentPage==='client-ideas')rememberWorkspaceLocation();},
    confirmDiscard:()=>confirm('Discard your unsaved idea?'),
    confirmDelete:()=>confirm('Delete this draft idea? This cannot be undone.'),
  });
  return clientIdeas;
}

function getStudio() {
  if(studio)return studio;
  const plannerRepository=createPlannerRepository(supabase,ensureSession);
  studio=createStudio({root:byId('studio-root'),
    repository:createStudioRepository(supabase,ensureSession),
    getContext:()=>({userId:CURRENT_USER?.id,clients:visibleClients(),canManage:canManageClient,revision:plannerRevision,assignedOnly:!isAdmin(),
      nameFor:id=>DB.users.find(user=>user.id===id)?.name}),
    onLocationChange:()=>{if(currentPage==='studio')rememberWorkspaceLocation();},
    createSchedule:root=>buildPlanner(root,true),
    getWork:(client,{first,last})=>DB.tasks.filter(task=>task.due>=first && task.due<=last
      && taskMatchesClient(task,client) && (isAdmin() || taskAssignedTo(task,CURRENT_USER?.id))
      && (!task.socialFormat || task.status!=='done')).map(task=>({
        id:task.id,title:task.name,kind:task.socialFormat||'task',planned_on:task.due,status:task.status,calendar_color:task.calendarColor,
        workTask:true,placeholder:Boolean(task.socialFormat),feed_order:BRIEF_FEED_ORDER,
      })),
    getPlannerEntries:async (client,range,actor,includeWork)=>{
      if(!supabase)return [];
      try {
        return await plannerRepository.list(actor,{
          ...range,client,kind:includeWork?undefined:'social',mine:!isAdmin(),
        });
      } catch(error) {
        if(['42P01','PGRST205'].includes(error?.code))return [];
        throw error;
      }
    },
    setReminderChecked:async (actor,id,checked)=>{
      await plannerRepository.setChecked(actor,id,checked);
      if(CURRENT_USER?.id===actor)plannerRevision++;
    },
    openWork:openTaskDetails,
  });
  return studio;
}

function buildPlanner(root,locked=false) {
  return createPlanner({
    root,locked,repository:createPlannerRepository(supabase,ensureSession),
    getContext:()=>({actor:CURRENT_USER?.id,admin:isAdmin(),manager:CURRENT_USER?.role==='manager',mine:!locked&&taskAudience==='mine',
      brandName:id=>id ? DB.clients.find(client=>client.id===id)?.name || 'Client' : 'Personal',
      personName:id=>DB.users.find(user=>user.id===id)?.name || 'Former team member',
      clients:visibleClients(),people:internalUsers().filter(user=>user.approved),revision:plannerRevision}),
    getTasks:({first,last})=>DB.tasks.filter(task=>task.due>=first && task.due<=last).map(task=>({
      id:task.id,title:task.name,date:task.due,status:task.status,priority:task.priority,socialFormat:task.socialFormat,
      calendarColor:task.calendarColor || DB.recurring.find(template=>template.id===task.recurringTemplateId)?.calendarColor,
      recurringTemplateId:task.recurringTemplateId,
      clients:getClientIds(task),assignees:getAssignedIds(task),
    })),
    openTask:openTaskDetails,
    getTemplates:()=>DB.recurring,
    openSeries:id=>canEdit()?editRecurring(id):showToast('This task will become available on its scheduled date.','success'),
    addTask:(clientId,date)=>openTaskModal(clientId,{calendarDate:date}),
    addSocial:({clientId,date,stage,format})=>{
      if(stage==='brief')openTaskModal(clientId,{calendarDate:date,socialFormat:format});
      else openDeliverable({clientId,date,stage,format});
    },
    listContent:(actor,scope,admin)=>createStudioRepository(supabase,ensureSession).plannerEntries(actor,scope,admin),
    openContent:entry=>{
      if(showPage('studio',{clientId:entry.clientId,studio:{view:'calendar',day:entry.date}}))studio.openContent(entry.id);
    },
    getCursor:()=>plannerCursor,
    setCursor:(date,view)=>{plannerCursor={date,view};},
    onChanged:entry=>{
      plannerRevision++;
      if(entry?.guestChanges?.remember && entry.clientId)return refreshClientEmail(entry.clientId);
    },
  });
}

function clearInternalWorkspace() {
  clientIdeas?.dispose();clientIdeas=null;
  studio?.dispose();studio=null;
  taskPlanner?.dispose();taskPlanner=null;
  reminderView?.dispose();reminderView=null;
  taskBrandPicker=null;taskAssigneePicker=null;
  todayReminderCache=null;
  deliverableDrawer?.dispose();deliverableDrawer=null;
  taskSocialFormat='';
  plannerCursor=null;
  checklistMonth=null;
  lastWorkLocation={page:'dashboard'};
  financeEntries.clear();
  financeEditor?.reset();
  // A new session must not be blocked by the draft guards of a disposed editor.
  currentPage='dashboard';
  activeTaskView='all';
  taskAudience='all';
  activeFilters={client:'All',type:'All',status:'All',assigned:'All'};
  byId('main-content').scrollTop=0;
  peopleDirectory?.reset();peopleDirectory=null;
  taskDetails?.close(true);taskDetails=null;
  byId('task-details')?.remove();byId('toast-container')?.replaceChildren();
  document.querySelectorAll('.overlay.open').forEach(el=>el.classList.remove('open'));
  privateModalTemplates.forEach((html,id)=>{byId(id).innerHTML=html;});
  privatePageTemplates.forEach((html,id)=>{byId(id).innerHTML=html;});
  for(const id of ['topbar-name','topbar-avatar','topbar-role'])byId(id).textContent='';
  byId('nc-all').textContent='0';
  DB={users:[],clients:[],tasks:[],recurring:[],goals:[],checklist:{},checklistDef:{...DEFAULT_CHECKLIST_DEF},settings:{...EMPTY_SETTINGS}};
  quickTaskDraft={ownerId:null,fields:[]};
  resetTaskSelection();
  deletingTasks = null;
  Object.keys(documentVersions).forEach(key=>delete documentVersions[key]);
}

function openDeliverable({clientId,date,stage='approval',format,task}) {
  const actor=CURRENT_USER?.id;
  if(!actor || !visibleClients().some(client=>client.id===clientId)) {
    showToast('You need access to this brand before delivering content.', 'error');return;
  }
  if(stage==='final' && !canManageClient(clientId)) {
    showToast('Only an admin or assigned brand manager can mark content final.', 'error');return;
  }
  deliverableDrawer ||= createDeliverableDrawer({
    document,
    save:(request,post,file)=>createStudioRepository(supabase,ensureSession)
      .save(request.clientId,request.actor,post,file,{stage:request.stage,task:request.task}),
    onSaved:async (request,post)=>{
      if(CURRENT_USER?.id!==request.actor)return;
      try {
        await loadWorkspace();
        if(CURRENT_USER?.id!==request.actor)return;
        renderAll();
        if(currentPage==='studio')studio?.refreshContent(post.planned_on);
        showToast(request.task?'Brief completed and submitted for review':'Content saved to Studio','success');
      } catch(error) {
        if(CURRENT_USER?.id===request.actor)showToast('Content saved. Refresh the workspace to see it.','success');
      }
    },
  });
  deliverableDrawer.open({actor,clientId,stage,task,post:{
    id:task?.id||crypto.randomUUID(),version:0,title:task?.name.slice(0,140)||'',kind:format||'post',
    planned_on:date,caption:'',drive_url:'',
  }});
}

function syncWorkspaceNavigation() {
  workspaceNavigation ||= createWorkspaceNavigation({document,getStorage:()=>localStorage,onPage:showPage,onTaskView:openTaskView});
  workspaceNavigation.sync({userId:CURRENT_USER?.id,page:currentPage,taskView:activeTaskView});
  const area=currentPage==='studio'?'studio':'work';
  byId('app').dataset.area=area;
  document.querySelectorAll('[data-workspace-area]').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.workspaceArea===area));
  });
}

function openTaskView(view) {
  if(!Object.hasOwn(TASK_VIEWS,view))return;
  if(currentPage==='client-ideas'&&!clientIdeas?.canLeave())return;
  activeFilters={client:'All',type:'All',status:'All',assigned:'All'};
  showPage('tasks',{taskView:view,audience:taskAudience});
}

function taskDetailContext(task) {
  if (!task) return null;
  return {
    task, brands: getTaskClientNames(task), owners: getTaskAssigneeNames(task),
    canEdit: canEditTaskDetails(task) && canManageTask(task), canManage: canManageTask(task),
    updated: fmtDateTime(task.updatedAt),
  };
}

function openTaskDetails(id, source) {
  if (!isInternalUser()) return;
  const task = DB.tasks.find((item) => item.id === id);
  if (!task) { showToast('This task is no longer available. Refresh the workspace.', 'error'); return; }
  if (!taskDetails) taskDetails = createTaskDetails({
    document,
    confirmDiscard: () => confirm('Discard your unsaved task changes?'),
    onAdvanced: editTask,
    onSave: async (snapshot, patch) => {
      try {
        if (!CURRENT_USER || !canManageTask(snapshot)) throw new Error('You no longer have permission to edit this task.');
        if(snapshot.socialFormat && patch.status==='done' && snapshot.status!=='done') {
          openDeliverable({clientId:getPrimaryClientId(snapshot),date:snapshot.due,format:snapshot.socialFormat,task:snapshot});
          return {error:'Submit the finished content to complete this brief.'};
        }
        const actorId = CURRENT_USER.id;
        const session = await ensureSession();
        if (session.user.id !== actorId || CURRENT_USER?.id !== actorId) throw new Error('Your account changed. Reopen the task before saving.');
        const { data,error } = await supabase.from('tasks').update({ ...patch,updated_by:actorId })
          .eq('id',snapshot.id).eq('updated_at',snapshot.updatedAt).select('*');
        if (error) throw error;
        if (!data?.length) throw new Error('This task changed or was removed. Your draft is preserved. Copy it, then reopen the task to load the latest version.');
        if (CURRENT_USER?.id !== actorId) return { error: 'Your account changed. Reopen the task to see the saved changes.' };
        const updated = mapTaskFromRow(data[0]);
        DB.tasks = DB.tasks.map((item) => item.id === updated.id ? updated : item);
        plannerRevision++;
        const scrollTop = byId('main-content').scrollTop;
        renderAll();
        byId('main-content').scrollTop = scrollTop;
        return taskDetailContext(updated);
      } catch (error) { return { error: error.message || 'Unable to save task changes.' }; }
    },
  });
  taskDetails.open(taskDetailContext(task),source);
}

async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

function refreshToday() {
  const now = new Date();
  TODAY.setTime(now.getTime());
  TODAY.setHours(0, 0, 0, 0);
  todayStr = localDate(TODAY);
}

function byId(id) {
  return document.getElementById(id);
}

function mdate(day) {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), day);
  return localDate(d);
}

function monthDate(day, base = TODAY) {
  const d = new Date(base.getFullYear(), base.getMonth(), day);
  return localDate(d);
}

function dateInputValue(value, fallback = todayStr) {
  return value || fallback;
}

function monthLabel(base = TODAY) {
  return base.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function isSameMonth(dateStr, base = TODAY) {
  if (!dateStr) return false;
  const d = new Date(`${dateStr}T00:00:00`);
  return d.getFullYear() === base.getFullYear() && d.getMonth() === base.getMonth();
}

function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(`${s}T00:00:00`);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function fmtDateTime(s) {
  if (!s) return 'No recent updates';
  return new Date(s).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function daysFrom(s) {
  refreshToday();
  if (!s) return 999;
  const d = new Date(`${s}T00:00:00`);
  d.setHours(0, 0, 0, 0);
  return Math.round((d - TODAY) / 86400000);
}

function randomColor() {
  return USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
}

function newId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function unique(values = []) {
  return [...new Set(values.filter(Boolean))];
}

function clampDay(day) {
  return Math.max(1, Math.min(28, parseInt(day, 10) || 1));
}

function showToast(msg, type = 'success') {
  const container = byId('toast-container');
  if (!container) return;
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  container.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

function setAuthMessage(msg = '', type = 'error') {
  const el = byId('auth-err');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('show', Boolean(msg));
  el.style.color = type === 'success' ? 'var(--green)' : 'var(--coral)';
  el.style.borderColor = type === 'success' ? 'rgba(95,206,138,0.25)' : 'rgba(255,127,110,0.25)';
  el.style.background = type === 'success' ? 'rgba(95,206,138,0.1)' : 'rgba(255,127,110,0.1)';
}

function authRuntimeIssue() {
  if (window.location.protocol === 'file:') {
    return 'Open this app through a local server, not directly as a file. Browsers block Supabase auth from file:// origins.';
  }
  if (!/^https?:$/.test(window.location.protocol)) {
    return 'Open this app over http:// or https:// so Supabase auth can create a session.';
  }
  return '';
}

function getSupabaseHostLabel() {
  if (!CONFIG.supabaseUrl) return 'your Supabase project';
  try {
    return new URL(CONFIG.supabaseUrl).host;
  } catch {
    return CONFIG.supabaseUrl;
  }
}

function formatAuthError(error, fallback = 'complete authentication') {
  const runtimeIssue = authRuntimeIssue();
  if (runtimeIssue && error?.message === 'Failed to fetch') {
    return runtimeIssue;
  }
  if (error?.message === 'Failed to fetch') {
    return `Unable to reach Supabase at ${getSupabaseHostLabel()}. Update supabase/config.js with a live project URL and anon key.`;
  }
  if (/invalid login credentials/i.test(error?.message || '')) {
    return 'Email or password did not match. If you just created an account, confirm the signup email first. Otherwise use Forgot Password to set a new password.';
  }
  if (/email rate limit exceeded|over_email_send_rate_limit/i.test(error?.message || '')) {
    return 'A confirmation email was requested too many times. Use an email already received, or wait for Supabase to reset the email limit before resending.';
  }
  return error?.message || `Unable to ${fallback}.`;
}

function getClient(id) {
  return DB.clients.find((c) => c.id === id) || { name: 'Unknown', color: '#888', type: '', category: '', guidelines: '' };
}

function getUser(id) {
  return DB.users.find((u) => u.id === id) || { name: 'Unassigned', color: '#555' };
}

function canViewGoals() {
  return isAdmin();
}

function isAdmin() {
  return CURRENT_USER?.role === 'admin';
}

function canEdit() {
  return CURRENT_USER && (CURRENT_USER.role === 'admin' || CURRENT_USER.role === 'manager');
}

function visibleClients() {
  if (!CURRENT_USER) return [];
  if (isAdmin()) return [...DB.clients].sort((a, b) => a.sortOrder - b.sortOrder);
  return DB.clients.filter((client) => CURRENT_USER.clients.includes(client.id)).sort((a, b) => a.sortOrder - b.sortOrder);
}

function visibleTasks() {
  if (!isInternalUser()) return [];
  return [...DB.tasks];
}

function canManageTask(task) {
  if (!CURRENT_USER || !task) return false;
  return CURRENT_USER.role === 'admin'
    || (CURRENT_USER.role === 'manager' && getClientIds(task).some((id) => CURRENT_USER.clients.includes(id)))
    || taskAssignedTo(task, CURRENT_USER.id);
}

function canDeleteTask(task) {
  return Boolean(task && (isAdmin() || (CURRENT_USER?.role === 'manager'
    && getClientIds(task).some((id) => CURRENT_USER.clients.includes(id)))));
}

function canEditTaskDetails() {
  return Boolean(CURRENT_USER && (CURRENT_USER.role === 'admin' || CURRENT_USER.role === 'manager'));
}

function canCreateTask() {
  return isInternalUser();
}

function canQuickAddTask() {
  return Boolean(CURRENT_USER && ['admin', 'manager'].includes(CURRENT_USER.role));
}

function touchTask(task) {
  task.updatedAt = new Date().toISOString();
  task.updatedBy = CURRENT_USER ? CURRENT_USER.id : task.updatedBy || '';
}

function statusClass(s) {
  return { todo: 's-todo', progress: 's-progress', review: 's-review', done: 's-done', blocked: 's-blocked' }[s] || 's-todo';
}

function statusLabel(s) {
  return { todo: 'To Do', progress: 'In Progress', review: 'In Review', done: 'Done', blocked: 'Blocked' }[s] || s;
}

function statusCycle(s) {
  return { todo: 'progress', progress: 'review', review: 'done', done: 'todo', blocked: 'todo' }[s] || 'todo';
}

function typeClass(t) {
  return { Retainer: 'b-retainer', Project: 'b-branding', Branding: 'b-branding', Adhoc: 'b-adhoc', Personal: 'b-personal', Goals: 'b-goals' }[t] || 'b-adhoc';
}

function prioClass(p) {
  return p === 'High' ? 'p-high' : p === 'Medium' ? 'p-med' : 'p-low';
}

function priorityCycle(p) {
  return { High: 'Medium', Medium: 'Low', Low: 'High' }[p] || 'Medium';
}

function priorityChipClass(p) {
  return p === 'High' ? 'high' : p === 'Medium' ? 'medium' : 'low';
}

function formatMetricValue(metric, value) {
  return metric?.unit === 'currency' ? `₹${Number(value || 0).toLocaleString('en-IN')}` : escapeTaskText(value ?? 0);
}

function dueDateEl(ds) {
  const d = daysFrom(ds);
  let cls = 'due';
  if (d < 0) cls += ' overdue';
  else if (d <= 3) cls += ' soon';
  const warn = d < 0 ? ' ⚠' : '';
  return `<span class="${cls}">${fmtDate(ds)}${warn}</span>`;
}

function priorityRank(priority) {
  return TASK_PRIORITY_ORDER[priority] ?? 99;
}

function compareTaskDates(a, b) {
  return new Date(`${a}T00:00:00`) - new Date(`${b}T00:00:00`);
}

function compareTaskDoneState(a, b) {
  if (a.status === 'done' && b.status !== 'done') return 1;
  if (b.status === 'done' && a.status !== 'done') return -1;
  return 0;
}

function compareTasksManual(a, b) {
  return a.sortOrder - b.sortOrder || compareTaskDates(a.due, b.due) || priorityRank(a.priority) - priorityRank(b.priority) || a.name.localeCompare(b.name);
}

function compareTasksByPriority(a, b) {
  return priorityRank(a.priority) - priorityRank(b.priority) || compareTaskDates(a.due, b.due) || compareTasksManual(a, b);
}

function compareTasksByDeadline(a, b) {
  return compareTaskDates(a.due, b.due) || priorityRank(a.priority) - priorityRank(b.priority) || compareTasksManual(a, b);
}

function sortTasksForView(tasks, viewKey, keepDoneLast = false) {
  const sortMode = getTaskViewSort(viewKey);
  return [...tasks].sort((a, b) => {
    if (keepDoneLast) {
      const doneState = compareTaskDoneState(a, b);
      if (doneState) return doneState;
    }
    if (sortMode === 'priority') return compareTasksByPriority(a, b);
    if (sortMode === 'deadline') return compareTasksByDeadline(a, b);
    return compareTasksManual(a, b);
  });
}

function normalizeChecklistValue(value, fallback = {}) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback;
}

function normalizeIdList(values = []) {
  return unique(Array.isArray(values) ? values : []);
}

function normalizeReminderList(values = []) {
  return (Array.isArray(values) ? values : [])
    .map((entry) => {
      if (typeof entry === 'number') return { daysBefore: entry, time: DEFAULT_REMINDER_TIME };
      return {
        daysBefore: Math.max(0, parseInt(entry?.daysBefore, 10) || 0),
        time: /^([01]\d|2[0-3]):[0-5]\d$/.test(entry?.time || '') ? entry.time : DEFAULT_REMINDER_TIME,
      };
    })
    .filter((entry) => Number.isFinite(entry.daysBefore))
    .sort((a, b) => a.daysBefore - b.daysBefore || a.time.localeCompare(b.time));
}

function normalizeTimelineItem(item = {}) {
  return {
    id: item.id || newId('tl'),
    title: item.title || '',
    date: item.date || todayStr,
    brief: item.brief || '',
    assignedIds: normalizeIdList(item.assignedIds || item.assigned_user_ids || []),
  };
}

function getClientIds(task) {
  if (Array.isArray(task?.clientIds) && task.clientIds.length) return normalizeIdList(task.clientIds);
  return task?.client ? [task.client] : [];
}

function getAssignedIds(task) {
  if (Array.isArray(task?.assignedIds) && task.assignedIds.length) return normalizeIdList(task.assignedIds);
  return task?.assigned ? [task.assigned] : [];
}

function getReminderList(task) {
  if (Array.isArray(task?.reminders)) return normalizeReminderList(task.reminders);
  if (task?.remind && task.remind !== 'none') return normalizeReminderList([{ daysBefore: task.remind, time: DEFAULT_REMINDER_TIME }]);
  return [];
}

function taskMatchesClient(task, clientId) {
  return getClientIds(task).includes(clientId);
}

function taskAssignedTo(task, userId) {
  return getAssignedIds(task).includes(userId);
}

function getPrimaryClientId(task) {
  return getClientIds(task)[0] || '';
}

function getTaskClientNames(task) {
  const names = getClientIds(task).map((id) => getClient(id).name).filter(Boolean);
  return names.length ? names.join(', ') : 'No brand';
}

function getTaskAssigneeNames(task) {
  const names = getAssignedIds(task).map((id) => getUser(id).name).filter(Boolean);
  return names.length ? names.join(', ') : 'Unassigned';
}

function isProjectType(type, billingModel = '') {
  return billingModel === 'project' || ['Project', 'Branding', 'Adhoc'].includes(type);
}

function taskRepeatLabel(task) {
  return { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }[task.repeatType] || '';
}

function slotLabel(slot) {
  return { any: 'Anytime', first_half: 'First Half', second_half: 'Second Half' }[slot] || 'Anytime';
}

function categoryOptions() {
  return unique(DB.clients.map((client) => client.category).filter(Boolean));
}

function clientTypeOptions() {
  return unique([...DEFAULT_CLIENT_TYPES, ...DB.clients.map((client) => client.type).filter(Boolean), ...DB.tasks.map((task) => task.type).filter(Boolean)]);
}

function getDueDateForTemplate(template, baseDate = TODAY) {
  const anchor = new Date(`${template.anchorDate || template.due || todayStr}T00:00:00`);
  const repeatType = template.repeatType || 'monthly';
  if (repeatType === 'daily') return localDate(baseDate);
  if (repeatType === 'weekly') {
    const target = new Date(baseDate);
    const diff = anchor.getDay() - target.getDay();
    target.setDate(target.getDate() + diff);
    return localDate(target);
  }
  const targetDay = Math.min(anchor.getDate(), new Date(baseDate.getFullYear(), baseDate.getMonth() + 1, 0).getDate());
  return monthDate(targetDay, new Date(baseDate.getFullYear(), baseDate.getMonth(), 1));
}

function focusPrefsKey() {
  return `bingeberry-focus-prefs-${CURRENT_USER?.id || 'guest'}`;
}

function focusSessionsKey() {
  return `bingeberry-focus-sessions-${CURRENT_USER?.id || 'guest'}`;
}

function taskViewPrefsKey() {
  return `bingeberry-task-view-prefs-${CURRENT_USER?.id || 'guest'}`;
}

function normalizeTaskViewSort(value) {
  return Object.prototype.hasOwnProperty.call(TASK_SORT_LABELS, value) ? value : 'manual';
}

function normalizeTaskViewPrefs(value = {}) {
  return {
    tasks: normalizeTaskViewSort(value.tasks ?? DEFAULT_TASK_VIEW_PREFS.tasks),
    week: normalizeTaskViewSort(value.week ?? DEFAULT_TASK_VIEW_PREFS.week),
    month: normalizeTaskViewSort(value.month ?? DEFAULT_TASK_VIEW_PREFS.month),
    mywork: normalizeTaskViewSort(value.mywork ?? DEFAULT_TASK_VIEW_PREFS.mywork),
  };
}

function getTaskViewPrefs() {
  try {
    return normalizeTaskViewPrefs(JSON.parse(localStorage.getItem(taskViewPrefsKey()) || '{}'));
  } catch {
    return { ...DEFAULT_TASK_VIEW_PREFS };
  }
}

function setTaskViewPrefs(value) {
  localStorage.setItem(taskViewPrefsKey(), JSON.stringify(normalizeTaskViewPrefs(value)));
}

function getTaskViewSort(viewKey = currentPage) {
  return getTaskViewPrefs()[viewKey] || 'manual';
}

function getFocusPrefs() {
  try {
    return normalizeFocusPrefs(JSON.parse(localStorage.getItem(focusPrefsKey()) || '{}'));
  } catch {
    return { ...EMPTY_SETTINGS.focusPresets };
  }
}

function setFocusPrefs(value) {
  localStorage.setItem(focusPrefsKey(), JSON.stringify(normalizeFocusPrefs(value)));
}

function getFocusSessions() {
  try {
    const parsed = JSON.parse(localStorage.getItem(focusSessionsKey()) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setFocusSessions(value) {
  localStorage.setItem(focusSessionsKey(), JSON.stringify(value));
}

function syncRevenueGoal() {
  const entries = [...financeEntries.values()];
  const onPaper = entries.reduce((sum, entry) => sum + Number(entry.paper_fee ?? entry.fee ?? 0), 0);
  const actual = entries.reduce((sum, entry) => sum + Number(entry.actual_fee ?? entry.fee ?? 0), 0);
  const suggestedTarget = Math.max(onPaper, actual, 100000);
  let goal = DB.goals.find((item) => item.autoType === 'monthlyRevenue');

  if (!goal) {
    goal = {
      id: 'g-revenue',
      title: 'Monthly Revenue',
      desc: 'Auto-calculated from on-paper and actual client revenue.',
      color: '#5fce8a',
      autoType: 'monthlyRevenue',
      metrics: [
        { label: 'On Paper', current: onPaper, target: suggestedTarget, unit: 'currency' },
        { label: 'Actual', current: actual, target: suggestedTarget, unit: 'currency' },
      ],
    };
    DB.goals.unshift(goal);
    return;
  }

  const existingTarget = parseFloat(goal.metrics?.[0]?.target) || 0;
  goal.title = 'Monthly Revenue';
  goal.desc = 'Auto-calculated from on-paper and actual client revenue.';
  goal.color = goal.color || '#5fce8a';
  goal.metrics = [
    { label: 'On Paper', current: onPaper, target: Math.max(existingTarget, suggestedTarget), unit: 'currency' },
    { label: 'Actual', current: actual, target: Math.max(existingTarget, suggestedTarget), unit: 'currency' },
  ];
}

function parseDurationInput(value, fallbackMs = 50 * 60 * 1000) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(1000, value);
  const raw = String(value || '').trim();
  if (!raw) return fallbackMs;

  if (/^\d+$/.test(raw)) {
    return Math.max(1000, parseInt(raw, 10) * 60 * 1000);
  }

  const parts = raw.split(':').map((part) => part.trim());
  if (parts.some((part) => !/^\d+$/.test(part)) || parts.length > 3) return fallbackMs;

  const normalized = parts.map((part) => parseInt(part, 10));
  let hours = 0;
  let minutes = 0;
  let seconds = 0;

  if (normalized.length === 3) {
    [hours, minutes, seconds] = normalized;
  } else if (normalized.length === 2) {
    [minutes, seconds] = normalized;
  } else {
    [seconds] = normalized;
  }

  const totalMs = ((hours * 3600) + (minutes * 60) + seconds) * 1000;
  return totalMs > 0 ? totalMs : fallbackMs;
}

function formatDurationInput(durationMs) {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

function normalizeFocusPrefs(value = {}) {
  const fallbackFocus = parseDurationInput(EMPTY_SETTINGS.focusPresets.focusDuration);
  const fallbackBreak = parseDurationInput(EMPTY_SETTINGS.focusPresets.breakDuration);
  const focusDuration = value.focusDuration ?? value.focusMinutes;
  const breakDuration = value.breakDuration ?? value.breakMinutes;
  const runningView = value.runningView === 'floating' ? 'floating' : 'fullscreen';
  return {
    focusDuration: formatDurationInput(parseDurationInput(focusDuration, fallbackFocus)),
    breakDuration: formatDurationInput(parseDurationInput(breakDuration, fallbackBreak)),
    runningView,
  };
}

function formatTimerValue(durationMs) {
  return formatDurationInput(durationMs);
}

function mapTaskFromRow(row) {
  const clientIds = normalizeIdList(row.client_ids || (row.client_id ? [row.client_id] : []));
  const assignedIds = normalizeIdList(row.assigned_user_ids || (row.assigned_user_id ? [row.assigned_user_id] : []));
  return {
    id: row.id,
    name: row.name,
    brief: row.brief || '',
    client: clientIds[0] || row.client_id || '',
    clientIds,
    type: row.type,
    start: row.start_date || '',
    due: row.due_date,
    priority: row.priority,
    slot: row.slot || 'any',
    status: row.status,
    socialFormat: row.social_format || '',
    calendarColor: calendarColor(row.calendar_color),
    assigned: assignedIds[0] || row.assigned_user_id || '',
    assignedIds,
    refs: row.refs || '',
    remind: row.remind || 'none',
    reminders: normalizeReminderList(row.reminders),
    recurring: row.recurring ? 'yes' : 'no',
    repeatType: row.repeat_type || (row.recurring ? 'monthly' : 'none'),
    recurringTemplateId: row.recurring_template_id || '',
    cleanupAfterDays: row.cleanup_after_days || 14,
    sourceClientTimelineId: row.source_client_timeline_id || '',
    autoGenerated: Boolean(row.auto_generated),
    sortOrder: row.sort_order || 0,
    completedAt: row.completed_at || '',
    updatedAt: row.updated_at || new Date().toISOString(),
    updatedBy: row.updated_by || row.assigned_user_id || '',
  };
}

function mapTaskToRow(task) {
  const clientIds = getClientIds(task);
  const assignedIds = getAssignedIds(task);
  const reminders = getReminderList(task);
  return {
    id: task.id,
    name: task.name,
    brief: task.brief,
    client_id: clientIds[0] || null,
    client_ids: clientIds,
    type: task.type,
    start_date: task.start || null,
    due_date: task.due,
    priority: task.priority,
    slot: task.slot || 'any',
    status: task.status,
    assigned_user_id: assignedIds[0] || null,
    assigned_user_ids: assignedIds,
    refs: task.refs || '',
    remind: reminders[0] ? String(reminders[0].daysBefore) : 'none',
    reminders,
    recurring: task.repeatType && task.repeatType !== 'none',
    repeat_type: task.repeatType || 'none',
    recurring_template_id: task.recurringTemplateId || null,
    cleanup_after_days: task.cleanupAfterDays || 14,
    source_client_timeline_id: task.sourceClientTimelineId || null,
    auto_generated: Boolean(task.autoGenerated),
    sort_order: task.sortOrder || 0,
    updated_by: task.updatedBy || CURRENT_USER?.id || null,
  };
}

async function ensureSession() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.user) throw new Error('Your session expired. Refresh the page and sign in again.');
  return data.session;
}

async function upsertWorkspaceDoc(key, value) {
  await ensureSession();
  const saved = await rpc('save_workspace_document', { p_key: key, p_value: value, p_expected: documentVersions[key] || null });
  documentVersions[key] = saved;
}

async function persistRecurring() {
  await upsertWorkspaceDoc(DOC_KEYS.recurring, DB.recurring);
}

async function persistGoals() {
  const userGoals = DB.goals.filter((goal) => !goal.autoType);
  await upsertWorkspaceDoc(DOC_KEYS.goals, userGoals);
}


async function persistSettings() {
  await upsertWorkspaceDoc(DOC_KEYS.settings, DB.settings);
}

async function ensureProfile(authUser) {
  const username = (authUser.user_metadata?.username || authUser.email?.split('@')[0] || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const baseProfile = {
    id: authUser.id,
    email: authUser.email,
    full_name: authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'New User',
    username,
    color: authUser.user_metadata?.color || randomColor(),
    calendar_url: '',
    email_reminders: true,
    permissions: { viewGoals: false },
  };

  const { data, error } = await supabase
    .from('profiles')
    .select('id,email,full_name,username,color,calendar_url,email_reminders,permissions,role,approved')
    .eq('id', authUser.id)
    .maybeSingle();

  if (error) throw error;

  if (!data) {
    const { error: insertError } = await supabase.from('profiles').insert(baseProfile);
    if (insertError) throw insertError;
    return { ...baseProfile, approved: false };
  }

  const patch = {};
  if (data.email !== authUser.email) patch.email = authUser.email;
  if (!data.full_name && baseProfile.full_name) patch.full_name = baseProfile.full_name;
  if (!data.username && baseProfile.username) patch.username = baseProfile.username;
  if (!data.color) patch.color = baseProfile.color;

  if (Object.keys(patch).length) {
    const { error: updateError } = await supabase.from('profiles').update(patch).eq('id', authUser.id);
    if (updateError) throw updateError;
  }
  return data;
}

async function loadWorkspace() {
  const epoch=authEpoch;
  refreshToday();
  const loadingSession = await ensureSession();
  const docKeys = Object.values(DOC_KEYS).filter(key=>key!==DOC_KEYS.goals || isAdmin());
  const labelRequest = isAdmin()?[]:fetchAll(()=>supabase.rpc('client_work_labels').order('id'))
    .then(result=>result.data).catch(error=>{if(error.code==='PGRST202')return [];throw error;});
  const [profilesRes, assignmentsRes, clientsRes, tasksRes, docsRes, finances, clientLabels] = await Promise.all([
    loadAccountProfiles(supabase),
    fetchAll(() => supabase.from('client_assignments').select('user_id,client_id').order('user_id').order('client_id')),
    fetchAll(() => supabase.from('clients').select('id,name,type,billing_model,industry,category,color,brief,guidelines,strat_day,drive,contact,email,project_start_date,project_end_date,timeline,sort_order,updated_at').order('id')),
    fetchAll(() => supabase.from('tasks').select('*').order('id')),
    fetchAll(() => supabase.from('workspace_documents').select('key,value,updated_at').in('key',docKeys).order('key')),
    isAdmin() ? fetchAll(() => supabase.rpc('client_finances').order('id')) : { data: [] },
    labelRequest,
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (assignmentsRes.error) throw assignmentsRes.error;
  if (clientsRes.error) throw clientsRes.error;
  if (tasksRes.error) throw tasksRes.error;
  if (docsRes.error) throw docsRes.error;
  const currentSession = await ensureSession();
  if (epoch!==authEpoch||!isInternalUser()||currentSession.user.id !== loadingSession.user.id||CURRENT_USER?.id!==loadingSession.user.id) throw new Error('Account changed while loading. Please retry.');
  const ownProfile=profilesRes.data.find(profile=>profile.id===currentSession.user.id);
  if(!ownProfile?.approved||!isStaffRole(ownProfile.role)) {
    const error=new Error('Your access changed. Sign in again to open the correct workspace.');error.code='ACCESS_CHANGED';throw error;
  }

  const assignmentMap = new Map();
  for (const assignment of assignmentsRes.data || []) {
    if (!assignmentMap.has(assignment.user_id)) assignmentMap.set(assignment.user_id, []);
    assignmentMap.get(assignment.user_id).push(assignment.client_id);
  }

  DB.users = (profilesRes.data || []).map((profile) => ({
    id: profile.id,
    name: profile.full_name || 'Unnamed User',
    username: profile.username || '',
    role: profile.role || 'team',
    email: profile.email || '',
    color: profile.color || '#6eb5ff',
    clients: assignmentMap.get(profile.id) || [],
    calendarUrl: profile.calendar_url || '',
    emailReminders: profile.email_reminders !== false,
    permissions: profile.permissions || { viewGoals: profile.role === 'admin' },
    approved: profile.approved,
    removedAt: profile.removed_at||null,
    loginPurgeAt: profile.login_purge_at||null,
    loginDeletedAt: profile.login_deleted_at||null,
    loginRetentionEnabled: Object.hasOwn(profile,'login_purge_at'),
    updatedAt: profile.updated_at,
  }));

  financeEntries = new Map(ownProfile.role === 'admin' ? finances.data.map(({id,...amounts})=>[id,amounts]) : []);
  const privateIds=new Set(clientsRes.data.map(client=>client.id));
  DB.clients = [...clientsRes.data,...clientLabels.filter(client=>!privateIds.has(client.id))].map((client) => ({
    id: client.id,
    name: client.name,
    type: client.type,
    billingModel: client.billing_model || 'retainer',
    industry: client.industry || '',
    category: client.category || '',
    color: client.color || '#6eb5ff',
    brief: client.brief || '',
    guidelines: client.guidelines || '',
    stratDay: client.strat_day || 20,
    drive: client.drive || '',
    contact: client.contact || '',
    email: client.email || '',
    projectStartDate: client.project_start_date || '',
    projectEndDate: client.project_end_date || '',
    timeline: (Array.isArray(client.timeline) ? client.timeline : []).map(normalizeTimelineItem),
    sortOrder: client.sort_order || 0,
    updatedAt: client.updated_at,
  })).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  DB.tasks = (tasksRes.data || []).map(mapTaskFromRow).sort((a, b) => a.sortOrder - b.sortOrder || new Date(a.due) - new Date(b.due));

  const docs = Object.fromEntries((docsRes.data || []).map((doc) => [doc.key, doc.value]));
  Object.keys(documentVersions).forEach((key) => delete documentVersions[key]);
  (docsRes.data || []).forEach((doc) => { documentVersions[doc.key] = doc.updated_at; });
  DB.recurring = Array.isArray(docs[DOC_KEYS.recurring]) ? docs[DOC_KEYS.recurring].map((item) => ({
    ...item,
    clientIds: normalizeIdList(item.clientIds || (item.client ? [item.client] : [])),
    assignedIds: normalizeIdList(item.assignedIds || (item.assigned ? [item.assigned] : [])),
    reminders: normalizeReminderList(item.reminders || []),
    repeatType: item.repeatType || 'monthly',
    anchorDate: item.anchorDate || item.due || todayStr,
    slot: item.slot || 'any',
  })) : [];
  DB.goals = ownProfile.role === 'admin' && Array.isArray(docs[DOC_KEYS.goals]) ? docs[DOC_KEYS.goals] : [];
  DB.checklist = normalizeChecklistValue(docs[DOC_KEYS.checklistState], {});
  DB.checklistDef = normalizeChecklistValue(docs[DOC_KEYS.checklistDef], DEFAULT_CHECKLIST_DEF);
  DB.settings = { ...EMPTY_SETTINGS, ...normalizeChecklistValue(docs[DOC_KEYS.settings], EMPTY_SETTINGS) };

  if (ownProfile.role === 'admin') syncRevenueGoal();
  CURRENT_USER = DB.users.find((user) => user.id === CURRENT_USER?.id) || CURRENT_USER;
  plannerRevision++;
}

async function hydrateFromSession(authUser) {
  const epoch = ++authEpoch;
  if(CURRENT_USER&&CURRENT_USER.id!==authUser.id) {
    byId('app').classList.remove('active');
    clearInternalWorkspace();
  }
  try {
    const profile = await ensureProfile(authUser);
    if (epoch !== authEpoch) return;
    if (!isStaffRole(profile?.role)) {
      showAuthScreen();
      setAuthMessage('This workspace is for agency staff only. Client sign-in is disabled.');
      return;
    }
    if (profile?.approved === false) {
      showAuthScreen();
      setAuthMessage('Your email is verified. An administrator needs to approve your staff account.', 'success');
      return;
    }
    CURRENT_USER = { id: authUser.id, role: profile.role };
    await loadWorkspace();
    if (epoch !== authEpoch) return;
    CURRENT_USER = DB.users.find((user) => user.id === authUser.id) || null;
    if (!CURRENT_USER) {
      throw new Error('Profile is missing after authentication.');
    }
    showApp();
    initApp();
    try { await checkRecurringGeneration(); }
    catch (error) { console.error(error); showToast('Workspace loaded, but repeating tasks could not be updated. Please notify an administrator.', 'error'); }
  } catch (error) {
    if (epoch !== authEpoch) return;
    console.error(error);
    showAuthScreen();
    setAuthMessage(error.message || 'Unable to load your workspace.');
    byId('auth-retry-btn').hidden = false;
  }
}

async function retryWorkspaceLoad() {
  try {
    const session = await ensureSession();
    byId('auth-retry-btn').hidden = true;
    await hydrateFromSession(session.user);
  } catch (error) { setAuthMessage(error.message); }
}

function showApp() {
  byId('auth-screen').style.display = 'none';
  byId('app').classList.add('active');
}

function showAuthScreen() {
  mobileNavigation?.close(false);
  taskDetails?.close(true);
  authEpoch++;
  if (timerOwnerId) {
    persistFocusTimer();
    stopFocusInterval();
    timerOwnerId = null;
    focusTimerState = { mode:'focus',running:false,endsAt:0,remainingMs:50*60*1000,intervalId:null };
    byId('focus-floating-window')?.remove();
  }
  CURRENT_USER = null;
  clearInternalWorkspace();
  byId('app').classList.remove('active');
  byId('auth-screen').style.display = 'flex';
  byId('auth-pass').value = '';
  byId('auth-pass-confirm').value = '';
}

function setAuthMode(mode, options = {}) {
  authMode = mode;
  const signup = mode === 'signup';
  const recovery = mode === 'recovery';
  byId('auth-signup-fields').style.display = signup ? 'block' : 'none';
  byId('auth-pass-confirm-wrap').style.display = signup || recovery ? 'block' : 'none';
  byId('auth-submit-btn').textContent = signup ? 'Create Account →' : recovery ? 'Reset Password →' : 'Sign In →';
  byId('auth-toggle-btn').textContent = signup ? 'Back to sign in' : recovery ? 'Back to sign in' : 'Create an account';
  byId('auth-helper-text').textContent = signup
    ? 'New team members can create their own account here. The first signup becomes admin.'
    : recovery
      ? 'Enter and confirm a new password for your account.'
      : 'Use your work email and password. Sessions stay active across refreshes.';
  byId('auth-forgot-btn').style.display = recovery || signup ? 'none' : '';
  byId('auth-user').disabled = recovery && Boolean(options.lockEmail);
  if (recovery && options.email) byId('auth-user').value = options.email;
  setAuthMessage('');
}

function formatConfirmationCountdown(remainingMs) {
  return `${Math.max(1, Math.ceil(remainingMs / 1000))}s`;
}

function clearResendConfirmationTimer() {
  if (resendConfirmationTimer) {
    clearInterval(resendConfirmationTimer);
    resendConfirmationTimer = null;
  }
}

function renderResendConfirmationState() {
  const button = byId('resend-confirmation-btn');
  const hint = byId('resend-confirmation-hint');
  if (!button || !hint) return;

  const remainingMs = resendConfirmationAvailableAt - Date.now();
  if (remainingMs > 0) {
    button.disabled = true;
    button.textContent = `Resend available in ${formatConfirmationCountdown(remainingMs)}`;
    hint.textContent = 'Please wait before requesting another email.';
    return;
  }

  clearResendConfirmationTimer();
  button.disabled = false;
  button.textContent = 'Resend confirmation email';
  hint.textContent = 'Still cannot find it? You can request one more confirmation email.';
}

function startResendConfirmationCooldown(sentAt = Date.now()) {
  resendConfirmationAvailableAt = sentAt + RESEND_CONFIRMATION_COOLDOWN_MS;
  clearResendConfirmationTimer();
  renderResendConfirmationState();
  if (resendConfirmationAvailableAt > Date.now()) {
    resendConfirmationTimer = setInterval(renderResendConfirmationState, 1000);
  }
}

function openSignupConfirmation(email, sentAt = Date.now()) {
  byId('auth-pass').value = '';
  byId('auth-pass-confirm').value = '';
  signupConfirmationEmail = email;
  byId('signup-confirmation-email').textContent = email;
  openModal('signup-confirmation-modal');
  startResendConfirmationCooldown(sentAt);
}

function pendingSignupConfirmationKey(email) {
  return `bingeberry-signup-confirmation-${email}`;
}

function getPendingSignupConfirmationSentAt(email) {
  const key = pendingSignupConfirmationKey(email);
  const sentAt = Number(localStorage.getItem(key));
  if (!sentAt) return 0;
  if (Date.now() - sentAt >= PENDING_SIGNUP_CONFIRMATION_WINDOW_MS) {
    localStorage.removeItem(key);
    return 0;
  }
  return sentAt;
}

function rememberPendingSignupConfirmation(email, sentAt = Date.now()) {
  localStorage.setItem(pendingSignupConfirmationKey(email), String(sentAt));
  return sentAt;
}

function closeSignupConfirmation() {
  clearResendConfirmationTimer();
  closeModal('signup-confirmation-modal');
  byId('auth-user').focus();
}

async function resendSignupConfirmation() {
  if (!signupConfirmationEmail || Date.now() < resendConfirmationAvailableAt) return;
  const button = byId('resend-confirmation-btn');
  const hint = byId('resend-confirmation-hint');
  button.disabled = true;
  button.textContent = 'Sending confirmation email...';
  hint.textContent = '';

  try {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: signupConfirmationEmail,
      options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}` },
    });
    if (error) throw error;
    const sentAt = rememberPendingSignupConfirmation(signupConfirmationEmail);
    startResendConfirmationCooldown(sentAt);
    hint.textContent = 'A new confirmation email was sent. Check spam or promotions too.';
  } catch (error) {
    const message = formatAuthError(error, 'resend the confirmation email');
    hint.textContent = message;
    button.disabled = false;
    button.textContent = 'Resend confirmation email';
  }
}

async function doLogin() {
  if (pendingSaves.has('auth')) return;
  if (!SUPABASE_READY) {
    setAuthMessage('Create supabase/config.js with your Supabase URL and anon key first.');
    return;
  }

  const email = byId('auth-user').value.trim().toLowerCase();
  const password = byId('auth-pass').value;
  if ((!email && authMode !== 'recovery') || !password) {
    setAuthMessage('Email and password are required.');
    return;
  }

  pendingSaves.add('auth');
  byId('auth-submit-btn').disabled = true;
  try {
    if (authMode === 'recovery') {
      const confirm = byId('auth-pass-confirm').value;
      if (password.length < 8) {
        setAuthMessage('Use a password with at least 8 characters.');
        return;
      }
      if (password !== confirm) {
        setAuthMessage('Password confirmation does not match.');
        return;
      }
      const { data, error } = await supabase.auth.updateUser({ password });
      if (error) {
        setAuthMessage(formatAuthError(error, 'reset your password'));
        return;
      }
      setAuthMessage('Password reset complete. Loading your workspace…', 'success');
      byId('auth-pass').value = '';
      byId('auth-pass-confirm').value = '';
      recoveringPassword = false;
      if (data.user) {
        await hydrateFromSession(data.user);
        return;
      }
      setAuthMode('signin');
      return;
    }

    if (authMode === 'signup') {
      const name = byId('auth-name').value.trim();
      const username = byId('auth-username').value.trim().toLowerCase();
      const confirm = byId('auth-pass-confirm').value;

      if (!name || !username) {
        setAuthMessage('Full name and username are required.');
        return;
      }
      if (password.length < 8) {
        setAuthMessage('Use a password with at least 8 characters.');
        return;
      }
      if (password !== confirm) {
        setAuthMessage('Password confirmation does not match.');
        return;
      }

      const pendingConfirmationSentAt = getPendingSignupConfirmationSentAt(email);
      if (pendingConfirmationSentAt) {
        setAuthMode('signin');
        openSignupConfirmation(email, pendingConfirmationSentAt);
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}${window.location.pathname}`,
          data: {
            full_name: name,
            username,
            color: randomColor(),
          },
        },
      });

      if (error) {
        setAuthMessage(formatAuthError(error, 'create your account'));
        return;
      }

      if (!data.session) {
        const sentAt = rememberPendingSignupConfirmation(email);
        setAuthMode('signin');
        openSignupConfirmation(email, sentAt);
        return;
      }

      setAuthMessage('Account created. Loading your workspace…', 'success');
      return;
    }

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthMessage(formatAuthError(error, 'sign in'));
      return;
    }
    setAuthMessage('');
  } catch (error) {
    console.error(error);
    const action = authMode === 'signup' ? 'create your account' : authMode === 'recovery' ? 'reset your password' : 'sign in';
    const message = formatAuthError(error, action);
    setAuthMessage(message);
    showToast(message, 'error');
    return;
  } finally {
    pendingSaves.delete('auth');
    byId('auth-submit-btn').disabled = false;
  }
}

async function requestPasswordReset() {
  const button = byId('auth-forgot-btn');
  try {
    if (!SUPABASE_READY) {
      setAuthMessage('Create supabase/config.js with your Supabase URL and anon key first.');
      showToast('Supabase is not configured', 'error');
      return;
    }

    const email = byId('auth-user').value.trim().toLowerCase();
    if (!email) {
      setAuthMessage('Enter your email first, then request a reset link.');
      byId('auth-user').focus();
      showToast('Enter your email first', 'error');
      return;
    }

    button.disabled = true;
    button.textContent = 'Sending reset link…';
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      const message = formatAuthError(error, 'send the password reset link');
      setAuthMessage(message);
      showToast(message, 'error');
      return;
    }

    setAuthMessage('Password reset link sent. Check your email.', 'success');
    showToast('Password reset link sent', 'success');
  } catch (error) {
    console.error(error);
    const message = formatAuthError(error, 'send the password reset link');
    setAuthMessage(message);
    showToast(message, 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Forgot password?';
  }
}

async function doLogout() {
  if (!supabase) return;
  await supabase.auth.signOut();
}

async function refreshWorkspaceFromUI({ silent = false } = {}) {
  if (silent && document.querySelector('.overlay.open')) return;
  const userId = CURRENT_USER?.id;
  const refreshEpoch=authEpoch;
  try {
    await loadWorkspace();
    if (refreshEpoch!==authEpoch||!CURRENT_USER || CURRENT_USER.id !== userId || recoveringPassword) return;
    // Capture after loading: the user may have navigated or edited while waiting.
    const draft = [...document.querySelectorAll('#main-task-body [id^="qa-"], #page-settings input, #focus-panel input, #focus-panel select')]
      .map((input) => [input.id, input.value]);
    const scrollTop = byId('main-content').scrollTop;
    renderAll();
    draft.forEach(([id, value]) => {
      const input = byId(id);
      if (input) input.value = value;
    });
    byId('main-content').scrollTop = scrollTop;
    if (!silent) showToast('Workspace refreshed', 'success');
  } catch (error) {
    if(refreshEpoch!==authEpoch||CURRENT_USER?.id!==userId)return;
    console.error(error);
    if(error.code==='ACCESS_CHANGED'){showAuthScreen();setAuthMessage(error.message);return;}
    if (!silent) showToast(error.message || 'Unable to refresh workspace', 'error');
  }
}

function changeChecklistMonth(delta) {
  if (currentPage !== 'monthly') return;
  const month=checklistMonth||TODAY;
  checklistMonth=new Date(month.getFullYear(),month.getMonth()+delta,1);
  renderMonthly();
}

function checklistKey(group,index,month=checklistMonth||TODAY) {
  return `${month.getFullYear()}-${month.getMonth()}__${inlineValue(group)}__${index}`;
}

const PAGE_TITLES = {
  dashboard: 'Dashboard',
  tasks: 'Tasks',
  week: 'This Week',
  month: 'This Month',
  monthly: 'Monthly Checklist',
  goals: 'Business Goals',
  guidelines: 'Brand Values & Guidelines',
  focus: 'Focus Timer',
  calendar: 'Calendar',
  clients: 'Clients & Projects',
  'client-ideas': 'Idea Station',
  studio: 'Studio',
  team: 'People & access',
  recurring: 'Recurring Templates',
  settings: 'Settings',
  mywork: 'My Work',
};

const knownPage = page => typeof page === 'string' && Object.hasOwn(PAGE_TITLES,page);
const taskViewOrDefault = view => typeof view === 'string' && Object.hasOwn(TASK_VIEWS,view) ? view : 'all';

function workLocation(page, {taskView,clientId,audience} = {}) {
  if (page==='tasks') return {page,taskView:taskViewOrDefault(taskView),...(audience==='mine'?{audience}: {})};
  if (page==='client-ideas') return {page,clientId:typeof clientId==='string'?clientId:''};
  return {page};
}

function currentWorkLocation() {
  return workLocation(currentPage,{taskView:activeTaskView,clientId:clientIdeas?.clientId,audience:taskAudience});
}

function rememberWorkspaceLocation(mode = 'replace') {
  if (changingWorkspacePage || !isInternalUser()) return;
  const location = currentPage==='studio'
    ? {page:currentPage,studio:studio?.location,work:lastWorkLocation}
    : currentWorkLocation();
  workspaceLocation.save(CURRENT_USER.id,location);
  workspaceHistory.write(CURRENT_USER.id,location,mode);
}

const defaultWorkspacePage = () => CURRENT_USER?.role==='team' ? 'mywork' : 'dashboard';

function showPage(page, options = {}) {
  if(!isInternalUser()||!knownPage(page))return false;
  if(page!==currentPage && deliverableDrawer && !deliverableDrawer.canLeave())return false;
  if ((page === 'goals' && !canViewGoals()) || (page === 'dashboard' && CURRENT_USER?.role === 'team')) {
    page = defaultWorkspacePage();
  }
  if(page==='mywork') {page='tasks';options={...options,taskView:'all',audience:'mine'};}
  if(currentPage==='client-ideas'&&(page!=='client-ideas'||(options.clientId&&options.clientId!==clientIdeas?.clientId))&&!clientIdeas?.canLeave())return false;
  if(currentPage==='tasks' && page!=='tasks' && getTaskLayout()==='calendar' && taskPlanner && !taskPlanner.canLeave())return false;
  if (currentPage==='studio' && studio && (page!=='studio' ||
      (options.clientId && options.clientId!==studio.location.clientId) ||
      (options.studio && JSON.stringify(options.studio)!==JSON.stringify(studio.location))) && !studio.canLeave()) return false;
  mobileNavigation?.close();
  document.querySelector('.sidebar')?.classList.remove('mobile-open');
  document.querySelector('.mobile-menu')?.setAttribute('aria-expanded','false');
  document.querySelectorAll('.page').forEach((el) => el.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach((el) => el.classList.remove('active'));

  const previous = currentPage;
  if (previous === 'tasks' && (page !== 'tasks' || taskViewOrDefault(options.taskView)!==activeTaskView ||
      (options.audience==='mine'?'mine':'all')!==taskAudience)) resetTaskSelection();
  const enteringIdeas = page === 'client-ideas' && currentPage !== page;
  const enteringStudio = page === 'studio' && currentPage !== page;
  if(enteringStudio || (page==='studio' && options.work)) {
    const work=options.work;
    lastWorkLocation=knownPage(work?.page) && work.page!=='studio' ? workLocation(work.page,work) : currentWorkLocation();
  }
  currentPage = page;
  if(page==='tasks'){
    activeTaskView=taskViewOrDefault(options.taskView);
    taskAudience=options.audience==='mine'?'mine':'all';
  }
  const el = byId(`page-${page}`);
  if (el) el.classList.add('active');
  byId('topbar-title').textContent = PAGE_TITLES[page] || 'Dashboard';

  changingWorkspacePage = true;
  try {
    if(page==='client-ideas')getClientIdeas().show(options.clientId,{refresh:enteringIdeas});
    if(page==='studio')getStudio().show(options.clientId,{refresh:enteringStudio,restore:options.studio});
    renderAll();
  } finally { changingWorkspacePage = false; }
  if (previous !== page) byId('main-content').scrollTop = 0;
  if (previous === 'goals' && page !== 'goals') financeEditor?.reset();
  rememberWorkspaceLocation(options.historyMode ?? 'push');
  return true;
}

function toggleMobileMenu() {
  mobileNavigation ||= createMobileNavigation(document);
  mobileNavigation.toggle();
}

function buildNavClientList() {
  // Clients belong in a bounded selector/directory, not a growing sidebar list.
  syncWorkspaceNavigation();
}

function setFilter(key, val) {
  activeFilters[key] = val;
  updateTasksPageTitle();
  renderTasksPage();
  renderFilterBar();
}

function updateTasksPageTitle() {
  if(activeTaskView!=='all') {
    byId('tasks-page-title').textContent=(activeFilters.client!=='All'?`${getClient(activeFilters.client).name} / `:'')+TASK_VIEWS[activeTaskView];
    return;
  }
  byId('tasks-page-title').textContent =
    activeFilters.client !== 'All'
      ? `${getClient(activeFilters.client).name} Tasks`
      : activeFilters.type !== 'All'
        ? `${activeFilters.type} Tasks`
        : activeFilters.assigned !== 'All'
          ? `${getUser(activeFilters.assigned).name} Tasks`
          : activeFilters.status === 'overdue'
            ? 'Overdue'
            : taskAudience==='mine'?'Assigned to me':'All Tasks';
}

function renderFilterBar() {
  const bar = byId('filter-bar');
  if (!bar) return;
  const activeCount = Object.values(activeFilters).filter((value) => value !== 'All').length;
  byId('mobile-filter-toggle').textContent = activeCount ? `Filters (${activeCount} active)` : 'Filters';
  const count = getTasksPageTasks().length;
  byId('mobile-task-count').textContent = `${count} task${count === 1 ? '' : 's'}`;
  const alphabetical = (items) => [...items].sort((a, b) => a.name.localeCompare(b.name));
  renderTaskFilters(bar, {
    filters: activeFilters,
    groups: [
      { key: 'client', label: 'Brand', options: [
        { value: 'All', label: 'All brands' },
        ...alphabetical(DB.clients).map((client) => ({ value: client.id, label: client.name })),
      ] },
      { key: 'type', label: 'Type', options: [
        { value: 'All', label: 'All types' },
        ...clientTypeOptions().sort((a, b) => a.localeCompare(b)).map((type) => ({ value: type, label: type })),
      ] },
      { key: 'assigned', label: 'Owner', options: [
        { value: 'All', label: 'Everyone' },
        ...alphabetical(DB.users.filter(user=>isStaffRole(user.role))).map((user) => ({ value: user.id, label: user.name+(user.removedAt?' (removed)':'') })),
      ] },
      { key: 'status', label: 'Status', options: [
        { value: 'All', label: 'All statuses' },
        { value: 'overdue', label: 'Overdue' },
        ...['todo', 'progress', 'review', 'blocked', 'done'].map((status) => ({ value: status, label: statusLabel(status) })),
      ] },
    ],
    onChange: setFilter,
    onClear: () => {
      activeFilters = { client: 'All', type: 'All', status: 'All', assigned: 'All' };
      setFilter('client', 'All');
    },
    resultCount: getTasksPageTasks().length,
  });
}

function renderTaskTools(viewKey, targetId) {
  const wrap = byId(targetId);
  if (!wrap) return;
  const sortMode = getTaskViewSort(viewKey);
  const note = sortMode === 'manual'
    ? (viewKey === 'tasks' && getTaskLayout() === 'board' ? 'Cards follow your manual table order.' : 'Drag a task to reorder it, or focus its title and press Alt + ↑ or ↓.')
    : sortMode === 'priority'
      ? 'High-priority tasks rise to the top automatically.'
      : 'The earliest deadlines appear first automatically.';
  wrap.innerHTML = `<div class="table-tools-group"><span class="table-tools-label">Organize By</span><select class="form-control" onchange="setTaskViewSort('${viewKey}', this.value)">${Object.entries(TASK_SORT_LABELS).map(([value, label]) => `<option value="${value}"${sortMode === value ? ' selected' : ''}>${escapeTaskText(label)}</option>`).join('')}</select></div><div class="table-tools-note">${note}</div>`;
}

function quickAddOptions(items, selectedValue = '', emptyLabel = '') {
  const empty = emptyLabel ? `<option value="">${emptyLabel}</option>` : '';
  return empty + items.map((item) => `<option value="${inlineValue(item.id)}"${item.id === selectedValue ? ' selected' : ''}>${escapeTaskText(item.name)}</option>`).join('');
}

function quickAddTaskRow() {
  if (!canQuickAddTask()) return '';
  const clients = isAdmin() || CURRENT_USER?.role === 'manager' ? DB.clients : visibleClients();
  const defaultClientId = activeFilters.client !== 'All' ? activeFilters.client : clients[0]?.id || '';
  const selectedClient = getClient(defaultClientId);
  const typeOptions = clientTypeOptions();
  const assignees = CURRENT_USER?.role === 'team' ? [CURRENT_USER] : internalUsers().filter((user) => user.approved);
  const defaultAssigneeId = CURRENT_USER?.role === 'team' || activeFilters.assigned === 'All' ? CURRENT_USER.id : activeFilters.assigned;
  return `<tr class="quick-add-row">
    <td><span class="quick-add-mark">+</span></td>
    <td><input id="qa-name" class="form-control quick-add-input" placeholder="Task name" aria-label="Task name"><input id="qa-brief" class="form-control quick-add-input quick-add-brief" placeholder="Brief (optional)" aria-label="Task brief"><input id="qa-refs" class="form-control quick-add-input quick-add-brief" placeholder="Reference links (optional)" aria-label="Task reference links" title="Paste https:// links separated by commas"></td>
    <td><select id="qa-client" class="form-control quick-add-input" aria-label="Brand">${quickAddOptions(clients, defaultClientId, 'No brand')}</select></td>
    <td><select id="qa-type" class="form-control quick-add-input" aria-label="Type">${typeOptions.map((type) => `<option value="${escapeTaskText(type)}"${type === (selectedClient?.type || 'Retainer') ? ' selected' : ''}>${escapeTaskText(type)}</option>`).join('')}</select></td>
    <td><select id="qa-assigned" class="form-control quick-add-input" aria-label="Assigned"${CURRENT_USER?.role === 'team' ? ' disabled' : ''}>${quickAddOptions(assignees, defaultAssigneeId)}</select></td>
    <td><input id="qa-due" class="form-control quick-add-input" type="date" value="${todayStr}" aria-label="Due date"></td>
    <td><select id="qa-priority" class="form-control quick-add-input" aria-label="Priority"><option>High</option><option selected>Medium</option><option>Low</option></select></td>
    <td><select id="qa-status" class="form-control quick-add-input" aria-label="Status"><option value="todo" selected>To Do</option><option value="progress">In Progress</option><option value="review">In Review</option><option value="blocked">Blocked</option><option value="done">Done</option></select></td>
    <td><button class="btn btn-primary btn-sm quick-add-save" type="button" onclick="saveQuickTask()">Add</button></td>
  </tr>`;
}

function getTasksPageTasks() {
  let tasks = visibleTasks().filter(task=>matchesTaskView(task,activeTaskView,todayStr) &&
    (taskAudience!=='mine' || taskAssignedTo(task,CURRENT_USER?.id)));
  if (activeFilters.client !== 'All') tasks = tasks.filter((task) => taskMatchesClient(task, activeFilters.client));
  if (activeFilters.type !== 'All') tasks = tasks.filter((task) => task.type === activeFilters.type);
  if (activeFilters.status === 'overdue') tasks = tasks.filter((task) => task.status !== 'done' && daysFrom(task.due) < 0);
  else if (activeFilters.status !== 'All') tasks = tasks.filter((task) => task.status === activeFilters.status);
  if (activeFilters.assigned !== 'All') tasks = tasks.filter((task) => taskAssignedTo(task, activeFilters.assigned));
  return tasks;
}

function getUpcomingWeekTasks() {
  return visibleTasks().filter((task) => {
    const dueOffset = daysFrom(task.due);
    return dueOffset >= 0 && dueOffset <= 7;
  });
}

function getCurrentMonthTasks() {
  return visibleTasks().filter((task) => isSameMonth(task.due));
}

function getMyAssignedTasks() {
  return DB.tasks.filter((task) => taskAssignedTo(task, CURRENT_USER.id) && task.status !== 'done');
}

function getTasksForView(viewKey) {
  if (viewKey === 'tasks') return getTasksPageTasks();
  if (viewKey === 'week') return getUpcomingWeekTasks();
  if (viewKey === 'month') return getCurrentMonthTasks();
  if (viewKey === 'mywork') return getMyAssignedTasks();
  return visibleTasks();
}

function setTaskViewSort(viewKey, sortMode) {
  const prefs = getTaskViewPrefs();
  prefs[viewKey] = normalizeTaskViewSort(sortMode);
  setTaskViewPrefs(prefs);
  renderAll();
}

function enableTaskDragAndDrop(bodyId, viewKey) {
  const body = byId(bodyId);
  if (!body) return;
  attachTaskDragAndDrop(body, {
    enabled: getTaskViewSort(viewKey) === 'manual',
    viewKey,
    onMove: moveTaskToTargetInView,
  });
}

function taskRow(task, cols = 'full', editable = true, options = {}) {
  const isDone = task.status === 'done';
  const primaryClient = getClient(getPrimaryClientId(task));
  const assigneeIds = getAssignedIds(task);
  const user = getUser(assigneeIds[0]);
  const clientNames = getTaskClientNames(task);
  const assigneeNames = getTaskAssigneeNames(task);
  const selecting = options.selecting === true;
  const canManage = editable && !selecting && canManageTask(task);
  const canEditDetails = editable && canEditTaskDetails(task) && canManage;
  const editBtn = canEditDetails ? `<button class="btn btn-ghost btn-sm btn-icon" onclick="editTask('${inlineValue(task.id)}')" title="Edit">✏️</button>` : '';
  const delBtn = editable && !selecting && canDeleteTask(task) ? `<button class="btn btn-danger btn-sm btn-icon" onclick="deleteTask('${inlineValue(task.id)}')" title="Delete">×</button>` : '';
  const selected = selecting && selectedTaskIds.has(task.id);
  const checkbox = selecting
    ? canDeleteTask(task) ? `<input type="checkbox" class="task-selection-checkbox" aria-label="Select ${escapeTaskText(task.name)}" ${selected ? 'checked' : ''} onchange="selectTaskForDeletion('${inlineValue(task.id)}',this.checked)">` : ''
    : `<input type="checkbox" class="ck" aria-label="${isDone ? (task.socialFormat?'Delivered':'Reopen') : 'Complete'} ${escapeTaskText(task.name)}" ${isDone ? 'checked' : ''} ${canManage && !(isDone && task.socialFormat) ? '' : 'disabled'} onchange="toggleDone('${inlineValue(task.id)}')">`;
  const canReorder = Boolean(
    options.viewKey
    && getTaskViewSort(options.viewKey) === 'manual'
    && canManage
    && !(options.lockDoneOrder && isDone),
  );
  const refsHtml = task.refs
    ? task.refs
        .split(',')
        .map((ref) => ref.trim())
        .filter(Boolean)
        .map((ref) => `<a href="${safeUrl(ref)}" target="_blank" rel="noreferrer" class="brief-link" style="font-size:10px;">🔗</a>`)
        .join('')
    : '';
  const statusAction = canManage ? `onclick="cycleStatus('${inlineValue(task.id)}')"` : '';
  const statusReadonly = canManage ? '' : ' readonly';
  const priorityEl =
    cols === 'team'
      ? ''
      : canManage
        ? `<button class="priority-chip ${priorityChipClass(task.priority)}" onclick="cyclePriority('${inlineValue(task.id)}')"><span class="prio ${prioClass(task.priority)}"></span>${escapeTaskText(task.priority)}</button>`
        : `<span class="priority-chip ${priorityChipClass(task.priority)}" disabled><span class="prio ${prioClass(task.priority)}"></span>${escapeTaskText(task.priority)}</span>`;
  const slotMeta = task.slot && task.slot !== 'any' ? `<div class="t-notes">${slotLabel(task.slot)}</div>` : '';

  if (cols === 'team') {
    return `<tr class="${isDone ? 'is-done' : ''}" id="tr-${inlineValue(task.id)}" data-task-id="${inlineValue(task.id)}" draggable="${canReorder}">
      <td><input type="checkbox" class="ck" ${isDone ? 'checked' : ''} onchange="toggleDone('${inlineValue(task.id)}')"></td>
      <td>${taskBriefContent(task)}${slotMeta}</td>
      <td><span style="font-size:11px;color:${safeColor(primaryClient.color)}">${escapeTaskText(clientNames)}</span></td>
      <td><span class="badge ${typeClass(task.type)}">${escapeTaskText(task.type)}</span></td>
      <td>${dueDateEl(task.due)}</td>
      <td><span class="status ${statusClass(task.status)}${statusReadonly}" ${statusAction}>${statusLabel(task.status)}</span></td><td></td>
    </tr>`;
  }

  return `<tr class="${isDone ? 'is-done' : ''}" id="tr-${inlineValue(task.id)}" data-task-id="${inlineValue(task.id)}" draggable="${canReorder}"${selected ? ' data-selected' : ''}>
    <td>${checkbox ? `<label class="task-checkbox-target">${checkbox}</label>` : ''}</td>
    <td>${taskBriefContent(task)}${refsHtml}${slotMeta}</td>
    <td><span style="font-size:12px;color:${safeColor(primaryClient.color)};font-weight:600">${escapeTaskText(clientNames)}</span></td>
    <td><span class="badge ${typeClass(task.type)}">${escapeTaskText(task.type)}</span></td>
    <td><div style="display:flex;align-items:center;gap:6px"><div class="avatar" style="width:22px;height:22px;font-size:9px;background:${safeColor(user.color)}22;color:${safeColor(user.color)}">${escapeTaskText(user.name.charAt(0))}</div><span style="font-size:12px;color:var(--muted)">${escapeTaskText(assigneeNames)}</span></div></td>
    <td>${dueDateEl(task.due)}</td>
    <td>${priorityEl}</td>
    <td><span class="status ${statusClass(task.status)}${statusReadonly}" ${statusAction}>${statusLabel(task.status)}</span></td>
    <td><div class="task-actions">${editBtn}${delBtn}</div></td>
  </tr>`;
}

function fillTable(bodyId, tasks, cols = 'full', options = {}) {
  const body = byId(bodyId);
  if (!body) return;
  const colspan = cols === 'team' ? 7 : 9;
  const quickAdd = options.quickAdd ? quickAddTaskRow() : '';
  const rows = tasks.length ? tasks.map((task) => taskRow(task, cols, true, options)).join('') :
    `<tr class="empty-row"><td colspan="${colspan}">${escapeTaskText(options.emptyMessage || 'No tasks here')}</td></tr>`;
  body.innerHTML = quickAdd + rows;
  const table = body.closest('table');
  table.setAttribute('role', 'table');
  const labels = [...table.querySelectorAll('thead th')].map((heading) => heading.textContent.trim());
  const classes = cols === 'team'
    ? ['task-check-cell','task-title-cell','','','','task-status-cell','task-action-cell']
    : ['task-check-cell','task-title-cell','','','task-owner-cell','','','task-status-cell','task-action-cell'];
  [...body.rows].forEach((row) => {
    row.setAttribute('role', 'row');
    [...row.cells].forEach((cell, index) => {
      cell.setAttribute('role', 'cell');
      if (row.classList.contains('empty-row')) return;
      if (labels[index]) cell.dataset.label = labels[index];
      if (!row.classList.contains('quick-add-row') && classes[index]) cell.classList.add(classes[index]);
    });
  });
}

function updateBadges() {
  const active = visibleTasks().filter((task) => task.status !== 'done');
  byId('nc-all').textContent = active.length;
  visibleClients().forEach((client) => {
    const el = byId(`nc-${inlineValue(client.id)}`);
    if (el) {
      el.textContent = visibleTasks().filter((task) => task.status !== 'done' && taskMatchesClient(task, client.id)).length;
    }
  });
}

const overviewEmpty = {overdue:'No overdue tasks.',week:'No active tasks due through Sunday.',all:'No active tasks.'};
const overviewFilterKey = id => `bb-overview-filter-${id}`;

function readOverviewTaskFilter() {
  const actor=CURRENT_USER?.id;
  if(overviewFilterOwner!==actor){
    overviewFilterOwner=actor;overviewTaskFilter=null;
    if(actor){
      try {
        const saved=localStorage.getItem(overviewFilterKey(actor));
        if(Object.hasOwn(overviewEmpty,saved))overviewTaskFilter=saved;
      } catch { /* The filters still work without browser storage. */ }
    }
  }
  return overviewTaskFilter;
}

function renderOverviewTasks(tasks) {
  const groups=overviewTaskGroups(tasks,todayStr);
  const active=readOverviewTaskFilter() || (groups.overdue.length?'overdue':'week');
  for(const button of byId('page-dashboard').querySelectorAll('[data-overview-filter]')){
    const filter=button.dataset.overviewFilter;
    button.setAttribute('aria-pressed',String(active===filter));
    button.querySelector('.overview-task-count').textContent=groups[filter].length;
  }
  fillTable('dash-tasks',groups[active],'full',{emptyMessage:overviewEmpty[active]});
  const status=byId('overview-task-status'),count=groups[active].length;
  const message=count?`${count} ${count===1?'task':'tasks'} shown.`:overviewEmpty[active];
  if(status.textContent!==message)status.textContent=message;
}

function setOverviewTaskFilter(filter) {
  if(currentPage!=='dashboard' || !CURRENT_USER?.id || !Object.hasOwn(overviewEmpty,filter))return;
  readOverviewTaskFilter();
  overviewTaskFilter=filter;
  try {localStorage.setItem(overviewFilterKey(CURRENT_USER.id),filter);} catch { /* Keep the in-memory choice. */ }
  renderOverviewTasks(visibleTasks());
}

function renderDashboard() {
  const scopedTasks = visibleTasks();
  renderTodayProgress(scopedTasks);
  renderOverviewTasks(scopedTasks);
  const done = scopedTasks.filter((task) => task.status === 'done');
  const pct = scopedTasks.length ? Math.round((done.length / scopedTasks.length) * 100) : 0;

  byId('stats-grid').innerHTML = `
    <div class="stat-card"><div class="stat-label">Completed</div><div class="stat-val" style="color:var(--green)">${done.length}</div><div class="stat-sub">out of ${scopedTasks.length}</div></div>
    <div class="stat-card"><div class="stat-label">Month Progress</div><div class="stat-val">${pct}%</div><div class="stat-bar"><div class="stat-fill" style="width:${pct}%;background:var(--lime)"></div></div></div>`;

  renderTeamUpdates();
}

function renderTodayProgress(tasks) {
  const actor=CURRENT_USER?.id, today=todayStr;
  const key=JSON.stringify([actor,today,plannerRevision]);
  const due=tasks.filter(task=>task.due===today);
  const cached=todayReminderCache?.key===key?todayReminderCache:null;
  const reminders=cached?.rows||[];
  const completed=due.filter(task=>task.status==='done').length + reminders.filter(item=>item.checked).length;
  const total=due.length+reminders.length;
  byId('work-today').innerHTML=`<strong>Today's progress</strong><progress aria-label="Today's task and reminder progress" value="${completed}" max="${total||1}"></progress>
    <small>${completed} done &middot; ${total-completed} remaining${reminders.length?' (tasks and your reminders)':' (tasks)'}</small>`;
  if(!actor || !supabase || cached)return;
  const request={key,rows:[]};todayReminderCache=request;
  void createPlannerRepository(supabase,ensureSession).list(actor,{first:today,last:today,kind:'reminder',mine:true})
    .then(rows=>{if(todayReminderCache===request && CURRENT_USER?.id===actor){
      request.rows=rows;
      if(currentPage==='dashboard')renderTodayProgress(visibleTasks());
    }}).catch(()=>{});
}

function renderTaskReminders(show) {
  const root=byId('task-reminders-view');
  root.hidden=!show;
  if(!show||!supabase)return;
  if(!reminderView) {
    const repo=createPlannerRepository(supabase,ensureSession);
    reminderView=createReminderList({
      root,getContext:()=>({actor:CURRENT_USER?.id,revision:plannerRevision,today:todayStr,
        brandName:id=>id?getClient(id).name:'Personal'}),
      load:actor=>repo.list(actor,{kind:'reminder',mine:true}),
      check:repo.setChecked,
      open:item=>{setTaskLayout('calendar');taskPlanner?.openEntry(item);},
      onChange:()=>{plannerRevision++;},
    });
  }
  void reminderView.refresh();
}

function setTaskAudience(audience) {
  if(!['mine','all'].includes(audience) || currentPage!=='tasks' || taskAudience===audience)return;
  if(getTaskLayout()==='calendar' && taskPlanner && !taskPlanner.canLeave())return;
  taskAudience=audience;resetTaskSelection();
  if(audience==='mine')activeFilters.assigned='All';
  renderTasksPage();renderFilterBar();rememberWorkspaceLocation('push');
}

function getTaskLayout() {
  if (taskLayoutOwner !== CURRENT_USER?.id) {
    taskLayoutOwner = CURRENT_USER?.id;
    taskLayout = 'table';
    try {
      const saved=localStorage.getItem(`bb-task-layout-${taskLayoutOwner}`);
      if (['table','board','calendar'].includes(saved)) taskLayout=saved;
    } catch { /* Keep the in-memory preference when storage is blocked. */ }
  }
  return taskLayout;
}

function setTaskLayout(layout) {
  if (!['table', 'board', 'calendar', 'reminders'].includes(layout)) return;
  if (getTaskLayout()==='calendar' && layout!=='calendar' && taskPlanner && !taskPlanner.canLeave())return;
  if (layout !== 'table') resetTaskSelection();
  taskLayout = layout;
  if(layout!=='reminders') {
    try { localStorage.setItem(`bb-task-layout-${CURRENT_USER?.id}`, layout); } catch { /* Storage may be unavailable in private browsing. */ }
  }
  renderTasksPage();
}

function renderTasksPage() {
  updateTasksPageTitle();
  byId('task-scope').value = activeTaskView;
  syncWorkspaceNavigation();
  const draft = [...document.querySelectorAll('#main-task-body [id^="qa-"]')].map((input) => [input.id, input.value]);
  if (quickTaskDraft.ownerId !== CURRENT_USER?.id) quickTaskDraft = { ownerId: CURRENT_USER?.id, fields: [] };
  else if (draft.length) quickTaskDraft.fields = draft;
  const layout=getTaskLayout(), calendar=layout==='calendar', board=layout==='board', reminders=layout==='reminders';
  byId('tasks-mine').setAttribute('aria-pressed',String(taskAudience==='mine'));
  byId('tasks-everyone').setAttribute('aria-pressed',String(taskAudience==='all'));
  byId('task-audience').hidden=reminders;
  byId('tasks-repeat-settings').hidden=reminders||!canEdit();
  renderTaskReminders(reminders);
  byId('task-table-view').hidden = layout!=='table';
  byId('task-calendar').hidden = !calendar;
  byId('task-board').hidden = !board;
  byId('mobile-board-hint').hidden = !board;
  byId('tasks-add-task').hidden = calendar||reminders;
  byId('task-scope').parentElement.hidden = calendar||reminders;
  for (const id of ['filter-bar','mobile-task-summary','tasks-tools','task-view-note']) byId(id).hidden=calendar||reminders;
  for (const name of ['table','board','calendar','reminders']) byId(`task-view-${name}`).setAttribute('aria-pressed',String(layout===name));
  if(reminders) {
    byId('tasks-page-title').textContent='Reminders';
    return;
  }
  if(calendar) {
    byId('tasks-page-title').textContent='Tasks calendar';
    taskPlanner ||= buildPlanner(byId('task-calendar'));
    taskPlanner.show();
    return;
  }
  renderTaskTools('tasks', 'tasks-tools');
  const tasks = sortTasksForView(getTasksPageTasks(), 'tasks', true);
  const eligible = new Set(tasks.filter(canDeleteTask).map((task) => task.id));
  if (board || !eligible.size) resetTaskSelection();
  for (const id of selectedTaskIds) if (!eligible.has(id)) selectedTaskIds.delete(id);
  fillTable('main-task-body', tasks, 'full', { viewKey: 'tasks', lockDoneOrder: true, quickAdd: !selectingTasks, selecting:selectingTasks });
  quickTaskDraft.fields.forEach(([id, value]) => { if (byId(id)) byId(id).value = value; });
  enableTaskDragAndDrop('main-task-body', 'tasks');
  byId('task-checkbox-heading').setAttribute('aria-label', selectingTasks ? 'Select tasks' : 'Completion');
  renderTaskSelection(eligible.size);
  byId('mobile-quick-add').hidden = selectingTasks || !canQuickAddTask();
  byId('task-view-note').textContent = 'Completed tasks are permanently deleted after 24 hours by the hourly cleanup job.' + (board ? ' Open a person to see their tasks. Drag between statuses within a lane or use Move to.' : '');
  if (board) renderTaskBoard(byId('task-board'), {
    tasks, canMove: canManageTask, isPending: (task) => pendingSaves.has(task.id),
    brands: getTaskClientNames, owners: getTaskAssigneeNames,
    assignees: (task) => getAssignedIds(task).map(id => ({id,name:getUser(id).name})),
    currentAssignee: CURRENT_USER?.id,
    dueLabel: (task) => task.due ? new Date(task.due + 'T00:00:00').toLocaleDateString('en-IN', {day:'numeric',month:'short'}) : 'No due date',
    isOverdue: (task) => task.status !== 'done' && daysFrom(task.due) < 0,
    onMove: moveBoardTask,
  });
}

function toggleMobileQuickAdd() {
  if (!canQuickAddTask()) return;
  const open = byId('task-table-view').classList.toggle('mobile-quick-add-open');
  byId('mobile-quick-add').setAttribute('aria-expanded', String(open));
  byId('mobile-quick-add').textContent = open ? 'Close Quick Add' : 'Quick Add';
  if (open) byId('qa-name')?.focus();
}

function toggleMobileFilters() {
  const open = byId('page-tasks').classList.toggle('mobile-filters-open');
  byId('mobile-filter-toggle').setAttribute('aria-expanded', String(open));
  if (open) byId('filter-bar').querySelector('select')?.focus();
}

async function moveBoardTask(id, status) {
  const task = getTasksPageTasks().find((item) => item.id === id);
  if (!task || !canManageTask(task) || pendingSaves.has(id) || task.status === status || !BOARD_STATUSES.some(([value]) => value === status)) return;
  const label = BOARD_STATUSES.find(([value]) => value === status)[1];
  const saved = await updateTaskField(task, { status }, `Task moved to ${label}`);
  byId('task-board-message').textContent = saved ? `${task.name} moved to ${label}` : `${task.name} was not moved. Please retry or refresh the workspace.`;
}

const deletableVisibleTasks = () => getTasksPageTasks().filter(canDeleteTask);

function resetTaskSelection() {
  selectedTaskIds.clear();
  selectingTasks = false;
}

function setTaskSelectionMode(active) {
  if (deletingTasks || currentPage !== 'tasks' || getTaskLayout() !== 'table') return;
  if (active && !deletableVisibleTasks().length) return;
  resetTaskSelection();
  selectingTasks = active;
  renderTasksPage();
  const button = byId(active ? 'select-all-tasks' : 'start-task-selection');
  (button.hidden ? byId('task-view-table') : button).focus({preventScroll:true});
}

function renderTaskSelection(eligibleCount = deletableVisibleTasks().length) {
  const start = byId('start-task-selection');
  start.hidden = selectingTasks || !eligibleCount || getTaskLayout() !== 'table';
  start.disabled = Boolean(deletingTasks);
  byId('task-selection-tools').hidden = !selectingTasks;
  if (!selectingTasks) return;

  const count = selectedTaskIds.size;
  const announcement = byId('task-selection-count');
  if (announcement.textContent !== `${count} selected`) announcement.textContent = `${count} selected`;
  const all = byId('select-all-tasks');
  all.textContent = count === eligibleCount ? 'Clear selection' : 'Select all visible';
  all.disabled = Boolean(deletingTasks);
  byId('cancel-task-selection').disabled = Boolean(deletingTasks);
  const remove = byId('delete-selected-tasks');
  remove.disabled = !count || Boolean(deletingTasks);
  remove.textContent = deletingTasks ? 'Deleting...' : 'Delete selected';

  byId('main-task-body').querySelectorAll('.task-selection-checkbox').forEach(input=>{
    const row = input.closest('tr');
    input.checked = selectedTaskIds.has(row.dataset.taskId);
    input.disabled = Boolean(deletingTasks);
    row.toggleAttribute('data-selected',input.checked);
  });
}

function selectTaskForDeletion(id, selected) {
  if (!selectingTasks || deletingTasks || !deletableVisibleTasks().some(task=>task.id===id)) return;
  if (selected) selectedTaskIds.add(id);
  else selectedTaskIds.delete(id);
  renderTaskSelection();
}

function toggleSelectAllTasks() {
  if (!selectingTasks || deletingTasks) return;
  const eligible = deletableVisibleTasks();
  const allSelected = eligible.length === selectedTaskIds.size;
  selectedTaskIds.clear();
  if (!allSelected) eligible.forEach(task=>selectedTaskIds.add(task.id));
  renderTaskSelection(eligible.length);
}

async function deleteSelectedTasks() {
  if (!selectingTasks || deletingTasks) return;
  const ids = deletableVisibleTasks().map(task=>task.id).filter(id=>selectedTaskIds.has(id));
  if (!ids.length || !confirm(`Permanently delete ${ids.length} selected ${ids.length === 1 ? 'task' : 'tasks'}?`)) return;
  const actor = CURRENT_USER.id, epoch = authEpoch;
  const sameAccount = () => CURRENT_USER?.id === actor && authEpoch === epoch;
  const operation = {};
  deletingTasks = operation;
  renderTaskSelection();
  let deletedCount = 0;
  try {
    const session = await ensureSession();
    if (!sameAccount() || session.user.id!==actor) return;
    const { data, error } = await supabase.from('tasks').delete().in('id', ids).select('id');
    if (!sameAccount()) return;
    if (error) throw error;
    const deleted = new Set(data.map(task=>task.id));
    deletedCount = deleted.size;
    if (deletedCount === ids.length) resetTaskSelection();
    else deleted.forEach(id=>selectedTaskIds.delete(id));
    DB.tasks = DB.tasks.filter(task=>!deleted.has(task.id));
    renderAll();
    await loadWorkspace();
    if (!sameAccount()) return;
    renderAll();
    if (deletedCount !== ids.length) showToast(`${deletedCount} of ${ids.length} tasks deleted. Some tasks were no longer available to delete.`, 'error');
    else showToast(`${deletedCount} ${deletedCount === 1 ? 'task' : 'tasks'} deleted`, 'success');
  } catch (error) {
    if (sameAccount()) showToast(deletedCount ? `${deletedCount} of ${ids.length} tasks deleted. Refresh to check the current list.`
      : error.message || 'Unable to delete selected tasks', 'error');
  } finally {
    if (deletingTasks === operation) {
      deletingTasks = null;
      if (sameAccount()) renderTaskSelection();
    }
  }
}

function renderWeek() {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const start = new Date(TODAY);
  start.setDate(TODAY.getDate() - TODAY.getDay());
  const scopedTasks = visibleTasks();
  let html = '';
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const ds = localDate(d);
    const isToday = ds === todayStr;
    const dayTasks = scopedTasks.filter((task) => task.due === ds && task.status !== 'done');
    html += `<div class="day-col"><div class="day-head ${isToday ? 'is-today' : ''}"><div class="day-name">${days[d.getDay()]}</div><div class="day-num">${d.getDate()}</div></div>
    ${dayTasks.map((task) => `<div class="day-task"><div class="dt-name">${escapeTaskText(task.name)}</div><div class="dt-client">${escapeTaskText(getTaskClientNames(task))}</div></div>`).join('') || '<div style="padding:14px;text-align:center;color:var(--border2);font-size:20px">·</div>'}
    </div>`;
  }
  byId('week-grid').innerHTML = html;
  renderTaskTools('week', 'week-tools');
  const weekTasks = sortTasksForView(getUpcomingWeekTasks(), 'week', true);
  fillTable('week-task-body', weekTasks, 'full', { viewKey: 'week', lockDoneOrder: true });
  enableTaskDragAndDrop('week-task-body', 'week');
}

function renderMonth() {
  refreshToday();
  byId('month-page-title').textContent = `This Month · ${monthLabel()}`;
  renderTaskTools('month', 'month-tools');
  const monthTasks = sortTasksForView(getCurrentMonthTasks(), 'month', true);
  fillTable('month-task-body', monthTasks, 'full', { viewKey: 'month', lockDoneOrder: true });
  enableTaskDragAndDrop('month-task-body', 'month');
}

function renderMonthly() {
  refreshToday();
  const month=checklistMonth||TODAY;
  byId('monthly-checklist-title').textContent = `Monthly Checklist · ${monthLabel(month)}`;
  let html = '';
  for (const [group, items] of Object.entries(DB.checklistDef)) {
    let done = 0;
    const rows = items.map((item, index) => {
      const key = checklistKey(group,index,month);
      const checked = DB.checklist[key] || false;
      if (checked) done += 1;
      return `<div class="cl-item ${checked ? 'checked' : ''}" id="cli-${inlineValue(group)}-${index}">
        <input type="checkbox" class="ck" ${checked ? 'checked' : ''} onchange="toggleChecklist('${inlineValue(group)}',${index})">
        <div class="ci-text"><div class="ci-title">${escapeTaskText(item.label)}</div><div class="ci-meta">Due ${escapeTaskText(item.day)}${['st', 'nd', 'rd'][item.day - 1] || 'th'} · ${fmtDate(monthDate(item.day,month))}</div></div>
      </div>`;
    }).join('');
    const pct = items.length ? Math.round((done / items.length) * 100) : 0;
    html += `<div class="cl-card"><div class="cl-head"><span style="width:8px;height:8px;border-radius:50%;background:var(--lime);display:inline-block"></span><span class="cl-head-title">${escapeTaskText(group)}</span><span class="cl-progress-text">${done}/${items.length}</span></div><div class="cl-progress-bar"><div class="cl-progress-fill" style="width:${pct}%;background:var(--lime)"></div></div>${rows}</div>`;
  }
  byId('checklist-grid').innerHTML = html;
}

async function toggleChecklist(group, idx) {
  const key = checklistKey(group,idx);
  const checked = !DB.checklist[key];
  try {
    await rpc('set_checklist_item', { p_key: key, p_checked: checked });
    DB.checklist[key] = checked;
    renderMonthly();
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to update checklist', 'error');
  }
}

function renderGoals() {
  byId('goals-grid').innerHTML = DB.goals.map((goal) => {
    const editBtn = isAdmin() && !goal.autoType ? `<button class="goal-edit-btn" onclick="editGoal('${inlineValue(goal.id)}')">✏️</button>` : '';
    const delBtn = isAdmin() && !goal.autoType ? `<button class="goal-edit-btn" style="right:44px" onclick="deleteGoal('${inlineValue(goal.id)}')">×</button>` : '';
    const metrics = (goal.metrics || []).map((metric, idx) => {
      const pct = metric.target > 0 ? Math.min(100, Math.round((metric.current / metric.target) * 100)) : 0;
      const controls = isAdmin() && !goal.autoType
        ? `<div style="display:flex;gap:6px;margin-left:10px"><button class="btn btn-ghost btn-sm btn-icon" onclick="adjustGoalMetric('${inlineValue(goal.id)}',${idx},-1)">−</button><button class="btn btn-ghost btn-sm btn-icon" onclick="adjustGoalMetric('${inlineValue(goal.id)}',${idx},1)">+</button></div>`
        : '';
      return `<div class="goal-metric"><span class="gm-label">${escapeTaskText(metric.label)}</span><div class="gm-bar"><div class="gm-fill" style="width:${pct}%;background:${safeColor(goal.color)}"></div></div><span class="gm-pct">${pct}%</span>${controls}</div><div class="month-task-meta" style="margin:-2px 0 10px 100px">${formatMetricValue(metric, metric.current)} / ${formatMetricValue(metric, metric.target)}</div>`;
    }).join('');
    return `<div class="goal-card">${editBtn}${delBtn}<div class="goal-title">${escapeTaskText(goal.title)}</div><div class="goal-desc">${escapeTaskText(goal.desc)}</div>${metrics}</div>`;
  }).join('');
}

async function saveCalUrl() {
  if (!CURRENT_USER) return;
  try {
    const calendarUrl = byId('cal-url-input').value.trim();
    if (calendarUrl && safeUrl(calendarUrl,true)==='#') throw new Error('Enter a valid Google Calendar embed URL.');
    await ensureSession();
    const { error } = await supabase.from('profiles').update({ calendar_url: calendarUrl }).eq('id', CURRENT_USER.id);
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    CURRENT_USER.calendarUrl = calendarUrl;
    const user = DB.users.find((entry) => entry.id === CURRENT_USER.id);
    if (user) user.calendarUrl = calendarUrl;
    renderCalendar();
    showToast('Calendar URL saved', 'success');
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to save calendar URL', 'error');
  }
}

function renderCalendar() {
  const url = CURRENT_USER?.calendarUrl || '';
  const wrap = byId('cal-wrap');
  if (CURRENT_USER) byId('cal-url-input').value = CURRENT_USER.calendarUrl || '';
  if (url) {
    const src = url.includes('?') ? `${url}&bgcolor=%230a0a0b` : `${url}?bgcolor=%230a0a0b`;
    wrap.innerHTML = `<iframe class="cal-frame" src="${safeUrl(src, true)}" style="height:600px;width:100%;border:none"></iframe>`;
    return;
  }
  wrap.innerHTML = `<div class="cal-head"><span style="font-size:13px;color:var(--muted)">📅 Google Calendar will appear here once you add your embed URL above.</span></div>`;
}

function renderClients() {
  const clients = visibleClients();
  const filter = byId('client-directory-filter');
  const selected = clients.some(client => client.id === filter.value) ? filter.value : '';
  filter.innerHTML = '<option value="">All clients</option>' + clients.map(client =>
    `<option value="${escapeTaskText(client.id)}">${escapeTaskText(client.name)}</option>`).join('');
  filter.value = selected;
  byId('client-directory-tools').hidden = !clients.length;
  byId('client-directory-empty').hidden = Boolean(clients.length);
  byId('client-directory-count').textContent = selected ? `1 of ${clients.length} clients` : `${clients.length} ${clients.length === 1 ? 'client' : 'clients'}`;
  if (!clients.length) {
    byId('client-directory-empty-title').textContent = isAdmin() ? 'No clients to display' : 'No clients assigned to you';
    byId('client-directory-empty-hint').textContent = isAdmin()
      ? 'Refresh if you expected to see existing clients. To start a new client workspace, use Add Client.'
      : 'Refresh if you recently received access, or ask an admin to assign you to a client.';
  }
  byId('clients-grid').innerHTML = clients.map((client, index) => {
    if (selected && client.id !== selected) return '';
    const taskCount = visibleTasks().filter((task) => taskMatchesClient(task, client.id) && task.status !== 'done').length;
    const editBtn = canEdit() ? `<button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();editClient('${inlineValue(client.id)}')">Edit</button>` : '';
    const addTaskBtn = canCreateTask() ? `<button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();openTaskModal('${inlineValue(client.id)}')">+ Task</button>` : '';
    const moveUpBtn = canEdit() ? `<button class="btn btn-ghost btn-sm btn-icon" onclick="event.stopPropagation();moveClient('${inlineValue(client.id)}',-1)" ${index === 0 ? 'disabled' : ''}>↑</button>` : '';
    const moveDownBtn = canEdit() ? `<button class="btn btn-ghost btn-sm btn-icon" onclick="event.stopPropagation();moveClient('${inlineValue(client.id)}',1)" ${index === clients.length - 1 ? 'disabled' : ''}>↓</button>` : '';
    return `<div class="client-card">
      <div class="client-card-head">
        <div class="client-color-bar" style="background:${safeColor(client.color)}"></div>
        <div class="client-info"><button class="client-name" type="button" onclick="showPage('studio',{clientId:'${inlineValue(client.id)}'})">${escapeTaskText(client.name)}</button><div class="client-type-badge">${escapeTaskText(client.type)} · ${escapeTaskText(client.category || client.industry || '—')}</div></div>
        <div class="client-card-actions">${moveUpBtn}${moveDownBtn}${addTaskBtn}${editBtn}</div>
      </div>
      <div class="client-card-body">
        <button class="btn btn-ghost btn-sm" type="button" onclick="showPage('studio',{clientId:'${inlineValue(client.id)}',studio:{view:'schedule'}})">Work schedule</button>
        <button class="btn btn-ghost btn-sm" type="button" onclick="showPage('client-ideas',{clientId:'${inlineValue(client.id)}'})">Idea Station</button>
        ${client.brief ? `<div class="client-detail-row"><span class="client-detail-label">Brief</span><span class="client-detail-val" style="font-size:12px;color:var(--muted)">${escapeTaskText(client.brief.substring(0, 80))}${client.brief.length > 80 ? '…' : ''}</span></div>` : ''}
        ${!isProjectType(client.type, client.billingModel) ? `<div class="client-detail-row"><span class="client-detail-label">Strategy due</span><span class="client-detail-val">Day ${client.stratDay || '—'} of month</span></div>` : ''}
        ${client.projectStartDate || client.projectEndDate ? `<div class="client-detail-row"><span class="client-detail-label">Timeline</span><span class="client-detail-val">${client.projectStartDate ? fmtDate(client.projectStartDate) : '—'} to ${client.projectEndDate ? fmtDate(client.projectEndDate) : '—'}</span></div>` : ''}
        ${client.timeline?.length ? `<div class="client-detail-row"><span class="client-detail-label">Milestones</span><span class="client-detail-val">${client.timeline.length}</span></div>` : ''}
        ${client.contact ? `<div class="client-detail-row"><span class="client-detail-label">Contact</span><span class="client-detail-val">${escapeTaskText(client.contact)}</span></div>` : ''}
        ${client.drive ? `<div class="client-detail-row"><span class="client-detail-label">Drive</span><span class="client-detail-val"><a href="${safeUrl(client.drive)}" target="_blank" rel="noreferrer" class="brief-link">Open folder 🔗</a></span></div>` : ''}
        <div class="client-detail-row"><span class="client-detail-label">Open tasks</span><span class="client-detail-val" style="color:var(--lime)">${taskCount}</span></div>
      </div>
    </div>`;
  }).join('');
}

function renderTeam() {
  peopleDirectory ||= createPeopleDirectory({root:byId('users-grid'),
    getContext:()=>({userId:CURRENT_USER?.id,users:DB.users,isAdmin:isAdmin()}),onEdit:editUser,onRemove:removePerson});
  peopleDirectory.show();
}

async function removePerson(id) {
  if(!isAdmin()||id===CURRENT_USER.id||pendingSaves.has('remove-account'))return;
  const person=DB.users.find(user=>user.id===id);if(!person||!isStaffRole(person.role)||person.removedAt)return;
  const retention=person.loginRetentionEnabled?'Their login will be permanently deleted after 30 days unless you restore access before then.':'Their login account will not be permanently deleted.';
  if(!confirm(`Remove access for ${person.name}? They will no longer be able to use the workspace. Existing tasks and history stay; reassign open tasks separately. ${retention}`))return;
  const actor=CURRENT_USER.id,epoch=authEpoch;let committed=false;
  pendingSaves.add('remove-account');
  try {
    const saved=await removeWorkspaceAccount(supabase,ensureSession,person,actor);committed=true;
    if(epoch!==authEpoch||CURRENT_USER?.id!==actor)return;
    Object.assign(person,{approved:false,removedAt:saved.removed_at,emailReminders:false,clients:[],updatedAt:saved.updated_at});
    renderTeam();await loadWorkspace();
    if(epoch!==authEpoch||CURRENT_USER?.id!==actor)return;
    renderAll();showToast('Access removed. Existing work was kept.','success');
  } catch(error) {
    if(epoch!==authEpoch||CURRENT_USER?.id!==actor)return;
    showToast(committed?'Access removed. Refresh to see the updated directory.':error.message,committed?'success':'error');
  } finally {pendingSaves.delete('remove-account');}
}

function renderRecurring() {
  byId('recurring-list').innerHTML = DB.recurring.map((item) => {
    const client = getClient(item.clientIds?.[0]);
    const delBtn = canEdit() ? `<button class="btn btn-danger btn-sm" onclick="deleteRecurring('${inlineValue(item.id)}')">× Remove</button>` : '';
    const editBtn = canEdit() ? `<button class="btn btn-ghost btn-sm" onclick="editRecurring('${inlineValue(item.id)}')">Edit</button>` : '';
    return `<div class="template-card">
      <div class="template-head" onclick="this.classList.toggle('expanded');this.nextElementSibling.classList.toggle('open')">
        <span style="width:8px;height:8px;border-radius:50%;background:${safeColor(client.color)};display:inline-block"></span>
        <span style="font-weight:600;font-size:13px">${escapeTaskText(item.name)}</span>
        <span class="badge ${typeClass(item.type)}" style="margin-left:8px">${escapeTaskText(item.type)}</span>
        <span style="font-size:12px;color:var(--muted);margin-left:8px">→ ${escapeTaskText(getTaskClientNames(item))} · ${taskRepeatLabel(item) || 'Monthly'} · ${fmtDate(item.anchorDate || item.due)}</span>
        <span style="margin-left:auto;font-size:12px;color:var(--muted)">Assigned: ${escapeTaskText(getTaskAssigneeNames(item))}</span>
        <span class="expand-icon">▾</span>
      </div>
      <div class="template-body">
        <div style="padding:12px 16px;display:flex;align-items:center;gap:12px;border-top:1px solid var(--border)">
          <span style="font-size:12px;color:var(--muted)">Priority: <strong>${escapeTaskText(item.priority)}</strong></span>
          <span style="font-size:12px;color:var(--muted)">Slot: ${slotLabel(item.slot)}</span>
          ${item.reminders?.length ? `<span style="font-size:12px;color:var(--muted)">Reminders: ${item.reminders.map((entry) => `${entry.daysBefore}d @ ${entry.time}`).join(', ')}</span>` : ''}
          ${item.brief ? `<span style="font-size:12px;color:var(--muted)">Brief: ${escapeTaskText(item.brief)}</span>` : ''}
          <div class="template-actions">${editBtn}${delBtn}</div>
        </div>
      </div>
    </div>`;
  }).join('') || '<div style="text-align:center;color:var(--muted);padding:32px">No recurring templates yet</div>';
}

function renderSettings() {
  if (CURRENT_USER) {
    byId('account-email').textContent = CURRENT_USER.email || '—';
    byId('account-username').textContent = CURRENT_USER.username || '—';
    byId('account-role').textContent = CURRENT_USER.role || 'team';
  }
  byId('security-note').textContent = isAdmin()
    ? 'Admins can view team accounts and assign work, but raw passwords are never exposed.'
    : 'Passwords are stored by Supabase Auth and are never visible inside the dashboard.';

  const adminOnlyBlocks = document.querySelectorAll('[data-admin-only="true"]');
  adminOnlyBlocks.forEach((block) => {
    block.style.display = isAdmin() ? '' : 'none';
  });
}

function persistFocusTimer() {
  if (!timerOwnerId) return;
  try {
    localStorage.setItem(`bingeberry-timer-${timerOwnerId}`, JSON.stringify({ ...focusTimerState, intervalId: null }));
  } catch (error) { console.warn('Timer storage unavailable', error); }
}

function restoreFocusTimer() {
  if (timerOwnerId === CURRENT_USER.id) return;
  stopFocusInterval();
  timerOwnerId = CURRENT_USER.id;
  try {
    focusTimerState = restoreTimer(JSON.parse(localStorage.getItem(`bingeberry-timer-${timerOwnerId}`)))
      || {mode:'focus',running:false,endsAt:0,remainingMs:focusTimerDuration('focus'),intervalId:null};
  } catch { focusTimerState = {mode:'focus',running:false,endsAt:0,remainingMs:focusTimerDuration('focus'),intervalId:null}; }
  if (focusTimerState.running) {
    tickFocusTimer();
    if (focusTimerState.running) focusTimerState.intervalId = setInterval(tickFocusTimer,1000);
  }
}

function renderMyWork() {
  const myTasks = sortTasksForView(getMyAssignedTasks(), 'mywork');
  fillTable('mywork-body', myTasks, 'team', { viewKey: 'mywork' });
  enableTaskDragAndDrop('mywork-body', 'mywork');

  const myClients = CURRENT_USER.clients.map((clientId) => DB.clients.find((client) => client.id === clientId)).filter(Boolean);
  byId('brief-grid').innerHTML = myClients.map((client) => `
    <div class="brief-card">
      <div class="brief-head">
        <span class="brief-client-dot" style="background:${safeColor(client.color)}"></span>
        <span class="brief-client-name">${escapeTaskText(client.name)}</span>
        <span class="brief-type">${escapeTaskText(client.type)}</span>
      </div>
      <div class="brief-body">
        ${client.brief ? `<div class="brief-section"><div class="brief-section-label">Objective</div><div class="brief-section-text">${escapeTaskText(client.brief)}</div></div>` : ''}
        ${client.guidelines ? `<div class="brief-section"><div class="brief-section-label">Values & Guidelines</div><div class="brief-section-text">${escapeTaskText(client.guidelines)}</div></div>` : ''}
        ${client.drive ? `<div class="brief-section"><div class="brief-section-label">References</div><a href="${safeUrl(client.drive)}" target="_blank" rel="noreferrer" class="brief-link">Open Drive Folder 🔗</a></div>` : ''}
        <div class="brief-section"><div class="brief-section-label">Strategy due</div><div class="brief-section-text">Day ${client.stratDay} of every month</div></div>
      </div>
    </div>`).join('') || '<div style="color:var(--muted);font-size:13px">No clients assigned to you yet.</div>';
}

function renderTeamUpdates() {
  const block = byId('team-updates-block');
  const grid = byId('team-updates-grid');
  if (!block || !grid) return;
  if (!isAdmin()) {
    block.style.display = 'none';
    return;
  }

  block.style.display = '';
  const teamUsers = internalUsers().filter((user) => user.role !== 'admin');
  grid.innerHTML = teamUsers.map((user) => {
    const tasks = visibleTasks().filter((task) => taskAssignedTo(task, user.id)).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    const open = tasks.filter((task) => task.status !== 'done').length;
    const review = tasks.filter((task) => task.status === 'review').length;
    const done = tasks.filter((task) => task.status === 'done').length;
    const updates = tasks.slice(0, 3).map((task) => `<div class="team-update-item"><div class="team-update-item-title">${escapeTaskText(task.name)}</div><div class="team-update-item-meta">${statusLabel(task.status)} · ${fmtDateTime(task.updatedAt)} · ${escapeTaskText(getTaskClientNames(task))}</div></div>`).join('') || '<div class="team-update-item"><div class="team-update-item-title">No task updates yet</div></div>';
    return `<div class="team-update-card">
      <div class="team-update-head">
        <div class="avatar" style="background:${safeColor(user.color)}22;color:${safeColor(user.color)}">${escapeTaskText(user.name.charAt(0).toUpperCase())}</div>
        <div>
          <div style="font-weight:600">${escapeTaskText(user.name)}</div>
          <div class="month-task-meta">Latest progress across assigned tasks</div>
        </div>
      </div>
      <div class="team-update-stats">
        <div class="mini-stat"><strong>${open}</strong><span>Open</span></div>
        <div class="mini-stat"><strong>${review}</strong><span>Review</span></div>
        <div class="mini-stat"><strong>${done}</strong><span>Done</span></div>
      </div>
      <div class="team-update-list">${updates}</div>
      <button class="btn btn-ghost btn-sm" onclick="showPage('tasks');setFilter('assigned','${inlineValue(user.id)}')">Open ${escapeTaskText(user.name)}'s Tasks</button>
    </div>`;
  }).join('');
}

function renderAll() {
  if(!isInternalUser())return;
  byId('nav-goals-item').hidden = !canViewGoals();
  if (!canViewGoals()) {
    byId('goals-grid').replaceChildren();
    financeEditor?.reset();
    if (currentPage==='goals') return showPage(defaultWorkspacePage(),{historyMode:'replace'});
  }
  syncWorkspaceNavigation();
  if (taskDetails?.taskId) taskDetails.reconcile(taskDetailContext(DB.tasks.find((task) => task.id === taskDetails.taskId)));
  updateBadges();
  renderFilterBar();
  if (currentPage === 'dashboard') renderDashboard();
  if (currentPage === 'tasks') renderTasksPage();
  if (currentPage === 'week') renderWeek();
  if (currentPage === 'month') renderMonth();
  if (currentPage === 'monthly') renderMonthly();
  if (currentPage === 'goals' && canViewGoals()) renderGoals();
  if (currentPage === 'guidelines') renderGuidelines();
  if (currentPage === 'focus') renderFocusTimer();
  if (currentPage === 'calendar') renderCalendar();
  if (currentPage === 'clients') renderClients();
  if (currentPage === 'client-ideas') getClientIdeas().show();
  if (currentPage === 'studio') getStudio().show();
  if (currentPage === 'team') renderTeam();
  if (currentPage === 'recurring') renderRecurring();
  if (currentPage === 'settings') renderSettings();
  if (currentPage === 'mywork') renderMyWork();
  applyFocusFullscreenState();
  renderFloatingFocusTimer();
}

function renderCheckboxList(containerId, items, selectedIds = [], disabled = false) {
  const container = byId(containerId);
  if (!container) return;
  const selected = new Set(normalizeIdList(selectedIds));
  container.innerHTML = items.map((item) => `<label style="display:flex;align-items:center;gap:8px;font-size:13px"><input type="checkbox" class="ck" value="${inlineValue(item.id)}" ${selected.has(item.id) ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${escapeTaskText(item.label)}</label>`).join('');
}

function getCheckedValues(containerId) {
  return [...document.querySelectorAll(`#${containerId} input:checked`)].map((input) => input.value);
}

function addReminderRow(value = { daysBefore: 1, time: DEFAULT_REMINDER_TIME }, containerId = 'task-reminders-list') {
  const container = byId(containerId);
  if (!container) return;
  const rowId = `reminder-row-${taskReminderCount}`;
  const div = document.createElement('div');
  div.className = 'form-row';
  div.id = rowId;
  div.innerHTML = `<div class="form-group"><label class="form-label">Days Before</label><input class="form-control reminder-days" type="number" min="0" value="${value.daysBefore ?? 1}"></div><div class="form-group"><label class="form-label">Time</label><div style="display:flex;gap:8px"><input class="form-control reminder-time" type="time" value="${value.time || DEFAULT_REMINDER_TIME}" style="flex:1"><button class="btn btn-danger btn-sm btn-icon" type="button" onclick="document.getElementById('${rowId}').remove()">×</button></div></div>`;
  container.appendChild(div);
  taskReminderCount += 1;
}

function collectReminderRows(containerId = 'task-reminders-list') {
  return normalizeReminderList([...document.querySelectorAll(`#${containerId} .form-row`)].map((row) => ({
    daysBefore: row.querySelector('.reminder-days')?.value,
    time: row.querySelector('.reminder-time')?.value || DEFAULT_REMINDER_TIME,
  })));
}

function addTimelineRow(item = {}) {
  const container = byId('client-timeline-list');
  if (!container) return;
  const timeline = normalizeTimelineItem(item);
  const rowId = `timeline-row-${clientTimelineCount}`;
  const div = document.createElement('div');
  div.className = 'card card-sm';
  div.id = rowId;
  div.dataset.timelineId = timeline.id;
  div.innerHTML = `<div class="form-row"><div class="form-group"><label class="form-label">Milestone</label><input class="form-control tl-title" value="${escapeTaskText(timeline.title)}"></div><div class="form-group"><label class="form-label">Date</label><input class="form-control tl-date" type="date" value="${escapeTaskText(timeline.date)}"></div></div><div class="form-group"><label class="form-label">Brief</label><textarea class="form-control tl-brief">${escapeTaskText(timeline.brief || '')}</textarea></div><div class="form-group"><label class="form-label">Assignees</label><div class="tl-assignees" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"></div></div><div style="display:flex;justify-content:flex-end"><button class="btn btn-danger btn-sm" type="button" onclick="document.getElementById('${rowId}').remove()">Remove milestone</button></div>`;
  container.appendChild(div);
  const assigneeWrap = div.querySelector('.tl-assignees');
  assigneeWrap.innerHTML = assigneeOptions(timeline.assignedIds).map((user) => `<label style="display:flex;align-items:center;gap:8px;font-size:13px"><input type="checkbox" class="ck" value="${inlineValue(user.id)}" ${timeline.assignedIds.includes(user.id) ? 'checked' : ''}> ${escapeTaskText(user.label)}</label>`).join('');
  clientTimelineCount += 1;
}

function collectTimelineRows() {
  return [...document.querySelectorAll('#client-timeline-list > .card')].map((row) => ({
    id: row.dataset.timelineId || newId('tl'),
    title: row.querySelector('.tl-title')?.value.trim(),
    date: row.querySelector('.tl-date')?.value || todayStr,
    brief: row.querySelector('.tl-brief')?.value.trim() || '',
    assignedIds: [...row.querySelectorAll('.tl-assignees input:checked')].map((input) => input.value),
  })).filter((item) => item.title);
}

function updateClientFormVisibility() {
  const type = byId('c-type').value;
  const project = isProjectType(type, byId('c-billing-model')?.value || '');
  const projectFields = byId('client-project-fields');
  if (projectFields) projectFields.style.display = project ? '' : 'none';
}

function populateTaskModal({clientIds=[],assignedIds=[],lockedBrand=false,chosenColor=''}={}) {
  const clients = isAdmin() || CURRENT_USER?.role === 'manager' ? DB.clients : visibleClients();
  const team=CURRENT_USER.role==='team';
  taskBrandPicker=mountTaskPicker(byId('t-client-list'),{
    label:'Brands',noun:'brands',selected:clientIds,locked:lockedBrand,
    options:clients.map(client=>({id:client.id,label:client.name})),
    empty:team?'No brands assigned. You can save a personal task, or ask a workspace admin for brand access.':'No brands yet. Leave this task personal.',
  });
  taskAssigneePicker=mountTaskPicker(byId('t-assigned-list'),{
    label:'Assignees',noun:'people',selected:team?[CURRENT_USER.id]:assignedIds,locked:team,
    options:team?[{id:CURRENT_USER.id,label:'You'}]:assigneeOptions(assignedIds),
  });
  byId('t-self-assignment').hidden=!team;
  byId('t-status').disabled=team;
  byId('t-repeat-type').closest('.form-group').hidden=team;
  renderTaskColors(byId('t-color-options'),chosenColor);
  byId('task-reminders-list').innerHTML = '';
  taskReminderCount = 0;
  addReminderRow();
}

function openModal(id) {
  mobileNavigation?.close(false);
  byId(id).classList.add('open');
}

function closeModal(id) {
  byId(id).classList.remove('open');
}

function setupTaskGuestFields(id) {
  const root=byId('t-guests'),brands=byId('t-client-list'),actor=CURRENT_USER?.id;
  taskGuestSettings=null;
  const syncContacts=()=>{
    const selected=taskBrandPicker.values;
    const brand=selected.length===1?visibleClients().find(client=>client.id===selected[0]):null;
    showGuestContacts(root.firstElementChild,brand,Boolean(brand&&canManageClient(brand.id)));
  };
  function paint(settings) {
    root.innerHTML=guestFields(settings||undefined);
    root.dataset.state='ready';
    syncContacts();
  }
  brands.onchange=syncContacts;
  root.onclick=event=>{
    if(event.target.closest('[data-use-guest-contact]'))addSavedGuest(root.firstElementChild);
  };
  if(!id||!supabase){paint();return;}
  root.dataset.state='loading';
  root.innerHTML='<p class="planner-context" role="status">Loading guest email settings...</p>';
  const pending=root.firstElementChild;
  brands.onchange=()=>{if(root.dataset.state==='ready')syncContacts();};
  void getWorkGuests(supabase,'task',id).then(settings=>{
    if(root.firstElementChild!==pending||!root.isConnected||CURRENT_USER?.id!==actor)return;
    taskGuestSettings=settings;
    paint(settings);
  }).catch(()=>{
    if(root.firstElementChild!==pending||!root.isConnected||CURRENT_USER?.id!==actor)return;
    root.dataset.state='unavailable';
    root.innerHTML='<p class="planner-context">Could not load guest settings. You can save the task without changing its recipients, or reopen it to try again.</p>';
  });
}

function openTaskModal(selectedClientId = '', {calendarDate,socialFormat=''} = {}) {
  refreshToday();
  newTaskId = crypto.randomUUID();
  taskEditVersion = null;
  if (!canCreateTask()) {
    showToast('Sign in to create tasks.', 'error');
    return;
  }
  const brand=selectedClientId||(!calendarDate&&activeFilters.client!=='All'?activeFilters.client:'');
  populateTaskModal({clientIds:brand?[brand]:[],assignedIds:calendarDate?[CURRENT_USER.id]:[],lockedBrand:Boolean(socialFormat)});
  byId('edit-task-id').value = '';
  byId('task-modal-title').textContent = 'Add Task';
  byId('t-name').value = '';
  byId('t-brief').value = '';
  byId('t-start').value = '';
  byId('t-due').value = calendarDate || todayStr;
  byId('t-priority').value = 'Medium';
  byId('t-type').value = taskBrandPicker.values.length ? getClient(taskBrandPicker.values[0]).type || 'Personal' : 'Personal';
  byId('t-slot').value = 'any';
  byId('t-status').value = 'todo';
  byId('t-refs').value = '';
  byId('t-repeat-type').value = 'none';
  setSocialTaskForm(socialFormat);
  setupTaskGuestFields();
  openModal('task-modal');
}

function setSocialTaskForm(format) {
  taskSocialFormat=Object.hasOwn(FEED_FORMATS,format)?format:'';
  const brief=Boolean(taskSocialFormat);
  const hint=byId('t-social-hint');
  hint.hidden=!brief;
  hint.textContent=brief?`${FEED_FORMATS[taskSocialFormat]} brief. Complete it from Work to submit the cover and Drive link.`:'';
  byId('t-repeat-type').disabled=brief;
  byId('t-status').querySelector('[value="done"]').disabled=brief;
}

function editTask(id) {
  if (!canEditTaskDetails() || !canManageTask(DB.tasks.find((entry) => entry.id === id))) {
    showToast('You do not have access to edit this task.', 'error');
    return;
  }
  const task = DB.tasks.find((entry) => entry.id === id);
  if (!task) return;
  taskEditVersion = task.updatedAt;
  populateTaskModal({clientIds:getClientIds(task),assignedIds:getAssignedIds(task),chosenColor:task.calendarColor});
  byId('edit-task-id').value = id;
  byId('task-modal-title').textContent = 'Edit Task';
  byId('t-name').value = task.name;
  byId('t-brief').value = task.brief || '';
  byId('t-start').value = task.start || '';
  byId('t-type').value = task.type;
  byId('t-due').value = task.due;
  byId('t-priority').value = task.priority;
  byId('t-slot').value = task.slot || 'any';
  byId('t-status').value = task.status;
  byId('t-refs').value = task.refs || '';
  byId('t-repeat-type').value = task.repeatType || 'none';
  byId('task-reminders-list').innerHTML = '';
  taskReminderCount = 0;
  (task.reminders?.length ? task.reminders : [{ daysBefore: 1, time: DEFAULT_REMINDER_TIME }]).forEach((entry) => addReminderRow(entry));
  setSocialTaskForm(task.socialFormat);
  setupTaskGuestFields(id);
  openModal('task-modal');
}

function syncRecurringTemplateFromTask(task) {
  if (!task.repeatType || task.repeatType === 'none') return '';
  const existingId = task.recurringTemplateId || newId('r');
  const previous=DB.recurring.find(item=>item.id===existingId);
  const template = {
    id: existingId,
    name: task.name,
    client: getPrimaryClientId(task),
    clientIds: getClientIds(task),
    type: task.type,
    anchorDate: previous?.anchorDate || task.due,
    startDate: task.start || '',
    priority: task.priority,
    calendarColor: task.calendarColor,
    assigned: getAssignedIds(task)[0] || '',
    assignedIds: getAssignedIds(task),
    reminders: getReminderList(task),
    repeatType: task.repeatType || 'monthly',
    slot: task.slot || 'any',
    brief: task.brief,
  };
  const idx = DB.recurring.findIndex((item) => item.id === existingId);
  if (idx >= 0) DB.recurring[idx] = template;
  else DB.recurring.push(template);
  return existingId;
}

async function saveTask() {
  if (pendingSaves.has('task')) return;
  if (!canCreateTask()) {
    showToast('Sign in to save tasks.', 'error');
    return;
  }
  const name = byId('t-name').value.trim();
  if (!name) {
    showToast('Task name is required', 'error');
    return;
  }
  const clientIds = taskBrandPicker.values;
  const assignedIds = CURRENT_USER?.role === 'team' ? [CURRENT_USER.id] : taskAssigneePicker.values;
  const due = byId('t-due').value;
  if (!due) {
    showToast('Due date is required', 'error');
    return;
  }

  const id = byId('edit-task-id').value || newTaskId;
  const existingTask=DB.tasks.find(entry=>entry.id===id);
  if(byId('edit-task-id').value&&(!canEditTaskDetails()||!canManageTask(existingTask))) {
    showToast('You do not have access to edit this task.','error');return;
  }
  const socialFormat=existingTask?.socialFormat||taskSocialFormat;
  if(socialFormat && (clientIds.length!==1 || !assignedIds.length)) {
    showToast('Choose one brand and at least one assignee for the social brief.','error');return;
  }
  const task = {
    id,
    name,
    brief: byId('t-brief').value.trim(),
    client: clientIds[0] || '',
    clientIds,
    type: byId('t-type').value,
    start: byId('t-start').value,
    due,
    priority: byId('t-priority').value,
    calendarColor: calendarColor(byId('t-color-options').querySelector('input:checked')?.value),
    slot: byId('t-slot').value,
    status: byId('t-status').value,
    assigned: assignedIds[0] || '',
    assignedIds,
    refs: byId('t-refs').value.trim(),
    remind: 'none',
    reminders: collectReminderRows(),
    recurring: byId('t-repeat-type').value === 'none' ? 'no' : 'yes',
    repeatType: byId('t-repeat-type').value,
    recurringTemplateId: DB.tasks.find((entry) => entry.id === id)?.recurringTemplateId || '',
    sortOrder: DB.tasks.find((entry) => entry.id === id)?.sortOrder || (DB.tasks.length + 1),
    updatedAt: new Date().toISOString(),
    updatedBy: CURRENT_USER?.id || '',
  };
  if (!canEditTaskDetails()) {
    task.assigned = CURRENT_USER.id;
    task.assignedIds = [CURRENT_USER.id];
    task.status = 'todo';
  }
  if (task.repeatType !== 'none' && !canEdit()) {
    showToast('Ask a manager to set up repeating work.', 'error');
    return;
  }
  if(socialFormat && existingTask?.status!=='done' && task.status==='done') {
    showToast('Save the task details first, then complete the brief from Work.','error');return;
  }
  const guestRoot=byId('t-guests');
  if(guestRoot.dataset.state==='loading'){showToast('Guest email settings are still loading. Try again shortly.','error');return;}
  let guestChanges;
  try {
    guestChanges=readGuestFields(guestRoot.querySelector('[data-work-guests]'),taskGuestSettings||undefined);
    if(hasGuests(guestChanges)&&(task.repeatType!=='none'||task.status==='done'))throw new Error('Guest emails are available for open, one-time tasks only.');
  } catch(error) {
    const controls=guestRoot.querySelector('[data-work-guests]');
    if(controls)controls.open=true;
    showToast(error.message,'error');
    return;
  }
  const previousRecurring = structuredClone(DB.recurring);
  task.recurringTemplateId = syncRecurringTemplateFromTask(task);
  const template = task.recurringTemplateId ? DB.recurring.find((item) => item.id === task.recurringTemplateId) : null;

  pendingSaves.add('task');
  let committed = false;
  try {
    await ensureSession();
    if(guestChanges)await rpc('save_invited_task',{
      p_task:mapTaskToRow(task),p_expected:taskEditVersion,p_template:template,p_color:task.calendarColor||null,
      p_social:!existingTask&&socialFormat?socialFormat:null,p_guests:guestChanges});
    else if(task.calendarColor || existingTask?.calendarColor)await rpc('save_calendar_task',{
      p_task:mapTaskToRow(task),p_expected:taskEditVersion,p_template:template,p_color:task.calendarColor||null,
      p_social:!existingTask&&socialFormat?socialFormat:null});
    else if(socialFormat && !existingTask)await rpc('create_social_brief',{p_task:mapTaskToRow(task),p_format:socialFormat});
    else await rpc('save_task', { p_task: mapTaskToRow(task), p_expected: taskEditVersion, p_template: template });
    committed = true;
    closeModal('task-modal');
    await loadWorkspace();
    closeModal('task-modal');
    renderAll();
    showToast(byId('edit-task-id').value ? 'Task updated' : 'Task added', 'success');
  } catch (error) {
    if (!committed) DB.recurring = previousRecurring;
    console.error(error);
    const message=guestChanges&&error?.code==='PGRST202'?'Guest emails are not set up yet. Ask your admin to apply the invitations migration.':error.message;
    showToast(committed ? 'Task saved. Refresh the workspace to see the latest data.' : message || 'Unable to save task', committed ? 'success' : 'error');
  } finally { pendingSaves.delete('task'); }
}

async function saveQuickTask() {
  if (pendingSaves.has('quick-task')) return;
  if (!canQuickAddTask()) {
    showToast('Use Add Task to create a task. Quick Add is available only to admins and managers.', 'error');
    return;
  }
  const name = byId('qa-name')?.value.trim();
  const due = byId('qa-due')?.value;
  if (!name || !due) {
    showToast('Task name and due date are required.', 'error');
    return;
  }

  const clientId = byId('qa-client')?.value || '';
  const assignedId = CURRENT_USER?.role === 'team' ? CURRENT_USER.id : byId('qa-assigned')?.value || '';
  const status = byId('qa-status')?.value || 'todo';
  const task = {
    id: quickTaskId,
    name,
    brief: byId('qa-brief')?.value.trim() || '',
    client: clientId,
    clientIds: clientId ? [clientId] : [],
    type: byId('qa-type')?.value || 'Retainer',
    start: '',
    due,
    priority: byId('qa-priority')?.value || 'Medium',
    slot: 'any',
    status,
    assigned: assignedId,
    assignedIds: assignedId ? [assignedId] : [],
    refs: byId('qa-refs')?.value.trim() || '',
    remind: 'none',
    reminders: [],
    recurring: 'no',
    repeatType: 'none',
    recurringTemplateId: '',
    cleanupAfterDays: 14,
    sourceClientTimelineId: '',
    autoGenerated: false,
    sortOrder: DB.tasks.length + 1,
    completedAt: status === 'done' ? new Date().toISOString() : '',
    updatedAt: new Date().toISOString(),
    updatedBy: CURRENT_USER?.id || '',
  };

  pendingSaves.add('quick-task');
  let committed = false;
  try {
    await ensureSession();
    await rpc('save_task', { p_task: mapTaskToRow(task) });
    committed = true;
    byId('qa-name').value = '';
    byId('qa-brief').value = '';
    byId('qa-refs').value = '';
    await loadWorkspace();
    quickTaskId = crypto.randomUUID();
    renderAll();
    showToast('Task added', 'success');
  } catch (error) {
    console.error(error);
    if (committed) quickTaskId = crypto.randomUUID();
    showToast(committed ? 'Task saved. Refresh the workspace to see it.' : error.message || 'Unable to add task', committed ? 'success' : 'error');
  } finally { pendingSaves.delete('quick-task'); }
}

async function deleteTask(id) {
  if (!canDeleteTask(DB.tasks.find((task) => task.id === id))) {
    showToast('Only admins and managers can delete tasks.', 'error');
    return;
  }
  try {
    const { error } = await supabase.from('tasks').delete().eq('id', id);
    if (error) throw error;
    await loadWorkspace();
    renderAll();
    showToast('Task deleted', 'success');
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to delete task', 'error');
  }
}

async function updateTaskField(task, patch, successMessage = '') {
  if (pendingSaves.has(task.id)) return false;
  const actorId = CURRENT_USER?.id;
  if (!actorId || !canManageTask(task)) return false;
  if(task.socialFormat && patch.status && patch.status!==task.status) {
    if(task.status==='done') {
      renderAll();showToast('This brief has already been delivered to Studio.','error');return false;
    }
    if(patch.status==='done') {
      renderAll();
      openDeliverable({clientId:getPrimaryClientId(task),date:task.due,format:task.socialFormat,task});
      return false;
    }
  }
  pendingSaves.add(task.id);
  if (currentPage === 'tasks') renderTasksPage();
  try {
    const session = await ensureSession();
    if (session.user.id !== actorId || CURRENT_USER?.id !== actorId) throw new Error('Your account changed. Reopen the task before saving.');
    const { data, error } = await supabase.from('tasks').update({ ...patch, updated_by: actorId })
      .eq('id', task.id).eq('updated_at', task.updatedAt).select('*');
    if (error) throw error;
    if (!data?.length) throw new Error('This task changed. Refresh before trying again.');
    if (CURRENT_USER?.id !== actorId) return false;
    const updated = mapTaskFromRow(data[0]);
    DB.tasks = DB.tasks.map((item) => item.id === updated.id ? updated : item);
    plannerRevision++;
    renderAll();
    if (successMessage) showToast(successMessage, 'success');
    return true;
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to update task', 'error');
    return false;
  } finally {
    pendingSaves.delete(task.id);
    if (CURRENT_USER?.id === actorId && currentPage === 'tasks') renderTasksPage();
  }
}

async function toggleDone(id) {
  const task = DB.tasks.find((entry) => entry.id === id);
  if (!task || !canManageTask(task)) return;
  await updateTaskField(task, { status: task.status === 'done' ? 'todo' : 'done' });
}

async function cycleStatus(id) {
  const task = DB.tasks.find((entry) => entry.id === id);
  if (!task || !canManageTask(task)) return;
  await updateTaskField(task, { status: statusCycle(task.status) });
}

async function cyclePriority(id) {
  const task = DB.tasks.find((entry) => entry.id === id);
  if (!task || !canManageTask(task)) return;
  await updateTaskField(task, { priority: priorityCycle(task.priority) });
}

async function persistTaskOrder(orderedTasks) {
  try {
    await ensureSession();
    await rpc('reorder_tasks', { p_ids: orderedTasks.map((task) => task.id) });

    await loadWorkspace();
    renderAll();
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to reorder task', 'error');
  }
}

async function moveTaskToTargetInView(sourceId, targetId, placement = 'before', viewKey = 'tasks') {
  if (getTaskViewSort(viewKey) !== 'manual') return;
  const sourceTask = DB.tasks.find((task) => task.id === sourceId);
  const targetTask = DB.tasks.find((task) => task.id === targetId);
  if (!sourceTask || !targetTask || sourceId === targetId) return;
  if (!canManageTask(sourceTask) || !canManageTask(targetTask)) return;
  if (viewKey !== 'mywork' && sourceTask.status === 'done') return;
  if (viewKey !== 'mywork' && targetTask.status === 'done') placement = 'before';

  const orderedTasks = getTasksForView(viewKey).filter((task) => canManageTask(task) && task.status !== 'done').sort(compareTasksManual);
  const sourceIndex = orderedTasks.findIndex((task) => task.id === sourceId);
  if (sourceIndex < 0) return;
  const [movedTask] = orderedTasks.splice(sourceIndex, 1);
  const targetIndex = orderedTasks.findIndex((task) => task.id === targetId);
  if (targetIndex < 0) return;
  const insertAt = targetIndex + (placement === 'after' ? 1 : 0);
  orderedTasks.splice(insertAt, 0, movedTask);
  await persistTaskOrder(orderedTasks);
}

async function moveTaskInView(id, direction, viewKey = 'tasks') {
  const scoped = sortTasksForView(getTasksForView(viewKey), viewKey, viewKey !== 'mywork');
  const index = scoped.findIndex((task) => task.id === id);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= scoped.length) return;
  const targetTask = scoped[targetIndex];
  await moveTaskToTargetInView(id, targetTask.id, direction > 0 ? 'after' : 'before', viewKey);
}

async function moveMyTask(id, direction) {
  await moveTaskInView(id, direction, 'mywork');
}

function openClientModal() {
  newClientId = crypto.randomUUID();
  clientEditVersion = null;
  if (!canEdit()) {
    showToast('Only admins and managers can manage clients.', 'error');
    return;
  }
  byId('edit-client-id').value = '';
  byId('client-modal-title').textContent = 'Add Client / Project';
  byId('delete-client-record').hidden=true;
  ['c-name', 'c-industry', 'c-category', 'c-brief', 'c-guidelines', 'c-drive', 'c-contact', 'c-email', 'c-project-start', 'c-project-end'].forEach((id) => {
    byId(id).value = '';
  });
  byId('c-type').value = 'Retainer';
  byId('c-billing-model').value = 'retainer';
  byId('c-color').value = '#6eb5ff';
  byId('c-strat-day').value = '20';
  byId('client-timeline-list').innerHTML = '';
  clientTimelineCount = 0;
  updateClientFormVisibility();
  openModal('client-modal');
}

function editClient(id) {
  if (!canManageClient(id)) {
    showToast('Only admins and assigned managers can edit this client.', 'error');
    return;
  }
  const client = DB.clients.find((entry) => entry.id === id);
  if (!client) return;
  clientEditVersion = client.updatedAt;
  byId('edit-client-id').value = id;
  byId('client-modal-title').textContent = 'Edit Client';
  byId('delete-client-record').hidden=!isAdmin();
  byId('c-name').value = client.name;
  byId('c-type').value = client.type;
  byId('c-billing-model').value = client.billingModel || (isProjectType(client.type) ? 'project' : 'retainer');
  byId('c-industry').value = client.industry || '';
  byId('c-category').value = client.category || '';
  byId('c-color').value = client.color || '#6eb5ff';
  byId('c-brief').value = client.brief || '';
  byId('c-guidelines').value = client.guidelines || '';
  byId('c-strat-day').value = client.stratDay || 20;
  byId('c-drive').value = client.drive || '';
  byId('c-contact').value = client.contact || '';
  byId('c-email').value = client.email || '';
  byId('c-project-start').value = client.projectStartDate || '';
  byId('c-project-end').value = client.projectEndDate || '';
  byId('client-timeline-list').innerHTML = '';
  clientTimelineCount = 0;
  (client.timeline || []).forEach((item) => addTimelineRow(item));
  updateClientFormVisibility();
  openModal('client-modal');
}

function openClientFinances() {
  if (!canViewGoals() || currentPage !== 'goals') return;
  financeEditor ||= createClientFinanceEditor({
    root:byId('client-finance-modal'),
    getContext:()=>canViewGoals() ? {userId:CURRENT_USER.id,clients:DB.clients,entries:financeEntries} : null,
    isProject:client=>isProjectType(client.type,client.billingModel),
    onSave:saveClientFinances,
  });
  if (financeEditor.open()) {
    openModal('client-finance-modal');
    byId('finance-client').focus();
  }
}

async function saveClientFinances(id, expected, amounts) {
  const actor = CURRENT_USER?.id, epoch = authEpoch;
  const stillAdmin = () => isAdmin() && CURRENT_USER.id === actor && authEpoch === epoch;
  if (!stillAdmin()) return;
  const session = await ensureSession();
  if (!stillAdmin() || session.user.id !== actor) throw new Error('Account changed. Reopen Client finances.');
  await rpc('update_client_finances',{p_client:id,p_expected:expected,p_amounts:amounts});
  if (!stillAdmin()) return;
  financeEditor.reset();
  try {
    await loadWorkspace();
    if (stillAdmin()) {
      renderAll();
      showToast('Client finances saved','success');
    }
  } catch (error) {
    if (stillAdmin()) showToast('Client finances saved. Refresh to see the updated totals.','success');
  }
}

async function saveClient() {
  if (pendingSaves.has('client')) return;
  if (!canEdit()) {
    showToast('Only admins and managers can manage clients.', 'error');
    return;
  }
  const name = byId('c-name').value.trim();
  if (!name) {
    showToast('Client name required', 'error');
    return;
  }
  const id = byId('edit-client-id').value || newClientId;
  let email=byId('c-email').value.trim();
  if(email!==DB.clients.find(entry=>entry.id===id)?.email) {
    try {email=parseGuestEmails(email,{limit:30}).join(', ');}
    catch(error){byId('c-email').focus();showToast(error.message,'error');return;}
  }
  const client = {
    id,
    name,
    type: byId('c-type').value,
    billing_model: byId('c-billing-model').value,
    industry: byId('c-industry').value.trim(),
    category: byId('c-category').value.trim(),
    color: byId('c-color').value,
    brief: byId('c-brief').value.trim(),
    guidelines: byId('c-guidelines').value.trim(),
    strat_day: parseInt(byId('c-strat-day').value, 10) || 20,
    drive: byId('c-drive').value.trim(),
    contact: byId('c-contact').value.trim(),
    email,
    project_start_date: byId('c-project-start').value || null,
    project_end_date: byId('c-project-end').value || null,
    timeline: collectTimelineRows(),
    sort_order: DB.clients.find((entry) => entry.id === id)?.sortOrder || (DB.clients.length + 1),
  };
  pendingSaves.add('client');
  let committed = false;
  try {
    await ensureSession();
    await rpc('save_client', { p_client: client, p_expected: clientEditVersion });
    committed = true;
    closeModal('client-modal');
    await loadWorkspace();
    closeModal('client-modal');
    buildNavClientList();
    renderAll();
    showToast(byId('edit-client-id').value ? 'Client updated' : 'Client added', 'success');
  } catch (error) {
    console.error(error);
    showToast(committed ? 'Brand saved. Refresh the workspace to see it.' : error.message || 'Unable to save client', committed ? 'success' : 'error');
  } finally { pendingSaves.delete('client'); }
}

async function deleteClient(id) {
  if (!isAdmin()) {
    showToast('Only admins can delete clients.', 'error');
    return;
  }
  if(pendingSaves.has('delete-client'))return;
  const client=DB.clients.find(item=>item.id===id);if(!client)return;
  if (!confirm(`Permanently delete ${client.name}? Its brand brief, Idea Station drafts and references, planner entries, Studio plans and feedback, archived onboarding and sharing records, and tasks exclusive to it will be deleted. Work shared with other clients stays linked to those clients. Login accounts are not deleted. The Work export does not back up Studio. This cannot be undone.`)) return;
  const actor=CURRENT_USER.id,epoch=authEpoch;let committed=false;
  pendingSaves.add('delete-client');
  try {
    const session=await ensureSession();
    if(epoch!==authEpoch||session.user.id!==actor||CURRENT_USER?.id!==actor)throw new Error('Your account changed. Reopen the client.');
    const {error}=await supabase.rpc('delete_workspace_client',{p_client:id,p_expected:client.updatedAt});
    if(error) {
      if(['PGRST202','PGRST204','PGRST205'].includes(error.code))throw new Error('Client deletion requires 20261123_account_offboarding.sql. Run it in Supabase, then retry.');
      throw error;
    }
    committed=true;
    if(epoch!==authEpoch||CURRENT_USER?.id!==actor)return;
    closeModal('client-modal');
    await loadWorkspace();
    if(epoch!==authEpoch||CURRENT_USER?.id!==actor)return;
    buildNavClientList();
    renderAll();
    showToast('Client removed', 'success');
  } catch (error) {
    if(epoch!==authEpoch||CURRENT_USER?.id!==actor)return;
    console.error(error);
    showToast(committed?'Client deleted. Refresh to see the changes.':error.message || 'Unable to delete client', committed?'success':'error');
  } finally {pendingSaves.delete('delete-client');}
}

function openUserModal() {
  showToast('Team members create their own accounts from the sign-up screen.', 'error');
}

function editUser(id) {
  if (!isAdmin()) {
    showToast('Only admins can edit team members.', 'error');
    return;
  }
  const user = DB.users.find((entry) => entry.id === id);
  if (!user || !isStaffRole(user.role)) return;
  if (!canReviewLogin(user)) {showToast('The login recovery window has ended. The person needs a new account.','error');return;}
  userEditVersion = user.updatedAt;
  byId('edit-user-id').value = user.id;
  byId('user-modal-title').textContent = 'Edit Account Access';
  byId('u-name').value = user.name;
  byId('u-username').value = user.username;
  byId('u-email').value = user.email || '';
  byId('u-role').value = user.role;
  byId('u-color').value = user.color || '#6eb5ff';
  byId('u-email-reminders').checked = user.emailReminders !== false;
  byId('u-approved').checked = user.approved;
  const checks = byId('u-clients-checkboxes');
  checks.innerHTML = DB.clients.map((client) => `<label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" value="${inlineValue(client.id)}" class="ck" ${user.clients.includes(client.id) ? 'checked' : ''}> ${escapeTaskText(client.name)}</label>`).join('');
  openModal('user-modal');
}

async function saveUser() {
  if (pendingSaves.has('team-member')) return;
  if (!isAdmin()) {
    showToast('Only admins can edit team members.', 'error');
    return;
  }
  const editId = byId('edit-user-id').value;
  if (!editId) {
    showToast('New users should sign up from the login screen.', 'error');
    return;
  }

  const name = byId('u-name').value.trim();
  const username = byId('u-username').value.trim().toLowerCase();
  const email = byId('u-email').value.trim().toLowerCase();
  if (!name || !username || !email) {
    showToast('Name, username, and email are required.', 'error');
    return;
  }
  const clientChecks = [...document.querySelectorAll('#u-clients-checkboxes input:checked')].map((el) => el.value);
  const role = byId('u-role').value;
  const permissions = {...DB.users.find(user=>user.id===editId)?.permissions,viewGoals:role === 'admin'};
  const previousRole=DB.users.find(user=>user.id===editId)?.role;
  if(!isStaffRole(previousRole)||!isStaffRole(role)){showToast('Only staff accounts can be edited here.','error');return;}
  if(role!==previousRole&&!confirm('Change the role and permissions for this staff account?'))return;

  const actor=CURRENT_USER.id,epoch=authEpoch;
  let committed=false;
  pendingSaves.add('team-member');
  try {
    const session=await ensureSession();
    if(session.user.id!==actor||CURRENT_USER?.id!==actor||epoch!==authEpoch)throw new Error('Account changed. Reopen account access.');
    const profile={
        expected_version: userEditVersion,
        full_name: name,
        username,
        role,
        color: byId('u-color').value,
        email_reminders: byId('u-email-reminders').checked,
        approved: byId('u-approved').checked,
        permissions,
      };
    await rpc('save_team_member',{p_id:editId,p_clients:clientChecks,p_profile:profile});
    committed=true;
    if(CURRENT_USER?.id!==actor||epoch!==authEpoch)return;
    closeModal('user-modal');
    if(CURRENT_USER.id===editId){await hydrateFromSession((await ensureSession()).user);closeModal('user-modal');return;}
    await loadWorkspace();
    if(CURRENT_USER?.id!==actor||epoch!==authEpoch)return;
    renderAll();
    showToast('Account access updated', 'success');
  } catch (error) {
    if(CURRENT_USER?.id!==actor||epoch!==authEpoch)return;
    console.error(error);
    showToast(committed?'Account access saved. Refresh the workspace to see it.':error.message || 'Unable to update account access', committed?'success':'error');
  } finally { pendingSaves.delete('team-member'); }
}

let goalMetricCounter = 0;

function addGoalMetricRow(label = '', current = 0, target = 100) {
  const div = document.createElement('div');
  div.className = 'form-row';
  div.id = `gm-row-${goalMetricCounter}`;
  div.innerHTML = `<div class="form-group"><label class="form-label">Metric Name</label><input class="form-control gm-label-input" placeholder="e.g. Revenue" value="${escapeTaskText(label)}"></div><div class="form-group"><label class="form-label">Current / Target</label><div style="display:flex;gap:8px"><input class="form-control gm-current" type="number" placeholder="0" value="${escapeTaskText(current)}" style="flex:1"><input class="form-control gm-target" type="number" placeholder="100" value="${escapeTaskText(target)}" style="flex:1"><button class="btn btn-danger btn-sm btn-icon" onclick="document.getElementById('gm-row-${goalMetricCounter}').remove()">×</button></div></div>`;
  byId('goal-metrics-list').appendChild(div);
  goalMetricCounter += 1;
}

function openGoalModal() {
  if (!isAdmin()) {
    showToast('Only admins can manage goals.', 'error');
    return;
  }
  byId('edit-goal-id').value = '';
  byId('goal-modal-title').textContent = 'Add Goal';
  byId('g-title').value = '';
  byId('g-desc').value = '';
  byId('g-color').value = '#c8f065';
  byId('goal-metrics-list').innerHTML = '';
  goalMetricCounter = 0;
  addGoalMetricRow();
  openModal('goal-modal');
}

function editGoal(id) {
  if (!isAdmin()) {
    showToast('Only admins can manage goals.', 'error');
    return;
  }
  const goal = DB.goals.find((entry) => entry.id === id);
  if (!goal) return;
  byId('edit-goal-id').value = id;
  byId('goal-modal-title').textContent = 'Edit Goal';
  byId('g-title').value = goal.title;
  byId('g-desc').value = goal.desc;
  byId('g-color').value = goal.color;
  byId('goal-metrics-list').innerHTML = '';
  goalMetricCounter = 0;
  (goal.metrics || []).forEach((metric) => addGoalMetricRow(metric.label, metric.current, metric.target));
  openModal('goal-modal');
}

async function saveGoal() {
  if (pendingSaves.has('goals')) return;
  if (!isAdmin()) {
    showToast('Only admins can manage goals.', 'error');
    return;
  }
  const title = byId('g-title').value.trim();
  if (!title) {
    showToast('Goal title required', 'error');
    return;
  }
  const metrics = [...document.querySelectorAll('#goal-metrics-list .form-row')].map((row) => ({
    label: row.querySelector('.gm-label-input').value.trim() || 'Metric',
    current: parseFloat(row.querySelector('.gm-current').value) || 0,
    target: parseFloat(row.querySelector('.gm-target').value) || 100,
  })).filter((metric) => metric.label);
  const id = byId('edit-goal-id').value;
  const goal = { id: id || newId('g'), title, desc: byId('g-desc').value.trim(), color: byId('g-color').value, metrics };
  const idx = DB.goals.findIndex((entry) => entry.id === id);
  const previous = structuredClone(DB.goals);
  if (idx >= 0) DB.goals[idx] = goal;
  else DB.goals.push(goal);
  pendingSaves.add('goals');
  try {
    await persistGoals();
    closeModal('goal-modal');
    renderGoals();
    showToast('Goal saved', 'success');
  } catch (error) {
    DB.goals = previous;
    console.error(error);
    showToast(error.message || 'Unable to save goal', 'error');
  } finally { pendingSaves.delete('goals'); }
}

async function adjustGoalMetric(goalId, metricIndex, delta) {
  if (!isAdmin() || pendingSaves.has('goals')) return;
  const goal = DB.goals.find((entry) => entry.id === goalId);
  if (!goal || goal.autoType) return;
  const metric = goal.metrics?.[metricIndex];
  if (!metric) return;
  const previous = structuredClone(DB.goals);
  pendingSaves.add('goals');
  metric.current = Math.max(0, (parseFloat(metric.current) || 0) + delta);
  try {
    await persistGoals();
    renderGoals();
    showToast('Goal updated', 'success');
  } catch (error) {
    DB.goals = previous;
    renderGoals();
    console.error(error);
    showToast(error.message || 'Unable to update goal', 'error');
  } finally { pendingSaves.delete('goals'); }
}

async function deleteGoal(id) {
  if (pendingSaves.has('goals')) return;
  if (!isAdmin()) {
    showToast('Only admins can manage goals.', 'error');
    return;
  }
  if (!confirm('Delete this goal?')) return;
  const previous = structuredClone(DB.goals);
  pendingSaves.add('goals');
  DB.goals = DB.goals.filter((goal) => goal.id !== id);
  try {
    await persistGoals();
    renderGoals();
    showToast('Goal deleted', 'success');
  } catch (error) {
    DB.goals = previous;
    console.error(error);
    showToast(error.message || 'Unable to delete goal', 'error');
  } finally { pendingSaves.delete('goals'); }
}

function openRecurringModal() {
  if (!canEdit()) {
    showToast('Only admins and managers can manage recurring templates.', 'error');
    return;
  }
  byId('edit-recurring-id').value = '';
  byId('recurring-modal-title').textContent = 'Add Recurring Template';
  ['r-name', 'r-brief', 'r-start'].forEach((id) => {
    byId(id).value = '';
  });
  byId('r-anchor').value = todayStr;
  byId('r-priority').value = 'Medium';
  byId('r-type').value = 'Retainer';
  byId('r-slot').value = 'any';
  byId('r-repeat-type').value = 'monthly';
  renderCheckboxList('r-client-list', (isAdmin() || CURRENT_USER?.role === 'manager' ? DB.clients : visibleClients()).map((client) => ({ id: client.id, label: client.name })), []);
  renderCheckboxList('r-assigned-list', internalUsers().map((user) => ({ id: user.id, label: user.name })), []);
  byId('recurring-reminders-list').innerHTML = '';
  taskReminderCount = 0;
  addReminderRow({ daysBefore: 1, time: DEFAULT_REMINDER_TIME }, 'recurring-reminders-list');
  openModal('recurring-modal');
}

function editRecurring(id) {
  if (!canEdit()) {
    showToast('Only admins and managers can manage recurring templates.', 'error');
    return;
  }
  const template = DB.recurring.find((item) => item.id === id);
  if (!template) return;
  openRecurringModal();
  byId('edit-recurring-id').value = id;
  byId('recurring-modal-title').textContent = 'Edit Recurring Template';
  byId('r-name').value = template.name;
  byId('r-brief').value = template.brief || '';
  byId('r-start').value = template.startDate || '';
  byId('r-anchor').value = template.anchorDate || todayStr;
  byId('r-priority').value = template.priority;
  byId('r-type').value = template.type;
  byId('r-slot').value = template.slot || 'any';
  byId('r-repeat-type').value = template.repeatType || 'monthly';
  renderCheckboxList('r-client-list', (isAdmin() || CURRENT_USER?.role === 'manager' ? DB.clients : visibleClients()).map((client) => ({ id: client.id, label: client.name })), template.clientIds || []);
  renderCheckboxList('r-assigned-list', assigneeOptions(template.assignedIds||[]), template.assignedIds || []);
  byId('recurring-reminders-list').innerHTML = '';
  taskReminderCount = 0;
  (template.reminders?.length ? template.reminders : [{ daysBefore: 1, time: DEFAULT_REMINDER_TIME }]).forEach((entry) => addReminderRow(entry, 'recurring-reminders-list'));
}

async function saveRecurring() {
  if (pendingSaves.has('recurring')) return;
  if (!canEdit()) {
    showToast('Only admins and managers can manage recurring templates.', 'error');
    return;
  }
  const name = byId('r-name').value.trim();
  if (!name) {
    showToast('Name required', 'error');
    return;
  }
  const id = byId('edit-recurring-id').value || newId('r');
  const idx = DB.recurring.findIndex((item) => item.id === id);
  const template = {
    id,
    name,
    client: getCheckedValues('r-client-list')[0] || '',
    clientIds: getCheckedValues('r-client-list'),
    type: byId('r-type').value,
    anchorDate: byId('r-anchor').value || todayStr,
    startDate: byId('r-start').value || '',
    priority: byId('r-priority').value,
    assigned: getCheckedValues('r-assigned-list')[0] || '',
    assignedIds: getCheckedValues('r-assigned-list'),
    reminders: collectReminderRows('recurring-reminders-list'),
    repeatType: byId('r-repeat-type').value,
    slot: byId('r-slot').value,
    brief: byId('r-brief').value.trim(),
    calendarColor: DB.recurring[idx]?.calendarColor,
  };
  const previous = structuredClone(DB.recurring);
  if (idx >= 0) DB.recurring[idx] = template;
  else DB.recurring.push(template);
  pendingSaves.add('recurring');
  try {
    await persistRecurring();
    closeModal('recurring-modal');
    renderRecurring();
    showToast(idx >= 0 ? 'Recurring template updated' : 'Recurring template added', 'success');
  } catch (error) {
    DB.recurring = previous;
    console.error(error);
    showToast(error.message || 'Unable to save template', 'error');
  } finally { pendingSaves.delete('recurring'); }
}

async function deleteRecurring(id) {
  if (!canEdit()) {
    showToast('Only admins and managers can manage recurring templates.', 'error');
    return;
  }
  if (!confirm('Remove this template?')) return;
  try {
    await rpc('delete_recurring_template', { p_id: id, p_expected: documentVersions[DOC_KEYS.recurring] || null });
    await loadWorkspace();
    renderRecurring();
    showToast('Template removed', 'success');
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to remove template', 'error');
  }
}


async function moveClient(id, direction) {
  const clients = [...DB.clients].sort((a, b) => a.sortOrder - b.sortOrder);
  const index = clients.findIndex((client) => client.id === id);
  const swapIndex = index + direction;
  if (index < 0 || swapIndex < 0 || swapIndex >= clients.length) return;
  [clients[index],clients[swapIndex]] = [clients[swapIndex],clients[index]];
  try {
    await ensureSession();
    await rpc('reorder_clients', { p_ids: clients.map((client) => client.id) });
    await loadWorkspace();
    buildNavClientList();
    renderClients();
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Unable to move client', 'error');
  }
}

function renderGuidelines() {
  const clients = visibleClients();
  const wrap = byId('guidelines-grid');
  if (!wrap) return;
  wrap.innerHTML = clients.map((client) => `<div class="brief-card"><div class="brief-head"><span class="brief-client-dot" style="background:${safeColor(client.color)}"></span><span class="brief-client-name">${escapeTaskText(client.name)}</span><span class="brief-type">${escapeTaskText(client.type)}</span></div><div class="brief-body">${client.guidelines ? `<div class="brief-section"><div class="brief-section-label">Values & Guidelines</div><div class="brief-section-text">${escapeTaskText(client.guidelines)}</div></div>` : `<div style="color:var(--muted);font-size:13px">No guidelines added yet.</div>`}${canEdit() ? `<button class="btn btn-ghost btn-sm" onclick="editClient('${inlineValue(client.id)}')">Edit Guidelines</button>` : ''}</div></div>`).join('') || '<div style="color:var(--muted);font-size:13px">No brands assigned to you yet.</div>';
}

function focusTimerDuration(mode) {
  const prefs = getFocusPrefs();
  const duration = mode === 'focus' ? prefs.focusDuration : prefs.breakDuration;
  const fallback = parseDurationInput(mode === 'focus' ? EMPTY_SETTINGS.focusPresets.focusDuration : EMPTY_SETTINGS.focusPresets.breakDuration);
  return parseDurationInput(duration, fallback);
}

function stopFocusInterval() {
  if (focusTimerState.intervalId) clearInterval(focusTimerState.intervalId);
  focusTimerState.intervalId = null;
}

function saveFocusSession(mode, durationMs) {
  const current = getFocusSessions();
  setFocusSessions([{ mode, minutes: Math.round(durationMs / 60000), finishedAt: new Date().toISOString() }, ...current].slice(0, 10));
}

function applyFocusFullscreenState() {
  const active = currentPage === 'focus' && focusTimerState.running && getFocusPrefs().runningView === 'fullscreen';
  const topbar = document.querySelector('.app-topbar');
  const sidebar = document.querySelector('.sidebar');
  const mainContent = document.querySelector('.main-content');
  const focusPage = byId('page-focus');
  const focusHeader = focusPage?.querySelector('.page-header');
  const focusPanel = byId('focus-panel');

  if (topbar) topbar.style.display = active ? 'none' : '';
  if (sidebar) sidebar.style.display = active ? 'none' : '';
  if (mainContent) {
    mainContent.style.overflowY = active ? 'hidden' : '';
    mainContent.style.background = active ? '#050506' : '';
  }
  if (focusPage) {
    focusPage.style.padding = active ? '0' : '';
    focusPage.style.height = active ? '100vh' : '';
    focusPage.style.display = active ? 'block' : '';
  }
  if (focusHeader) focusHeader.style.display = active ? 'none' : '';
  if (focusPanel) {
    focusPanel.style.height = active ? '100vh' : '';
    focusPanel.style.margin = active ? '0' : '';
  }
}

function renderFloatingFocusTimer() {
  let floating = byId('focus-floating-window');
  if (!floating) {
    floating = document.createElement('div');
    floating.id = 'focus-floating-window';
    document.body.appendChild(floating);
  }

  const prefs = getFocusPrefs();
  const active = focusTimerState.running && prefs.runningView === 'floating' && currentPage !== 'focus';
  document.body.classList.toggle('mobile-floating-focus', active);
  if (!active) {
    floating.style.display = 'none';
    floating.innerHTML = '';
    return;
  }

  floating.style.display = 'block';
  floating.style.position = 'fixed';
  floating.style.right = '20px';
  floating.style.bottom = '20px';
  floating.style.width = 'min(360px, calc(100vw - 24px))';
  floating.style.maxWidth = 'calc(100vw - 24px)';
  floating.style.zIndex = '180';
  floating.innerHTML = `<div class="card" style="background:linear-gradient(180deg, rgba(17,17,19,0.98) 0%, rgba(10,10,11,0.98) 100%);box-shadow:0 18px 48px rgba(0,0,0,0.38);border-color:rgba(200,240,101,0.18)"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px"><div><div class="stat-label" style="margin-bottom:6px">${focusTimerState.mode === 'focus' ? 'LOCKED IN' : 'BREAK'}</div><div data-focus-mode style="font-size:14px;font-weight:600">${focusTimerState.mode === 'focus' ? 'Deep Work' : 'Break'}</div></div><button class="btn btn-ghost btn-sm" style="padding:4px 10px" onclick="showPage('focus')">Open</button></div><div data-focus-value style="font-family:'Syne',sans-serif;font-size:54px;line-height:0.95;letter-spacing:-0.04em;margin-bottom:14px">${formatTimerValue(focusTimerState.remainingMs)}</div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary btn-sm" onclick="pauseFocusTimer()">Pause</button><button class="btn btn-ghost btn-sm" onclick="resetFocusTimer('${focusTimerState.mode}')">Reset</button><button class="btn btn-ghost btn-sm" onclick="setFocusRunningView('fullscreen', true)">Full Screen</button></div></div>`;
}

function updateFocusDisplay() {
  const remaining = Math.max(0, focusTimerState.remainingMs);
  document.querySelectorAll('[data-focus-value]').forEach((el) => {
    el.textContent = formatTimerValue(remaining);
  });
  document.querySelectorAll('[data-focus-mode]').forEach((el) => {
    el.textContent = focusTimerState.mode === 'focus' ? 'Deep Work' : 'Break';
  });
}

function startFocusTimer() {
  if (focusTimerState.running) return;
  focusTimerState.running = true;
  focusTimerState.endsAt = Date.now() + focusTimerState.remainingMs;
  renderFocusTimer();
  stopFocusInterval();
  persistFocusTimer();
  focusTimerState.intervalId = setInterval(tickFocusTimer,1000);
}

function tickFocusTimer() {
    focusTimerState.remainingMs = Math.max(0, focusTimerState.endsAt - Date.now());
    updateFocusDisplay();
    if (focusTimerState.remainingMs <= 0) {
      stopFocusInterval();
      focusTimerState.running = false;
      saveFocusSession(focusTimerState.mode, focusTimerDuration(focusTimerState.mode));
      focusTimerState.mode = focusTimerState.mode === 'focus' ? 'break' : 'focus';
      focusTimerState.remainingMs = focusTimerDuration(focusTimerState.mode);
      persistFocusTimer();
      renderFocusTimer();
      showToast('Focus timer complete', 'success');
    }
}

function pauseFocusTimer() {
  if (!focusTimerState.running) return;
  focusTimerState.running = false;
  focusTimerState.remainingMs = Math.max(0, focusTimerState.endsAt - Date.now());
  stopFocusInterval();
  persistFocusTimer();
  renderFocusTimer();
}

function resetFocusTimer(mode = focusTimerState.mode) {
  focusTimerState.mode = mode;
  focusTimerState.running = false;
  stopFocusInterval();
  focusTimerState.remainingMs = focusTimerDuration(mode);
  persistFocusTimer();
  updateFocusDisplay();
  renderFocusTimer();
}

function setFocusRunningView(mode, openFocusPage = false) {
  const prefs = getFocusPrefs();
  prefs.runningView = mode === 'floating' ? 'floating' : 'fullscreen';
  setFocusPrefs(prefs);
  if (prefs.runningView === 'fullscreen' && openFocusPage && currentPage !== 'focus') {
    showPage('focus');
    return;
  }
  renderFocusTimer();
}

function renderFocusTimer() {
  const wrap = byId('focus-panel');
  if (!wrap) return;
  const sessions = getFocusSessions();
  const prefs = getFocusPrefs();
  if (focusTimerState.running && prefs.runningView === 'fullscreen') {
    wrap.innerHTML = `<div class="card" style="min-height:100vh;border:none;border-radius:0;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:40px;background:radial-gradient(circle at 50% 20%, rgba(200,240,101,0.14), transparent 38%), linear-gradient(180deg, #0b0b0d 0%, #050506 100%);"><div class="stat-label" style="font-size:14px;letter-spacing:0.18em;margin-bottom:18px">${focusTimerState.mode === 'focus' ? 'LOCKED IN' : 'BREAK'}</div><div data-focus-mode class="stat-sub" style="font-size:18px;margin-bottom:20px;color:var(--text)">${focusTimerState.mode === 'focus' ? 'Deep Work' : 'Break'}</div><div data-focus-value class="stat-val" style="font-size:min(18vw,160px);line-height:0.95;margin-bottom:28px;font-family:'Syne',sans-serif">${formatTimerValue(focusTimerState.remainingMs)}</div><div style="font-size:14px;color:var(--muted);max-width:440px;margin-bottom:28px">Stay on this screen and work until the countdown hits zero.</div><div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center"><button class="btn btn-primary" onclick="pauseFocusTimer()">Pause</button><button class="btn btn-ghost" onclick="resetFocusTimer('${focusTimerState.mode}')">Reset</button><button class="btn btn-ghost" onclick="setFocusRunningView('floating')">Floating Window</button></div></div>`;
  } else {
    wrap.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><div><div class="stat-label">Mode</div><div data-focus-mode class="stat-sub">${focusTimerState.mode === 'focus' ? 'Deep Work' : 'Break'}</div></div><div data-focus-value class="stat-val">${formatTimerValue(focusTimerState.remainingMs)}</div></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="startFocusTimer()">Start</button><button class="btn btn-ghost" onclick="pauseFocusTimer()">Pause</button><button class="btn btn-ghost" onclick="resetFocusTimer('focus')">Reset Focus</button><button class="btn btn-ghost" onclick="resetFocusTimer('break')">Reset Break</button></div><div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-top:16px"><div class="form-group"><label class="form-label">Focus Time</label><input id="focus-duration" class="form-control" type="text" inputmode="numeric" placeholder="HH:MM:SS" value="${prefs.focusDuration}"><div class="form-hint">Use <code style="font-family:'DM Mono',monospace;background:var(--s3);padding:1px 5px;border-radius:3px;">HH:MM:SS</code>.</div></div><div class="form-group"><label class="form-label">Break Time</label><input id="break-duration" class="form-control" type="text" inputmode="numeric" placeholder="HH:MM:SS" value="${prefs.breakDuration}"><div class="form-hint">Example: <code style="font-family:'DM Mono',monospace;background:var(--s3);padding:1px 5px;border-radius:3px;">00:10:00</code>.</div></div><div class="form-group"><label class="form-label">Running View</label><select id="focus-running-view" class="form-control"><option value="fullscreen"${prefs.runningView === 'fullscreen' ? ' selected' : ''}>Full Screen</option><option value="floating"${prefs.runningView === 'floating' ? ' selected' : ''}>Floating Window</option></select><div class="form-hint">Floating lets you work on dashboard pages while the timer stays visible.</div></div></div><button class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="saveFocusPresets()">Save Presets</button></div><div class="card" style="margin-top:16px"><div style="font-size:13px;font-weight:600;margin-bottom:10px">Recent Sessions</div>${sessions.map((session) => `<div style="font-size:12px;color:var(--muted);margin-bottom:6px">${session.mode} · ${session.minutes}m · ${fmtDateTime(session.finishedAt)}</div>`).join('') || '<div style="font-size:12px;color:var(--muted)">No completed sessions yet.</div>'}</div>`;
  }
  applyFocusFullscreenState();
  renderFloatingFocusTimer();
  updateFocusDisplay();
}

async function saveFocusPresets() {
  const prefs = normalizeFocusPrefs({
    focusDuration: byId('focus-duration')?.value,
    breakDuration: byId('break-duration')?.value,
    runningView: byId('focus-running-view')?.value,
  });
  setFocusPrefs(prefs);
  resetFocusTimer('focus');
}

async function checkRecurringGeneration() {
  if (!DB.recurring.length || !canEdit()) return;
  const count = await rpc('generate_recurring_tasks');
  if (!count) return;
  await loadWorkspace();
  renderAll();
  showToast(`${count} recurring task(s) generated`, 'success');
}


async function saveMyPassword() {
  const password = byId('new-password').value;
  const confirm = byId('confirm-password').value;
  if (!password || password.length < 8) {
    showToast('Use a password with at least 8 characters.', 'error');
    return;
  }
  if (password !== confirm) {
    showToast('Password confirmation does not match.', 'error');
    return;
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    showToast(error.message, 'error');
    return;
  }
  byId('new-password').value = '';
  byId('confirm-password').value = '';
  showToast('Password updated', 'success');
}

async function exportData() {
  if (!isAdmin() || pendingSaves.has('workspace-export')) return;
  const actor=CURRENT_USER.id,epoch=authEpoch;
  const stillAdmin=()=>epoch===authEpoch && CURRENT_USER?.id===actor && isAdmin();
  const button=byId('export-workspace');
  const label=button.textContent;
  pendingSaves.add('workspace-export');button.disabled=true;button.textContent='Preparing export...';
  try {
    const ideas=await createIdeaRepository(supabase,ensureSession).listForExport(actor);
    if (!stillAdmin()) return;
    const clients = DB.clients.map(client=>{
      const amounts = financeEntries.get(client.id);
      return amounts ? {...client,fee:amounts.fee,paperFee:amounts.paper_fee,actualFee:amounts.actual_fee} : client;
    });
    const blob = new Blob([JSON.stringify({...DB,clients,ideas}, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = 'bingeberry-work-export.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch (error) {
    if (stillAdmin()) showToast(error.message || 'Workspace export failed. Nothing was downloaded.', 'error');
  } finally {
    pendingSaves.delete('workspace-export');button.disabled=false;button.textContent=label;
  }
}

function initApp() {
  const user = CURRENT_USER;
  byId('topbar-avatar').textContent = user.name.charAt(0).toUpperCase();
  byId('topbar-avatar').style.background = `${safeColor(user.color)}22`;
  byId('topbar-avatar').style.color = user.color;
  byId('topbar-name').textContent = user.name;

  const roleBadge = byId('topbar-role');
  roleBadge.textContent = user.role;
  roleBadge.className = `role-badge ${user.role}`;

  buildNavClientList();
  if (byId('nav-guidelines-item')) byId('nav-guidelines-item').style.display = visibleClients().length ? '' : 'none';
  restoreFocusTimer();

  document.querySelectorAll('[onclick="openTaskModal()"]').forEach((button) => {
    button.style.display = canCreateTask() ? '' : 'none';
  });
  document.querySelectorAll('[onclick="openClientModal()"]').forEach((button) => {
    button.style.display = canEdit() ? '' : 'none';
  });
  document.querySelectorAll('[onclick="openRecurringModal()"]').forEach((button) => {
    button.style.display = canEdit() ? '' : 'none';
  });
  document.querySelectorAll('[onclick="openGoalModal()"]').forEach((button) => {
    button.style.display = isAdmin() ? '' : 'none';
  });

  const lastPage=workspaceLocation.read(user.id);
  const saved=['week','month'].includes(lastPage?.page) ? {page:'tasks',taskView:lastPage.page} : lastPage;
  if (!saved || !showPage(saved.page,{...saved,historyMode:'replace'})) showPage(defaultWorkspacePage(),{historyMode:'replace'});
}

function bindBaseEvents() {
  bindTheme(document,()=>localStorage);
  window.addEventListener('popstate',event=>{
    if (!isInternalUser() || recoveringPassword || !byId('app').classList.contains('active')) return;
    workspaceHistory.restore(CURRENT_USER.id,event.state,location=>{
      const options = {...location,historyMode:'replace'};
      return showPage(knownPage(location?.page) ? location.page : defaultWorkspacePage(),options);
    });
  });
  document.querySelectorAll('[data-workspace-area]').forEach(button=>button.addEventListener('click',()=>{
    if(button.dataset.workspaceArea==='studio' && currentPage!=='studio'){
      showPage('studio',{clientId:currentPage==='client-ideas'?clientIdeas?.clientId:undefined});
    }
    else if(button.dataset.workspaceArea==='work' && currentPage==='studio')showPage(lastWorkLocation.page,lastWorkLocation);
  }));
  mobileNavigation ||= createMobileNavigation(document);
  document.addEventListener('click',(event) => {
    const filter=event.target.closest('[data-overview-filter]');
    if(filter){setOverviewTaskFilter(filter.dataset.overviewFilter);return;}
    const button = event.target.closest('[data-open-task]');
    if (!button) return;
    event.preventDefault();
    openTaskDetails(button.dataset.openTask,button);
  });
  byId('auth-user').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') byId('auth-pass').focus();
  });
  byId('auth-pass').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') doLogin();
  });
  document.querySelectorAll('.overlay').forEach((el) => {
    el.addEventListener('click', (event) => {
      if (event.target === el && el.dataset.dismissible !== 'false') el.classList.remove('open');
    });
  });
  document.addEventListener('keydown', (event) => {
    if (!CURRENT_USER) return;
    if (event.key === 'Escape' && selectingTasks && !document.querySelector('.overlay.open,dialog[open]')) setTaskSelectionMode(false);
    if (event.key === 'Escape') document.querySelectorAll('.overlay.open').forEach((el) => {
      if (el.dataset.dismissible !== 'false') el.classList.remove('open');
    });
    if ((event.metaKey || event.ctrlKey) && event.key === 'k' && canCreateTask()) {
      event.preventDefault();
      openTaskModal();
    }
  });
  document.addEventListener('change',event=>{
    if(event.target.id==='task-scope' && currentPage==='tasks') {
      resetTaskSelection();
      activeTaskView=taskViewOrDefault(event.target.value);
      renderTasksPage();renderFilterBar();rememberWorkspaceLocation('push');
    }
    if(event.target.matches('#c-type,#c-billing-model'))updateClientFormVisibility();
    if(event.target.matches('#client-directory-filter'))renderClients();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && CURRENT_USER) refreshWorkspaceFromUI({ silent: true }).catch((error) => console.error(error));
  });
}

async function bootstrap() {
  bindBaseEvents();
  setAuthMode('signin');

  if (!SUPABASE_READY) {
    byId('auth-submit-btn').disabled = true;
    byId('auth-toggle-btn').disabled = true;
    setAuthMessage('Create supabase/config.js with your Supabase URL and anon key to start.', 'error');
    return;
  }

  const runtimeIssue = authRuntimeIssue();
  if (runtimeIssue) {
    byId('auth-submit-btn').disabled = true;
    byId('auth-toggle-btn').disabled = true;
    byId('auth-forgot-btn').disabled = true;
    setAuthMessage(`${runtimeIssue} Run npm start from this project and open http://127.0.0.1:4174.`, 'error');
    return;
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    setAuthMessage(sessionError.message);
    return;
  }

  if (sessionData.session?.user) {
    if (recoveringPassword) {
      showAuthScreen();
      setAuthMode('recovery', { email: sessionData.session.user.email || '', lockEmail: true });
    } else {
      await hydrateFromSession(sessionData.session.user);
    }
  } else {
    showAuthScreen();
  }

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') recoveringPassword = true;
    if (recoveringPassword && session?.user) {
      // Session refresh and INITIAL_SESSION must not bypass the password form
      // or erase a password the user is currently typing.
      if (authMode !== 'recovery') {
        showAuthScreen();
        setAuthMode('recovery', { email: session.user.email || '', lockEmail: true });
      }
      return;
    }
    if (session?.user) {
      // Supabase can emit SIGNED_IN again when the tab regains focus.
      // Only initialize for a genuinely new user, outside the auth callback lock.
      if (CURRENT_USER?.id === session.user.id) return;
      setTimeout(() => {
        if (!recoveringPassword && CURRENT_USER?.id !== session.user.id) {
          hydrateFromSession(session.user);
        }
      }, 0);
    } else {
      recoveringPassword = false;
      showAuthScreen();
    }
  });
}

Object.assign(window, {
  doLogin,
  requestPasswordReset,
  retryWorkspaceLoad,
  toggleMobileMenu,
  toggleMobileQuickAdd,
  toggleMobileFilters,
  doLogout,
  toggleAuthMode: () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin'),
  closeSignupConfirmation,
  resendSignupConfirmation,
  changeChecklistMonth,
  showPage,
  openTaskView,
  setFilter,
  setTaskLayout,
  setTaskAudience,
  openTaskModal,
  editTask,
  saveTask,
  saveQuickTask,
  deleteTask,
  setTaskSelectionMode,
  selectTaskForDeletion,
  toggleSelectAllTasks,
  deleteSelectedTasks,
  toggleDone,
  cycleStatus,
  cyclePriority,
  moveMyTask,
  openClientModal,
  openClientFinances,
  editClient,
  saveClient,
  deleteClient,
  moveClient,
  openUserModal,
  editUser,
  saveUser,
  openGoalModal,
  addGoalMetricRow,
  editGoal,
  saveGoal,
  adjustGoalMetric,
  deleteGoal,
  openRecurringModal,
  editRecurring,
  saveRecurring,
  deleteRecurring,
  addReminderRow,
  addTimelineRow,
  saveFocusPresets,
  startFocusTimer,
  pauseFocusTimer,
  resetFocusTimer,
  setFocusRunningView,
  setTaskViewSort,
  moveTaskInView,
  saveMyPassword,
  saveCalUrl,
  exportData,
  openModal,
  closeModal,
  toggleChecklist,
  refreshWorkspaceFromUI,
});

bootstrap();
