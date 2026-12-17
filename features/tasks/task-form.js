import {escapeTaskText as e} from '../../task-content.js';
import {CALENDAR_COLORS,calendarColor} from '../planner/calendar-options.js';

export function mountTaskPicker(root,{options,selected=[],label,noun,locked=false,empty}) {
  const sorted=[...options].sort((a,b)=>a.label.localeCompare(b.label));
  const byId=new Map(sorted.map(item=>[item.id,item]));
  const ids=new Set(selected.filter(id=>byId.has(id)));
  root.innerHTML=`<div class="task-picker-chips"></div>${locked?'':sorted.length?`
    <details class="task-picker-menu">
      <summary class="btn btn-ghost btn-sm">Add ${e(noun)}</summary>
      <div class="task-picker-panel">
        <input type="search" class="form-control" aria-label="Search ${e(label.toLowerCase())}" placeholder="Search ${e(label.toLowerCase())}" autocomplete="off">
        <div class="task-picker-options" role="group" aria-label="${e(label)} results"></div>
        <p class="form-hint" role="status" data-picker-status></p>
      </div>
    </details>`:`<p class="form-hint">${e(empty||`No ${label.toLowerCase()} available.`)}</p>`}`;
  const chips=root.querySelector('.task-picker-chips');
  const menu=root.querySelector('details');
  const summary=menu?.querySelector('summary');
  const search=menu?.querySelector('input');
  const results=menu?.querySelector('.task-picker-options');
  const status=menu?.querySelector('[data-picker-status]');
  function renderChips() {
    chips.innerHTML=[...ids].map(id=>`<span class="task-picker-chip">${e(byId.get(id).label)}${locked?'':
      ` <button type="button" data-picker-remove="${e(id)}" aria-label="Remove ${e(byId.get(id).label)}">&#215;</button>`}</span>`).join('');
  }
  function renderResults() {
    const query=search.value.trim().toLowerCase();
    const matched=sorted.filter(item=>`${item.label} ${item.search||''}`.toLowerCase().includes(query));
    results.innerHTML=matched.slice(0,40).map(item=>`<button type="button" data-picker-option="${e(item.id)}" aria-pressed="${ids.has(item.id)}">${e(item.label)}</button>`).join('');
    status.textContent=matched.length>40?'Showing the first 40 matches. Type to narrow the list.':!matched.length?'No matches.':'';
  }
  function change(id,select) {
    if(locked||!byId.has(id))return;
    if(select)ids.add(id);else ids.delete(id);
    renderChips();
    const option=[...(results?.children||[])].find(button=>button.dataset.pickerOption===id);
    option?.setAttribute('aria-pressed',String(select));
    root.dispatchEvent(new root.ownerDocument.defaultView.Event('change',{bubbles:true}));
  }
  chips.onclick=event=>{
    const button=event.target.closest('[data-picker-remove]');
    if(!button)return;
    change(button.dataset.pickerRemove,false);
    (menu.open?search:summary).focus();
  };
  if(menu) {
    renderResults();
    search.oninput=renderResults;
    menu.ontoggle=()=>{if(menu.open)search.focus();};
    menu.onfocusout=event=>{if(event.relatedTarget&&!root.contains(event.relatedTarget))menu.open=false;};
    results.onclick=event=>{
      const option=event.target.closest('[data-picker-option]');
      if(option)change(option.dataset.pickerOption,!ids.has(option.dataset.pickerOption));
    };
    menu.onkeydown=event=>{
      if(!menu.open)return;
      if(event.key==='Escape') {
        event.preventDefault();event.stopPropagation();menu.open=false;summary.focus();return;
      }
      const buttons=[...results.children];
      const index=buttons.indexOf(event.target);
      if(event.key==='ArrowDown'&&(index>=0||event.target===search)&&buttons.length) {
        event.preventDefault();buttons[Math.min(index+1,buttons.length-1)].focus();
      } else if(event.key==='ArrowUp'&&index>=0) {
        event.preventDefault();(buttons[index-1]||search).focus();
      } else if(event.key==='Enter'&&event.target===search&&buttons.length===1) {
        event.preventDefault();buttons[0].click();
      }
    };
  }
  renderChips();
  return {get values(){return [...ids];}};
}

export function renderTaskColors(root,value) {
  const active=calendarColor(value);
  root.innerHTML=Object.entries({'':'Default',...CALENDAR_COLORS}).map(([color,label])=>
    `<label class="task-color-option" data-color="${color}">
      <input class="sr-only" type="radio" name="task-calendar-color" value="${color}"${color===active?' checked':''}>
      <span><i aria-hidden="true"></i>${label}</span>
    </label>`).join('');
}
