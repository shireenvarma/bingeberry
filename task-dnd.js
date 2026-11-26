const HOLD_MS = 320;
const SWIPE_THRESHOLD = 8;
const NATIVE_CONTROLS = 'input, select, textarea, label, a, button:not([data-open-task]), [onclick], [contenteditable="true"]';

export function scrollDragEdge(scroller, axis, point) {
  if (!scroller) return false;
  const rect = scroller.getBoundingClientRect();
  const horizontal = axis === 'x';
  const viewport = scroller.ownerDocument.defaultView;
  const start = Math.max(0, horizontal ? rect.left : rect.top);
  const end = Math.min(horizontal ? viewport.innerWidth : viewport.innerHeight, horizontal ? rect.right : rect.bottom);
  const position = horizontal ? point.clientX : point.clientY;
  if (position < start || position > end || end - start < 120) return false;
  const by = position < start + 48 ? -16 : position > end - 48 ? 16 : 0;
  const property = horizontal ? 'scrollLeft' : 'scrollTop';
  const before = scroller[property];
  scroller[property] += by;
  return scroller[property] !== before;
}

// A drag starts on the surface, but its form controls keep their normal behavior.
export function bindSurfaceDrag(root, selector, { findTarget, paint, clear, drop, scroll }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let source = null;
  let touch = null;
  let frame = 0;
  let controlPressed = false;
  const reset = () => {
    if (touch) win.clearTimeout(touch.timer);
    if (frame) win.cancelAnimationFrame(frame);
    if (source) clear(source);
    source = touch = null;
    frame = 0;
  };
  const start = (element) => {
    source = element;
    paint(source, null);
  };
  const finish = (target, point) => {
    const item = source;
    reset();
    if (target) return drop(item, target, point);
  };
  root.addEventListener('pointerdown', event => {
    controlPressed = Boolean(event.target.closest(NATIVE_CONTROLS));
  });
  root.addEventListener('dragstart', event => {
    const item = event.target.closest(selector);
    if (touch || controlPressed || !item || event.target.closest(NATIVE_CONTROLS)) {
      event.preventDefault();
      return;
    }
    start(item);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', item.dataset.taskId);
    }
  });
  root.addEventListener('dragover', event => {
    if (!source || touch) return;
    scroll?.(source, event);
    const target = findTarget(source, event.target);
    paint(source, target, event);
    if (!target) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  });
  root.addEventListener('drop', async event => {
    if (!source || touch) return;
    const target = findTarget(source, event.target);
    if (target) event.preventDefault();
    await finish(target, event);
  });
  root.addEventListener('dragend', reset);

  const previewTouch = () => {
    frame = 0;
    if (!source || !touch) return;
    const point = touch.point;
    const scrolling = touch.moved && scroll?.(source, point);
    paint(source, findTarget(source, doc.elementFromPoint(point.clientX, point.clientY)), point);
    if (scrolling) frame = win.requestAnimationFrame(previewTouch);
  };
  const changedPoint = event => Array.from(event.changedTouches).find(point => point.identifier === touch?.id);
  root.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) { if (touch) reset(); return; }
    const item = event.target.closest(selector);
    if (source || !item || event.target.closest(NATIVE_CONTROLS)) return;
    const point = event.changedTouches[0];
    touch = { id: point.identifier, point, moved: false, timer: win.setTimeout(() => {
      start(item);
      previewTouch();
    }, HOLD_MS) };
  }, { passive: true });
  root.addEventListener('touchmove', event => {
    const point = changedPoint(event);
    if (!point) return;
    if (!source) {
      if (Math.hypot(point.clientX - touch.point.clientX, point.clientY - touch.point.clientY) > SWIPE_THRESHOLD) reset();
      return;
    }
    if (!event.cancelable) { reset(); return; }
    event.preventDefault();
    touch.point = point;
    touch.moved = true;
    if (!frame) previewTouch();
  }, { passive: false });
  root.addEventListener('touchend', async event => {
    const point = changedPoint(event);
    if (!point) return;
    if (!source) { reset(); return; }
    event.preventDefault(); // A hold-and-drag must not also open the task.
    await finish(touch.moved ? findTarget(source, doc.elementFromPoint(point.clientX, point.clientY)) : null, point);
  }, { passive: false });
  root.addEventListener('touchcancel', () => { if (touch) reset(); });
  root.addEventListener('contextmenu', event => { if (touch) event.preventDefault(); });
  return reset;
}

const REORDERABLE_ROW = 'tr[data-task-id][draggable="true"]';

function getDropPlacement(row, clientY) {
  const rect = row.getBoundingClientRect();
  return clientY > rect.top + rect.height / 2 ? 'after' : 'before';
}

const tableBindings = new WeakMap();
export function attachTaskDragAndDrop(container, config) {
  if (!container) return;
  const existing = tableBindings.get(container);
  if (existing) {
    existing.reset();
    existing.config = config;
    return;
  }
  const binding = { config };
  tableBindings.set(container, binding);
  const move = (source, target, placement) => {
    const current = binding.config;
    if (current.enabled) return current.onMove(source.dataset.taskId, target.dataset.taskId, placement, current.viewKey);
  };
  let highlighted = null;
  const clearTarget = () => {
    highlighted?.classList.remove('task-row-drop-before', 'task-row-drop-after');
    highlighted = null;
  };
  binding.reset = bindSurfaceDrag(container, REORDERABLE_ROW, {
    findTarget(source, hit) {
      const row = hit?.closest(REORDERABLE_ROW);
      return row !== source && row?.parentElement === container ? row : null;
    },
    paint(source, target, point) {
      clearTarget();
      source.classList.add('task-row-drag-source');
      if (target) target.classList.add(`task-row-drop-${getDropPlacement(target, point.clientY)}`);
      highlighted = target;
    },
    clear(source) {
      source.classList.remove('task-row-drag-source');
      clearTarget();
    },
    drop: (source, target, point) => move(source, target, getDropPlacement(target, point.clientY)),
    scroll: (_source, point) => scrollDragEdge(container.closest('main'), 'y', point),
  });
  container.addEventListener('keydown', async event => {
    const title = event.target.closest('[data-open-task]');
    const row = title?.closest(REORDERABLE_ROW);
    if (!row || !binding.config.enabled || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const rows = [...container.querySelectorAll(REORDERABLE_ROW)];
    const down = event.key === 'ArrowDown';
    const target = rows[rows.indexOf(row) + (down ? 1 : -1)];
    if (target) {
      await move(row, target, down ? 'after' : 'before');
      [...container.querySelectorAll(REORDERABLE_ROW)].find(item => item.dataset.taskId === row.dataset.taskId)
        ?.querySelector('[data-open-task]')?.focus({ preventScroll: true });
    }
  });
}
