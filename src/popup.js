import {createBookmarkService} from './bookmarks.js';
import {safeFaviconData,safeIconValue,normalizeIconUrl,mergePageIcons} from './favicons.js';
const api=browser, service=createBookmarkService(api.bookmarks), status=document.querySelector('#popup-status');
const save=document.querySelector('#save-active');
function safe(url){try{return ['http:','https:'].includes(new URL(url).protocol)}catch{return false}}
document.querySelector('#open-manager').addEventListener('click',async()=>{
  try{await api.tabs.create({url:api.runtime.getURL('manager.html')});window.close()}catch(e){status.textContent='Could not open manager.'}
});
save.addEventListener('click',async()=>{
  save.disabled=true;status.textContent='Saving…';
  try{
    const [tab]=await api.tabs.query({active:true,currentWindow:true});
    if(!tab||!safe(tab.url))throw Error('Only HTTP and HTTPS pages can be saved.');
    const tree=await service.getTree();
    const candidates=tree.flatMap(root=>!root.unmodifiable&&Array.isArray(root.children)?root.children:[]).filter(node=>node?.id&&!node.url&&node.type!=='separator'&&!node.unmodifiable&&Array.isArray(node.children));
    const destination=candidates.find(node=>node.id==='unfiled_____')||candidates[0];
    if(!destination)throw Error('No writable bookmark folder was found. Open the manager to choose a folder.');
    await service.createBookmark({parentId:destination.id,title:tab.title||tab.url,url:tab.url});
    status.textContent='Page saved in Firefox.';
    try{
      const key=normalizeIconUrl(tab.url),icon=safeFaviconData(tab.favIconUrl);
      if(key&&icon){
        const {pageIcons}=await api.storage.local.get('pageIcons');
        const result=mergePageIcons(pageIcons||{},{[key]:icon});
        if(result.added>0)await api.storage.local.set({pageIcons:result.icons});
        status.textContent=result.icons[key]?'Page and local icon saved in Firefox.':'Page saved in Firefox. Local icon storage is full.';
      }else if(key){
        const {pageIcons}=await api.storage.local.get('pageIcons');
        if(!safeIconValue(pageIcons?.[key]))status.textContent='Page saved in Firefox. Its icon was not supplied locally; use Page icons or Edit bookmark in AKANE to add it.';
      }
    }catch{status.textContent='Page saved in Firefox. Its local page icon could not be stored.'}
  }catch(e){status.textContent=e?.message||'Could not save page.'}
  finally{save.disabled=false}
});
const applyTheme=async()=>{try{const {appearance}=await api.storage.local.get('appearance');const theme=appearance?.theme==='dark'||appearance?.theme==='light'?appearance.theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=theme;if(/^#[0-9a-f]{6}$/i.test(appearance?.accent||'')){document.documentElement.style.setProperty('--accent',appearance.accent);const rgb=appearance.accent.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);document.documentElement.style.setProperty('--accent-ink',rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722>.179?'#191719':'#ffffff')}}catch{}};
applyTheme();
