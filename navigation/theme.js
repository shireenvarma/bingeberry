const key='bb-appearance';

export function bindTheme(document,getStorage) {
  function apply(theme) {
    document.documentElement.dataset.theme=theme;
    document.querySelectorAll('[data-theme-toggle]').forEach(button=>{
      button.textContent=theme==='dark'?'Light mode':'Dark mode';
    });
  }
  let theme;
  try {theme=getStorage().getItem(key);} catch { /* Appearance still works without storage. */ }
  apply(theme==='dark'?'dark':'light');
  document.querySelectorAll('[data-theme-toggle]').forEach(button=>button.addEventListener('click',()=>{
    const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    apply(next);
    try {getStorage().setItem(key,next);} catch { /* Keep the current appearance for this page. */ }
  }));
}
