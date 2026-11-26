const key = 'bb-workspace-location';

export function createWorkspaceLocation(getStorage) {
  return {
    read(userId) {
      if (!userId) return null;
      try {
        const saved = JSON.parse(getStorage().getItem(key));
        return saved?.userId === userId && typeof saved.location?.page === 'string' ? saved.location : null;
      } catch { return null; }
    },
    save(userId, location) {
      if (!userId) return;
      try {
        getStorage().setItem(key, JSON.stringify({userId, location}));
      } catch { /* Navigation still works without session storage. */ }
    },
  };
}

export function createWorkspaceHistory(browser) {
  const {history} = browser;
  let active = null;
  const ownedEntry = (state, userId) => state?.[key]?.userId === userId ? state[key] : null;
  return {
    write(userId, location, mode) {
      const previous = ownedEntry(history.state,userId);
      if (previous && JSON.stringify(previous.location) === JSON.stringify(location)) {
        active = previous;
        return;
      }
      const push = Boolean(previous && mode === 'push');
      const entry = {userId,index:(history.state?.[key]?.index ?? 0) + Number(push),location};
      history[push ? 'pushState' : 'replaceState']({...history.state,[key]:entry},'');
      active = entry;
    },
    restore(userId, state, navigate) {
      if (!userId) return;
      const target = ownedEntry(state,userId);
      const previous = active?.userId === userId ? active : null;
      if (target && previous?.index === target.index) return; // Returning after a rejected Back/Forward.
      if (navigate(target?.location) || !previous || !target) return;
      history.go(previous.index - target.index);
    },
  };
}
