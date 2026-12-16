export const TASK_VIEWS = {
  all: 'All Tasks', today: 'Today', week: 'This Week', month: 'This Month',
  overdue: 'Overdue', priority: 'High Priority',
};

export function matchesTaskView(task, view, today) {
  if (view === 'today') return task.due === today;
  if (view === 'overdue') return Boolean(task.due && task.due < today && task.status !== 'done');
  if (view === 'priority') return task.priority === 'High' && task.status !== 'done';
  if (view === 'month') return Boolean(task.due?.startsWith(today.slice(0,7)));
  if (view === 'week') {
    const start = new Date(`${today}T00:00:00`);
    start.setDate(start.getDate() - (start.getDay()+6)%7);
    const end = new Date(start);end.setDate(end.getDate()+7);
    const due = new Date(`${task.due}T00:00:00`);
    return due >= start && due < end;
  }
  return true;
}

export function overviewTaskGroups(tasks,today) {
  const all=tasks.filter(task=>task.status!=='done')
    .sort((a,b)=>(a.due||'9999-12-31').localeCompare(b.due||'9999-12-31'));
  return {
    overdue:all.filter(task=>matchesTaskView(task,'overdue',today)),
    week:all.filter(task=>task.due>=today && matchesTaskView(task,'week',today)),
    all,
  };
}
