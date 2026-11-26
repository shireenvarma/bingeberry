import { escapeTaskText as escape } from './task-content.js';
import { bindSurfaceDrag, scrollDragEdge } from './task-dnd.js';

export const BOARD_STATUSES = [
  ['todo', 'To Do'], ['progress', 'In Progress'], ['review', 'In Review'],
  ['blocked', 'Blocked'], ['done', 'Completed'],
];

const laneStates = new WeakMap();
function groupTasks(tasks, assignees) {
  const lanes = new Map();
  for (const task of tasks) {
    const people = assignees(task);
    for (const person of people.length ? people : [{id:'unassigned',name:'Unassigned'}]) {
      if (!lanes.has(person.id)) lanes.set(person.id,{...person,tasks:[]});
      lanes.get(person.id).tasks.push(task);
    }
  }
  return [...lanes.values()].sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function renderTaskBoard(container, config) {
  container.__clearBoardDrag?.();
  container.__boardConfig = config;
  const { tasks, canMove, brands, owners, dueLabel, isOverdue, isPending, assignees, currentAssignee } = config;
  const scrollLeft = container.scrollLeft;
  const focusedId = container.contains(container.ownerDocument.activeElement)
    ? container.ownerDocument.activeElement.closest('[data-task-id]')?.dataset.taskId : null;
  const focusedLane = container.contains(container.ownerDocument.activeElement)
    ? container.ownerDocument.activeElement.closest('[data-board-lane]')?.dataset.boardLane : null;
  const focusSummary = container.ownerDocument.activeElement?.matches('.board-lane > summary');
  const state = laneStates.get(container);
  const positions = state && state.userId === currentAssignee ? state.positions : new Map();
  if (state?.positions===positions) {
    for (const lane of container.querySelectorAll('[data-board-lane]')) {
      const scroll = lane.open ? lane.lastElementChild.scrollLeft : positions.get(lane.dataset.boardLane)?.scroll || 0;
      positions.set(lane.dataset.boardLane,{open:lane.open,scroll});
    }
  }
  laneStates.set(container,{userId:currentAssignee,positions});
  const columns = (items) => BOARD_STATUSES.map(([status, label]) => {
    const cards = items.filter((task) => task.status === status);
    return `<section class="board-column board-${status}" data-board-status="${status}" aria-label="${label}">
      <header class="board-column-header"><h3>${label}</h3><span class="board-count">${cards.length}</span></header>
      <div class="board-card-list">${cards.map((task) => {
        const pending = isPending(task);
        const editable = canMove(task);
        return `<article class="board-card" data-task-id="${escape(task.id)}" aria-busy="${pending}" draggable="${editable && !pending}">
          <div class="board-card-top"><span class="board-brand">${escape(brands(task))}</span></div>
          <button type="button" class="task-open-button board-card-title" data-open-task="${escape(task.id)}">${escape(task.name)}</button>
          <div class="board-card-meta"><span class="board-priority" data-priority="${escape(task.priority)}">${escape(task.priority)}</span><span class="board-due${isOverdue(task) ? ' board-overdue' : ''}">${escape(dueLabel(task))}</span></div>
          <p class="board-owners">${escape(owners(task))}</p>
          ${editable ? `<label class="board-move-label">Move to<select class="form-control board-move" aria-label="Move ${escape(task.name)} to status" ${pending ? 'disabled' : ''}>${BOARD_STATUSES.map(([value, text]) => `<option value="${value}"${value === status ? ' selected' : ''}>${text}</option>`).join('')}</select></label>` : '<span class="board-readonly">View only</span>'}
        </article>`;
      }).join('') || '<p class="board-empty">No tasks here</p>'}</div>
    </section>`;
  }).join('');
  container.toggleAttribute('data-grouped',Boolean(assignees));
  if (assignees) {
    const lanes = groupTasks(tasks,assignees);
    container.innerHTML = lanes.map(({id,name,tasks:items}) => {
      const open = positions.get(id)?.open;
      return `<details class="board-lane" data-board-lane="${escape(id)}"${open?' open':''}>
        <summary><strong>${escape(name)}</strong><span class="board-count">${items.length} tasks</span></summary>
        <div class="board-lane-columns">${columns(items)}</div>
      </details>`;
    }).join('') || '<p class="board-empty">No tasks match this view.</p>';
    for (const lane of container.querySelectorAll('[data-board-lane][open]')) {
      lane.lastElementChild.scrollLeft = positions.get(lane.dataset.boardLane)?.scroll ?? 0;
    }
  } else container.innerHTML = columns(tasks);
  container.scrollLeft = scrollLeft;
  const lane = [...container.querySelectorAll('[data-board-lane]')].find(el=>el.dataset.boardLane===focusedLane);
  if (focusSummary) lane?.querySelector('summary')?.focus({preventScroll:true});
  if (focusedId) {
    const card = [...(lane || container).querySelectorAll('[data-task-id]')].find((item) => item.dataset.taskId === focusedId);
    const focusTarget = card?.querySelector('.board-move:not(:disabled), [data-open-task]') || container.ownerDocument.getElementById('task-view-board');
    focusTarget?.focus({ preventScroll: true });
  }
  if (container.dataset.boardBound) return;
  container.dataset.boardBound = 'true';
  async function move(id, status) {
    const current = container.__boardConfig;
    const task = current.tasks.find((item) => item.id === id);
    if (!task || !current.canMove(task) || current.isPending(task) || task.status === status || !BOARD_STATUSES.some(([value]) => value === status)) return;
    await current.onMove(id, status);
  }
  container.addEventListener('change', async (event) => {
    if (!event.target.matches('.board-move')) return;
    const select = event.target;
    const card = select.closest('[data-task-id]');
    const previous = container.__boardConfig.tasks.find((task) => task.id === card.dataset.taskId)?.status;
    const status = select.value;
    select.disabled = true;
    try { await move(card.dataset.taskId, status); }
    finally { if (select.isConnected) { select.value = previous; select.disabled = false; } }
  });
  const laneOf = el => el.closest('[data-board-lane]');
  const scrollerOf = card => laneOf(card)?.lastElementChild || container;
  let highlighted = null;
  container.__clearBoardDrag = bindSurfaceDrag(container, '.board-card[draggable="true"]', {
    findTarget(card, hit) {
      const column = hit?.closest('[data-board-status]');
      return column && laneOf(column) === laneOf(card) ? column : null;
    },
    paint(card, column) {
      card.classList.add('board-drag-source');
      scrollerOf(card).classList.add('board-dragging');
      if (highlighted === column) return;
      highlighted?.classList.remove('board-drop-target');
      column?.classList.add('board-drop-target');
      highlighted = column;
    },
    clear(card) {
      card.classList.remove('board-drag-source');
      scrollerOf(card).classList.remove('board-dragging');
      highlighted?.classList.remove('board-drop-target');
      highlighted = null;
    },
    drop: (card, column) => move(card.dataset.taskId, column.dataset.boardStatus),
    scroll: (card, point) => scrollDragEdge(scrollerOf(card), 'x', point),
  });
}
