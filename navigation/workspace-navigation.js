export function createWorkspaceNavigation({ document, getStorage, onPage, onTaskView }) {
  const root = document.getElementById('workspace-navigation');
  let owner;
  let location = '';
  const groups = () => [...root.querySelectorAll('details[data-nav-group]')];
  root.addEventListener('toggle', (event) => {
    if (!event.target.matches('details[data-nav-group]') || !owner) return;
    try { getStorage().setItem(`bb-navigation-${owner}`, JSON.stringify(Object.fromEntries(groups().map(group => [group.dataset.navGroup,group.open])))); } catch { /* Navigation works without persistent storage. */ }
  }, true);
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-page]');
    if (!button) return;
    if (button.dataset.taskView) onTaskView(button.dataset.taskView);
    else onPage(button.dataset.page);
  });
  return {
    sync({ userId, page, taskView }) {
      const navPage=['client-ideas','guidelines'].includes(page)?'clients':page;
      if (owner !== userId) {
        owner = userId;location='';
        let saved = {};
        try { saved = JSON.parse(getStorage().getItem(`bb-navigation-${owner}`) || '{}') || {}; } catch { /* Use defaults for invalid/local-only preferences. */ }
        groups().forEach(group => { group.open = saved[group.dataset.navGroup] ?? group.dataset.defaultOpen === 'true'; });
      }
      const key = `${page}:${taskView}`;
      root.querySelectorAll('button[data-page]').forEach(button => {
        const active = button.dataset.page === navPage && (!button.dataset.taskView || button.dataset.taskView === taskView);
        button.classList.toggle('active',active);
        if (active) {
          button.setAttribute('aria-current','page');
          if (location !== key) {
            let group = button.closest('details');
            while (group && root.contains(group)) { group.open=true;group=group.parentElement.closest('details'); }
          }
        } else button.removeAttribute('aria-current');
      });
      location=key;
    },
  };
}
