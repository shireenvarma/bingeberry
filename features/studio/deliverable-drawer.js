import {artworkExtension,isDriveLink,isPlanningDate} from './model.js';
import {studioDrawer} from './view.js';

export function createDeliverableDrawer({document,save,onSaved}) {
  const browser=document.defaultView;
  const dialog=document.createElement('dialog');
  dialog.className='studio-drawer';
  dialog.setAttribute('aria-labelledby','studio-drawer-title');
  document.body.append(dialog);
  let request=null,source=null,dirty=false,busy=false,preview='';
  const warn=event=>{event.preventDefault();event.returnValue=true;};
  function clearPreview(){if(preview)browser.URL.revokeObjectURL(preview);preview='';}
  function close(force=false) {
    if(!force && (busy || (dirty && !browser.confirm('Discard your unsaved content?'))))return;
    request=null;busy=false;dirty=false;
    dialog.close();dialog.replaceChildren();clearPreview();
    browser.removeEventListener('beforeunload',warn);
    if(source?.isConnected)source.focus({preventScroll:true});
    source=null;
  }
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('click',event=>{
    if(event.target===dialog || event.target.closest('[data-studio-action="close"]'))close();
  });
  dialog.addEventListener('input',()=>{
    dirty=true;browser.addEventListener('beforeunload',warn);
  });
  dialog.addEventListener('change',event=>{
    const target=event.target;
    const thumbnail=dialog.querySelector('[data-studio-preview]');
    if(target.name==='kind')thumbnail.dataset.format=target.value;
    if(target.name==='artwork'){
      clearPreview();
      const file=target.files[0];
      if(artworkExtension(file))preview=browser.URL.createObjectURL(file);
      const img=thumbnail.querySelector('img');
      if(preview)img.src=preview;
      else img.removeAttribute('src');
      thumbnail.hidden=!preview;
    }
  });
  dialog.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!request || busy)return;
    const current=request;
    const {title,kind,date,caption,drive,artwork}=event.target.elements;
    const error=dialog.querySelector('[data-studio-error]');
    if(!title.value.trim() || !isPlanningDate(date.value) || !artworkExtension(artwork.files[0])){
      error.textContent='Enter a title, planned date and JPG, PNG or WebP cover.';
      return;
    }
    if(drive.value.trim()&&!isDriveLink(drive.value.trim())){
      error.textContent='Enter a valid Google Drive link, or leave it blank.';
      return;
    }
    const post={...current.post,title:title.value.trim(),kind:kind.value,planned_on:date.value,
      caption:caption.value,drive_url:drive.value.trim()};
    const controls=[...dialog.querySelectorAll('button,input,textarea,select')].filter(el=>!el.disabled);
    const file=artwork.files[0];
    busy=true;browser.addEventListener('beforeunload',warn);error.textContent='Saving...';
    controls.forEach(control=>{control.disabled=true;});
    try {
      await save(current,post,file);
      if(current!==request)return;
      close(true);
      await onSaved(current,post);
    } catch(cause) {
      if(current!==request)return;
      error.textContent=cause.message || 'Could not save this content.';
      busy=false;controls.forEach(control=>{control.disabled=false;});
      if(!dirty)browser.removeEventListener('beforeunload',warn);
    }
  });
  return {
    open(next) {
      if(dialog.open)return;
      request=next;source=document.activeElement;
      const heading=studioDrawer({detail:{post:next.post,deliverableStage:next.stage,completing:Boolean(next.task)},editing:true});
      dialog.innerHTML=heading;
      dialog.showModal();
      dialog.querySelector(next.task?'[name="artwork"]':'[name="title"]').focus({preventScroll:true});
    },
    canLeave() {if(dialog.open)close();return !dialog.open;},
    dispose() {close(true);dialog.remove();},
  };
}
