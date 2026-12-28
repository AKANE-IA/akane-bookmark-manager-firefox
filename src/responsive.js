const view=document.body.dataset.akaneView;
const narrow=matchMedia('(max-width: 900px)');
const toggle=document.getElementById('mobile-navigation');
const navigation=document.getElementById('sidebar-navigation');
function setNavigation(open,focus=false){
  if(!toggle||!navigation)return;
  navigation.dataset.open=String(open);
  toggle.setAttribute('aria-expanded',String(open));
  toggle.querySelector('.symbol:last-child').dataset.icon=open?'chevron-up':'chevron-down';
  if(focus)toggle.focus();
}
if(toggle&&navigation){
  toggle.addEventListener('click',()=>setNavigation(navigation.dataset.open!=='true'));
  narrow.addEventListener('change',()=>setNavigation(false));
  navigation.addEventListener('click',event=>{
    if(!narrow.matches||navigation.dataset.open!=='true')return;
    const control=event.target.closest?.('button');
    if(!control||control.disabled)return;
    const route=control.matches('.nav-button'),editor=control.matches('#settings,#transfer,#page-icons,#new-category,#new-folder-side');
    if(!route&&!editor)return;
    setNavigation(false);
    requestAnimationFrame(()=>{
      const target=document.getElementById(editor?'details':'heading');
      if(target&&!target.hidden){
        if(editor)target.scrollIntoView({block:'start',behavior:'auto'});else window.scrollTo({top:0,behavior:'auto'});
        if(route&&event.detail===0)target.focus({preventScroll:true});
      }
    });
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!document.querySelector('dialog[open]')&&narrow.matches&&navigation.dataset.open==='true'){
      setNavigation(false,true);event.preventDefault();
    }
  });
}
const privateWindow=globalThis.browser?.extension?.inIncognitoContext===true;
if(privateWindow||typeof globalThis.browser?.bookmarks?.getTree!=='function'){
  if(privateWindow)document.getElementById('api-unavailable').textContent='AKANE is not available in private windows. Open a regular Firefox window.';
  document.getElementById('api-unavailable').hidden=false;
  const content=document.querySelector(view==='manager'?'.shell':'.popup-actions');
  if(content)content.hidden=true;
}else{
  try{
    if(view==='manager')await import('./manager.js');
    else if(view==='popup')await import('./popup.js');
  }
  catch(error){
    const status=document.getElementById(view==='manager'?'status':'popup-status');
    if(status){status.hidden=false;status.classList.add('error');status.textContent='Could not load the bookmark manager. Reload this page and check that Firefox bookmarks are available.'}
  }
}
