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
