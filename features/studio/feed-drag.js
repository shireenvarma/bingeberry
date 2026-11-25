export function bindFeedDrag(root,{signal,onDrop}) {
  const document=root.ownerDocument;
  const options={signal};
  const tileFor=element=>element?.closest?.('[data-studio-feed-tile]');
  const movable=tile=>tile?.hasAttribute('data-studio-movable');
  const tileAt=(x,y)=>tileFor(document.elementFromPoint(x,y));
  let source=null,gesture=null,hover=null,ignoreClick=false;

  function highlight(tile) {
    if(!tile || tile===source || !root.contains(tile) || (!movable(tile) && !tile.hasAttribute('data-studio-grid-add')))tile=null;
    if(hover===tile)return;
    hover?.removeAttribute('data-feed-drop');
    hover=tile;
    hover?.setAttribute('data-feed-drop','');
  }
  function announce(message) {
    const hint=root.querySelector('[data-studio-feed-hint]');
    if(hint)hint.textContent=message;
  }
  function clearSelection() {
    highlight(null);
    source?.removeAttribute('data-feed-picked');
    source=null;
    announce('');
  }
  function endGesture() {
    const active=gesture;
    gesture=null;
    if(!active)return;
    clearTimeout(active.timer);
    if(active.kind==='pointer' && active.tile.hasPointerCapture?.(active.id))active.tile.releasePointerCapture(active.id);
  }
  function reset() {
    endGesture();
    clearSelection();
  }
  function pick(tile) {
    clearSelection();
    source=tile;
    tile.setAttribute('data-feed-picked','');
    announce('Choose another post to swap dates, or an empty tile to pick a new date. Escape cancels.');
  }
  function drop(tile) {
    if(!source || !tile || tile===source || !root.contains(tile)) {reset();return;}
    const id=source.dataset.studioFeedTile,target=tile.dataset.studioFeedTile || null;
    reset();
    onDrop(id,target);
  }
  function start(kind,id,x,y,tile) {
    gesture={kind,id,x,y,tile,dragging:false,timer:undefined};
  }
  function moved(x,y) {return Math.hypot(x-gesture.x,y-gesture.y)>=7;}
  function beginDrag() {
    gesture.dragging=true;
    pick(gesture.tile);
  }

  root.addEventListener('pointerdown',event=>{
    if(event.button!==0 || event.isPrimary===false)return;
    ignoreClick=false;
    if(gesture || event.pointerType==='touch')return;
    const tile=tileFor(event.target);
    if(!movable(tile))return;
    start('pointer',event.pointerId,event.clientX,event.clientY,tile);
    tile.setPointerCapture?.(event.pointerId);
  },options);
  const matchesPointer=event=>gesture?.kind==='pointer' && gesture.id===event.pointerId;
  root.addEventListener('pointermove',event=>{
    if(!matchesPointer(event))return;
    if(!gesture.dragging) {
      if(!moved(event.clientX,event.clientY))return;
      beginDrag();
    }
    highlight(tileAt(event.clientX,event.clientY));
  },options);
  root.addEventListener('pointerup',event=>{
    if(!matchesPointer(event))return;
    if(!gesture.dragging){endGesture();return;}
    ignoreClick=true;
    drop(tileAt(event.clientX,event.clientY));
  },options);
  for(const name of ['pointercancel','lostpointercapture']) {
    root.addEventListener(name,event=>{if(matchesPointer(event))reset();},options);
  }

  // Intercept touch scrolling only after a deliberate hold, not when the user swipes the grid.
  root.addEventListener('touchstart',event=>{
    if(event.touches.length!==1) {if(gesture?.kind==='touch')reset();return;}
    const tile=tileFor(event.target);
    if(gesture || !movable(tile))return;
    const touch=event.touches[0];
    start('touch',touch.identifier,touch.clientX,touch.clientY,tile);
    gesture.timer=setTimeout(beginDrag,320);
  },{signal,passive:true});
  const changedTouch=event=>gesture?.kind==='touch' &&
    Array.from(event.changedTouches).find(touch=>touch.identifier===gesture.id);
  root.addEventListener('touchmove',event=>{
    const touch=changedTouch(event);
    if(!touch)return;
    if(!gesture.dragging) {if(moved(touch.clientX,touch.clientY))reset();return;}
    if(!event.cancelable){reset();return;}
    event.preventDefault();
    highlight(tileAt(touch.clientX,touch.clientY));
  },{signal,passive:false});
  root.addEventListener('touchend',event=>{
    const touch=changedTouch(event);
    if(!touch)return;
    if(!gesture.dragging){endGesture();return;}
    event.preventDefault();
    ignoreClick=true;
    const tile=tileAt(touch.clientX,touch.clientY);
    if(tile===source && !moved(touch.clientX,touch.clientY))endGesture();
    else drop(tile);
  },{signal,passive:false});
  root.addEventListener('touchcancel',event=>{if(changedTouch(event))reset();},options);
  root.addEventListener('contextmenu',event=>{
    if(gesture?.kind==='touch' && tileFor(event.target)===gesture.tile)event.preventDefault();
  },options);

  root.addEventListener('click',event=>{
    const tile=tileFor(event.target);
    if(tile && event.detail>0 && ignoreClick) {
      ignoreClick=false;event.stopImmediatePropagation();event.preventDefault();return;
    } else if(source && tile) {
      event.stopImmediatePropagation();event.preventDefault();drop(tile);
    } else if(source)reset();
  },{signal,capture:true});
  root.addEventListener('keydown',event=>{
    if(event.key==='Escape' && source) {
      event.preventDefault();
      if(gesture?.dragging)ignoreClick=true;
      reset();return;
    }
    if(event.key.toLowerCase()!=='m' || event.repeat || event.altKey || event.ctrlKey || event.metaKey || gesture)return;
    const tile=tileFor(event.target);
    if(movable(tile)) {
      event.preventDefault();
      if(source===tile)reset();
      else pick(tile);
    }
  },options);
  signal?.addEventListener('abort',reset,{once:true});
  return {reset};
}
