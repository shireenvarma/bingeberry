import {escapeTaskText as escape} from '../../task-content.js';

export function canReviewLogin(user,now=Date.now()) {
  return !user.loginDeletedAt&&!(user.loginPurgeAt&&Date.parse(user.loginPurgeAt)<=now);
}

export function createPeopleDirectory({root,getContext,onEdit,onRemove}) {
  let status='current',search='',limit=50;
  let renderedAdmin=null;
  function rows() {
    const context=getContext();
    const people=context.users.filter(user=>['admin','manager','team'].includes(user.role)
      &&(status==='removed'?Boolean(user.removedAt):!user.removedAt&&(status==='current'||(status==='active'?user.approved:!user.approved)))
      &&`${user.name} ${user.email}`.toLowerCase().includes(search.toLowerCase()));
    root.querySelector('[data-people-count]').textContent=`${people.length>limit?`${limit} of `:''}${people.length} ${people.length===1?'person':'people'}`;
    root.querySelector('[data-people-more]').hidden=people.length<=limit;
    root.querySelector('tbody').innerHTML=people.slice(0,limit).map(user=>{
      const reviewable=canReviewLogin(user);
      const access=user.loginDeletedAt?'Login deleted':!reviewable?'Login deletion due':user.removedAt?'Removed':user.approved?'Active':'Pending approval';
      const deadline=user.loginPurgeAt&&reviewable?new Date(user.loginPurgeAt).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'';
      return `<tr>
      <td data-label="Person"><strong>${escape(user.name)}</strong><span class="people-email">${escape(user.email||(user.loginDeletedAt?'History only':'No email'))}</span></td>
      <td data-label="Role">${escape({admin:'Admin',manager:'Manager',team:'Team member'}[user.role])}</td>
      <td data-label="Access"><span class="people-status ${user.removedAt||!user.approved?'inactive':''}">${access}</span>${deadline?`<span class="people-email">Restore before ${escape(deadline)}</span>`:''}</td>
      <td data-label="Actions"><div class="people-actions">${context.isAdmin&&reviewable?`<button class="btn btn-ghost btn-sm" type="button" data-person-edit="${escape(user.id)}">${user.removedAt?'Review access':'Edit'}</button>
      ${!user.removedAt&&user.id!==context.userId?`<button class="btn btn-danger btn-sm" type="button" data-person-remove="${escape(user.id)}">Remove access</button>`:''}`:'<span class="people-muted">View only</span>'}</div></td>
      </tr>`;
    }).join('')||'<tr><td colspan="4" class="people-empty">No people match these filters.</td></tr>';
  }
  root.addEventListener('input',event=>{if(event.target.matches('[data-people-search]')){search=event.target.value;limit=50;rows();}});
  root.addEventListener('change',event=>{if(event.target.matches('[data-people-status]')){status=event.target.value;limit=50;rows();}});
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button)return;
    if(button.matches('[data-people-more]')){limit+=50;rows();}
    if(button.dataset.personEdit)onEdit(button.dataset.personEdit);
    if(button.dataset.personRemove)onRemove(button.dataset.personRemove);
  });
  function render() {
    const context=getContext();
    if(root.querySelector('tbody')&&renderedAdmin===context.isAdmin){rows();return;}
    renderedAdmin=context.isAdmin;
    root.innerHTML=`<div class="people-toolbar">
      <label class="sr-only" for="people-search">Search people</label><input class="form-control" id="people-search" data-people-search type="search" placeholder="Search name or email" value="${escape(search)}">
      <label class="sr-only" for="people-status">Filter access</label><select class="form-control" id="people-status" data-people-status>${[['current','Current people'],['active','Active'],['pending','Pending approval'],['removed','Removed']].map(([value,label])=>`<option value="${value}"${status===value?' selected':''}>${label}</option>`).join('')}</select></div>
      <p class="people-summary" data-people-count></p><div class="people-table-wrap"><table class="people-table"><thead><tr><th>Person</th><th>Role</th><th>Access</th><th>Actions</th></tr></thead><tbody></tbody></table></div><button class="btn btn-ghost people-more" type="button" data-people-more hidden>Show more people</button>`;
    rows();
  }
  return {show:render,reset(){status='current';search='';limit=50;renderedAdmin=null;root.replaceChildren();}};
}
