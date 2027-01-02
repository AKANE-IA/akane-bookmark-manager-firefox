import {createBookmarkService} from './bookmarks.js';
import {buildSearchIndex,searchBookmarks,findDuplicates,suggestFolders} from './search.js';

import {exportBookmarksHtml,exportBackupJson,previewImport,importIntoNewFolder,extractEmbeddedBookmarkIcons} from './transfer.js';
import {captureMoveUndo,completeMoveUndo,undoMove} from './undo.js';
import {safeIconValue,normalizeIconUrl,mergePageIcons,readLocalFavicon,setPageIcon} from './favicons.js';
import {createAkaneGallery,setIconSource,refreshIconThemes} from './akane-gallery.js';
import {parseTags,updateStoredTags} from './tags.js';

const api=browser, service=createBookmarkService(api.bookmarks);
const $=id=>document.getElementById(id);
const el=(tag,text='',className='')=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node};
const btn=(text,action,title=text)=>{const node=el('button',text);node.type='button';node.title=title;node.setAttribute('aria-label',title);node.addEventListener('click',action);return node};
const symbol=name=>{const node=el('span','','symbol');node.dataset.icon=name;node.setAttribute('aria-hidden','true');return node};
const iconButton=(icon,text,action,title=text||icon)=>{const node=btn('',action,title);node.append(symbol(icon));if(text)node.append(document.createTextNode(text));return node};
const treeBranches=new Map();
const PAGE_SIZE=100, TREE_STEP=250, PREFIX='bookmarkMeta:', selected=new Set(), expanded=new Set();
const state={tree:[],index:{rows:[],folders:[]},native:new Map(),roots:new Set(),protected:new Set(),meta:{},
  folderMap:new Map(),rowMap:new Map(),folderChildren:new Map(),rowsByParent:new Map(),counts:new Map(),locked:new Set(),destinations:[],topFolders:[],favorites:0,items:[],selectable:[],page:0,treeLimit:TREE_STEP,searchPending:false,refreshPending:false,view:'all',folder:null,query:'',layout:'list',sort:'native',busy:false,ready:false,drag:[],appearance:{theme:'system',accent:'#ec8e7f'},editor:null,undoJournal:null,categoryPins:[],pageIcons:{}};
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
let refreshSequence=0, refreshTimer, searchTimer, expandTimer, expandTarget=null;
const safeURL=value=>{try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)?url:null}catch{return null}};
function normalizeBookmarkURL(input){
  const raw=String(input||'').trim();
  if(!raw||/[\s\\\x00-\x1f\x7f]/u.test(raw))return null;
  const explicit=/^https?:\/\//i.test(raw);
  let address=raw;
  if(explicit){
    if(!/^https?:\/\/[^/?#]/i.test(raw))return null;
  }else{
    const authority=raw.split(/[/?#]/,1)[0],match=authority.match(/^([^:@\[\]]+)(?::[0-9]{1,5})?$/u);
    if(!match||!match[1].includes('.'))return null;
    address='https://'+raw;
  }
  try{
    const url=new URL(address);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)return null;
    const authority=(explicit?raw.slice(raw.indexOf('://')+3):raw).split(/[/?#]/,1)[0];
    if(authority.includes('%')||authority.includes('@'))return null;
    const host=url.hostname.replace(/\.$/,'');
    if(/^\d+\.\d+\.\d+\.\d+$/.test(host)&&authority.replace(/:[0-9]+$/,'')!==host)return null;
    if(!host.startsWith('[')&&!host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))return null;
    if(!explicit&&!host.includes('.'))return null;
    return url;
  }catch{return null}
}
const message=(text='',error=false)=>{$('status').textContent=text;$('status').hidden=!text;$('status').classList.toggle('error',error)};
const fail=error=>message(error?.message||'The operation failed.',true);
const lookup=id=>state.native.get(String(id));
const folderBy=id=>state.folderMap.get(String(id));
const bookmarkBy=id=>state.rowMap.get(String(id));
const pathText=f=>Array.isArray(f?.folderPath)?f.folderPath.join(' / '):String(f?.folderPath||f?.title||'');
const canDestination=id=>Boolean(folderBy(id)&&lookup(id)?.type!=='separator'&&!state.roots.has(String(id))&&!state.locked.has(String(id)));
const destinationList=()=>state.destinations;
const defaultDestination=()=>canDestination(state.folder)?state.folder:state.destinations.find(f=>f.id==='unfiled_____')?.id||state.destinations.find(f=>state.protected.has(f.id))?.id||state.destinations[0]?.id||'';
const usable=id=>Boolean((folderBy(id)||bookmarkBy(id))&&lookup(id)?.type!=='separator'&&!state.protected.has(String(id))&&!state.roots.has(String(id))&&!state.locked.has(String(id)));
function applyAppearance(){
  const theme=state.appearance.theme==='system'?(systemTheme.matches?'dark':'light'):state.appearance.theme;
  document.documentElement.dataset.theme=theme;
  refreshIconThemes();
  const accent=/^#[0-9a-f]{6}$/i.test(state.appearance.accent)?state.appearance.accent:'#ec8e7f';
  document.documentElement.style.setProperty('--accent',accent);
  const rgb=accent.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const luminance=rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  document.documentElement.style.setProperty('--accent-ink',luminance>.179?'#191719':'#ffffff');
}
systemTheme.addEventListener('change',applyAppearance);
async function loadAppearance(){
  const {appearance}=await api.storage.local.get('appearance');
  if(appearance&&['system','light','dark'].includes(appearance.theme)&&/^#[0-9a-f]{6}$/i.test(appearance.accent))state.appearance=appearance;
  applyAppearance();
}
async function updateMeta(id,patch){
  const key=PREFIX+id, current=(await api.storage.local.get(key))[key]||{};
  const next={tags:Array.isArray(current.tags)?current.tags:[],favorite:current.favorite===true,...patch};
  await api.storage.local.set({[key]:next});
}
async function refresh(background=false){
  const sequence=++refreshSequence;
  const [tree,storage]=await Promise.all([service.getTree(),api.storage.local.get(null)]);
  if(sequence!==refreshSequence)return;
  if(state.drag.length||background&&state.busy){state.refreshPending=true;return}
  const meta=Object.create(null);
  for(const [key,value] of Object.entries(storage))if(key.startsWith(PREFIX)&&value&&typeof value==='object'){
    meta[key.slice(PREFIX.length)]={tags:Array.isArray(value.tags)?value.tags.filter(t=>typeof t==='string'):[],favorite:value.favorite===true};
  }
  const native=new Map(), roots=new Set(), protectedIds=new Set(), locked=new Set();
  function visit(node,depth,parentLocked=false){
    const id=String(node.id), readOnly=parentLocked||Boolean(node.unmodifiable);
    native.set(id,node);
    if(depth===0)roots.add(id);
    if(depth<=1&&!node.url)protectedIds.add(id);
    if(readOnly)locked.add(id);
    for(const child of node.children||[])visit(child,depth+1,readOnly);
  }
  for(const root of tree)visit(root,0);
  state.tree=tree;state.native=native;state.roots=roots;state.protected=protectedIds;state.meta=meta;
  state.index=buildSearchIndex(tree,meta);state.locked=locked;state.ready=true;
  state.folderMap=new Map(state.index.folders.map(f=>[f.id,f]));
  state.rowMap=new Map(state.index.rows.map(r=>[r.id,r]));
  state.folderChildren=new Map();state.rowsByParent=new Map();state.counts=new Map();state.favorites=0;
  const append=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value)};
  for(const f of state.index.folders)if(!roots.has(f.id))append(state.folderChildren,f.parentId,f);
  for(const r of state.index.rows){
    append(state.rowsByParent,r.parentId,r);
    for(const id of new Set([r.parentId,...(r.ancestorIds||[])]))state.counts.set(id,(state.counts.get(id)||0)+1);
    if(r.favorite)state.favorites++;
  }
  state.destinations=state.index.folders.filter(f=>canDestination(f.id));
  state.pageIcons=storage.pageIcons&&typeof storage.pageIcons==='object'&&!Array.isArray(storage.pageIcons)?storage.pageIcons:{};
  state.categoryPins=Array.isArray(storage.categoryPins)?[...new Set(storage.categoryPins.filter(id=>typeof id==='string'&&usable(id)&&canDestination(id)))]:[];
  state.topFolders=state.index.folders.filter(f=>!roots.has(f.id)&&(roots.has(f.parentId)||!folderBy(f.parentId)));
  if(state.folder&&!folderBy(state.folder)){state.folder=null;state.view='all'}
  for(const id of selected)if(!usable(id))selected.delete(id);
  render();
}
function scheduleRefresh(){
  clearTimeout(refreshTimer);refreshTimer=null;
  if(state.drag.length||state.busy){state.refreshPending=true;return}
  state.refreshPending=false;
  refreshTimer=setTimeout(()=>{
    refreshTimer=null;
    if(state.drag.length||state.busy){state.refreshPending=true;return}
    refresh(true).catch(fail);
  },100);
}
function flushPendingRefresh(){
  if(state.refreshPending&&!state.busy&&!state.drag.length)scheduleRefresh();
}
function finishBusy(){
  state.busy=false;renderControls();flushPendingRefresh();
}
function finishDrag(){
  state.drag=[];stopExpansion();flushPendingRefresh();
}
service.subscribe(scheduleRefresh);
api.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(changes.appearance)loadAppearance().catch(fail);
  if(changes.pageIcons||changes.categoryPins||Object.keys(changes).some(key=>key.startsWith(PREFIX)))scheduleRefresh();
});
async function mutate(operation,success,after,onFailure){
  if(state.busy)return;
  state.busy=true;renderControls();
  try{await operation();await refresh();if(after)after();message(typeof success==='function'?success():success)}
  catch(error){fail(error);onFailure?.(error);try{await refresh()}catch{}}
  finally{finishBusy()}
}
function navigate(view,folder=null){
  clearTimeout(searchTimer);state.searchPending=false;state.view=view;state.folder=folder;state.query='';state.page=0;$('search').value='';selected.clear();
  if(folder){for(const id of folderBy(folder)?.ancestorIds||[])expanded.add(id);expanded.add(folder)}
  render();
}
function descendantsCount(id){return state.counts.get(id)||0}
async function saveCategoryPin(id,pin,created=false){
  if(pin&&!created&&(!usable(id)||!canDestination(id)))throw Error('Only ordinary writable Firefox folders can be pinned.');
  const stored=await api.storage.local.get('categoryPins');
  const ids=new Set(Array.isArray(stored.categoryPins)?stored.categoryPins.filter(value=>typeof value==='string'):[]);
  if(pin)ids.add(id);else ids.delete(id);
  await api.storage.local.set({categoryPins:[...ids]});
}
function toggleCategory(id){
  if(state.busy||!usable(id)||!canDestination(id))return;
  const pin=!state.categoryPins.includes(id);
  mutate(()=>saveCategoryPin(id,pin),pin?'Folder pinned in My categories.':'Category shortcut removed. The Firefox folder was kept.');
}
function categoryPinButton(id){
  const pinned=state.categoryPins.includes(id);
  const pin=iconButton(pinned?'pin-off':'pin','',()=>toggleCategory(id),pinned?'Unpin category shortcut':'Pin as category');
  pin.className='category-pin';pin.setAttribute('aria-pressed',String(pinned));pin.disabled=state.busy;
  return pin;
}
function renderCategories(){
  const list=$('category-list');list.replaceChildren();
  if(!state.categoryPins.length){list.append(el('p','Create a category or pin an existing Firefox folder.','category-empty'));return}
  for(const id of state.categoryPins){
    const folder=folderBy(id);if(!folder||!canDestination(id))continue;
    const row=el('div','','category-row'),open=btn('',()=>navigate('folder',id),'Open category '+folder.title);
    open.className='nav-button';open.append(symbol('pin'),el('span',folder.title||'Untitled folder','name'),el('span',String(descendantsCount(id)),'badge'));
    if(!state.query&&state.view==='folder'&&state.folder===id)open.setAttribute('aria-current','page');
    attachDrop(open,id);attachDrag(open,id);
    const unpin=iconButton('pin-off','',()=>toggleCategory(id),'Unpin category shortcut');unpin.className='category-pin';unpin.disabled=state.busy;
    row.append(open,unpin);list.append(row);
  }
}
function renderSidebar(){
  const views=$('views');views.replaceChildren();
  for(const [key,label,count] of [['all','All bookmarks',state.index.rows.length],['recent','Recent',state.index.rows.length],['favorites','Favorites',state.favorites]]){
    const button=btn('',()=>navigate(key));button.className='nav-button';button.append(symbol(key==='favorites'?'star':key==='recent'?'list':'bookmark'),el('span',label,'name'),el('span',String(count),'badge'));
    if(!state.query&&state.view===key)button.setAttribute('aria-current','page');
    views.append(button);
  }
  renderCategories();
  const holder=$('folder-tree');holder.replaceChildren();treeBranches.clear();
  const childFolders=parent=>state.folderChildren.get(parent)||[];
  let rendered=0, truncated=false;
  function draw(f,depth,parentHolder=holder){
    if(rendered>=state.treeLimit){truncated=true;return}
    rendered++;
    const row=el('div','','tree-row');row.style.paddingInlineStart=Math.min(depth,5)*7+'px';
    const children=childFolders(f.id), toggle=iconButton(expanded.has(f.id)?'chevron-down':'chevron-right','',()=>{expanded.has(f.id)?expanded.delete(f.id):expanded.add(f.id);renderSidebar()},(expanded.has(f.id)?'Collapse ':'Expand ')+f.title);
    toggle.className='tree-toggle';toggle.disabled=!children.length;toggle.setAttribute('aria-expanded',String(expanded.has(f.id)));
    const folderButton=btn('',()=>navigate('folder',f.id),'Open folder '+f.title);
    folderButton.className='nav-button';folderButton.append(symbol(expanded.has(f.id)?'folder-open':'folder'),el('span',f.title||'Untitled folder','name'),el('span',String(descendantsCount(f.id)),'badge'));
    if(!state.query&&state.view==='folder'&&state.folder===f.id)folderButton.setAttribute('aria-current','page');
    if(canDestination(f.id))attachDrop(folderButton,f.id);
    if(usable(f.id))attachDrag(folderButton,f.id);
    row.append(toggle,folderButton);if(usable(f.id)&&canDestination(f.id))row.append(categoryPinButton(f.id));parentHolder.append(row);
    const branch=el('div');parentHolder.append(branch);
    const expandBranch=()=>{
      if(expanded.has(f.id)||!children.length)return;
      expanded.add(f.id);toggle.replaceChildren(symbol('chevron-down'));folderButton.querySelector('.symbol').dataset.icon='folder-open';toggle.setAttribute('aria-expanded','true');toggle.title='Collapse '+f.title;
      for(const sub of children){draw(sub,depth+1,branch);if(truncated)break}
      if(truncated&&!holder.querySelector('.tree-more')){const more=btn('Show more folders',()=>{state.treeLimit+=TREE_STEP;renderSidebar()});more.className='tree-more';holder.append(more)}
    };
    treeBranches.set(f.id,expandBranch);
    if(expanded.has(f.id))for(const sub of children){draw(sub,depth+1,branch);if(truncated)break}
  }
  for(const f of state.topFolders){draw(f,0);if(truncated)break}
  if(truncated){const more=btn('Show more folders',()=>{state.treeLimit+=TREE_STEP;renderSidebar()});more.className='tree-more';holder.append(more)}
}
function renderBreadcrumb(){
  const node=$('breadcrumb');node.replaceChildren(btn('All bookmarks',()=>navigate('all')));
  if(state.query){node.append(symbol('chevron-right'),el('span','Search results'));return}
  if(state.view==='folder'){
    const f=folderBy(state.folder);
    for(const id of [...(f?.ancestorIds||[]),state.folder]){
      if(state.roots.has(id))continue;
      const folder=folderBy(id);if(!folder)continue;
      node.append(symbol('chevron-right'),btn(folder.title||'Untitled folder',()=>navigate('folder',id)));
    }
  }else if(state.view!=='all')node.append(symbol('chevron-right'),el('span',state.view==='recent'?'Recent':'Favorites'));
}
function currentItems(){
  let rows=state.query?searchBookmarks(state.index,state.query,{folderId:null}):state.index.rows, folders=[];
  if(!state.query&&state.view==='folder'){rows=state.rowsByParent.get(state.folder)||[];folders=state.folderChildren.get(state.folder)||[]}
  else if(!state.query&&state.view==='favorites')rows=rows.filter(r=>r.favorite);
  else if(!state.query&&state.view==='recent')rows=[...rows].sort((a,b)=>(b.dateAdded||0)-(a.dateAdded||0));
  const titleSort=(a,b)=>(a.title||'').localeCompare(b.title||'',undefined,{sensitivity:'base'});
  if(state.sort==='title'){rows=[...rows].sort(titleSort);folders=[...folders].sort(titleSort)}
  if(state.sort==='recent')rows=[...rows].sort((a,b)=>(b.dateAdded||0)-(a.dateAdded||0));
  const items=[...folders.map(row=>({kind:'folder',row})),...rows.map(row=>({kind:'bookmark',row}))];
  if(!state.query&&state.view==='folder'&&state.sort==='native')items.sort((a,b)=>(a.row.index??0)-(b.row.index??0));
  return items;
}
function renderPage(){
  const items=state.items;
  const pages=Math.max(1,Math.ceil(items.length/PAGE_SIZE));
  state.page=Math.max(0,Math.min(state.page,pages-1));
  const offset=state.page*PAGE_SIZE;
  $('pagination').hidden=items.length<=PAGE_SIZE;
  $('page-prev').disabled=state.page===0;$('page-next').disabled=state.page>=pages-1;
  $('page-range').textContent=items.length?String(offset+1)+'–'+Math.min(items.length,offset+PAGE_SIZE)+' of '+items.length:'0 items';
  renderRows(items.slice(offset,offset+PAGE_SIZE));
}
function renderItems(){
  const items=currentItems();
  state.items=items;state.selectable=items.filter(i=>usable(i.row.id)).map(i=>i.row.id);
  const visible=new Set(state.selectable);for(const id of selected)if(!visible.has(id))selected.delete(id);
  $('empty').hidden=items.length>0;
  $('empty').textContent=state.query?'No bookmarks match your search.':state.view==='favorites'?'Star bookmarks to find them here.':'Nothing here yet. Add a bookmark or create a folder.';
  $('count').textContent=items.length+' '+(items.length===1?'item':'items')+(state.query?' found':'');
  $('items').classList.toggle('grid',state.layout==='grid');
  $('heading').textContent=state.query?'Search results':state.view==='folder'?(folderBy(state.folder)?.title||'Folder'):({all:'All bookmarks',recent:'Recent bookmarks',favorites:'Favorites'}[state.view]||'Bookmarks');
  renderPage();
}
function renderRows(items){
  const list=$('items');list.replaceChildren();
  for(const {kind,row} of items){
    const item=el('article','','item'), box=el('input');box.type='checkbox';box.checked=selected.has(row.id);box.disabled=!usable(row.id);box.setAttribute('aria-label','Select '+(row.title||row.id));
    box.addEventListener('change',()=>{box.checked?selected.add(row.id):selected.delete(row.id);item.classList.toggle('selected',box.checked);renderControls()});
    item.classList.toggle('selected',box.checked);
    const url=safeURL(row.url),icon=el('span','','item-icon'+(kind==='folder'?' folder-icon':''));
    icon.setAttribute('aria-hidden','true');
    const fallback=kind==='folder'?'folder':url?'link':'bookmark';
    const key=kind==='bookmark'?normalizeIconUrl(row.url):null, data=key?safeIconValue(state.pageIcons[key]):null;
    if(data){
      const picture=el('img','','page-favicon');picture.alt='';picture.referrerPolicy='no-referrer';picture.addEventListener('error',()=>icon.replaceChildren(symbol(fallback)),{once:true});setIconSource(picture,data);icon.append(picture);
    }else icon.append(symbol(fallback));
    const content=el('div','','item-content');
    const title=btn(row.title||'Untitled',()=>kind==='folder'?navigate('folder',row.id):openBookmark(row),kind==='folder'?'Open folder '+row.title:'Open '+row.title);title.className='item-title';title.disabled=kind==='bookmark'&&!url;title.title=row.title||'Untitled';
    content.append(title,el('div',kind==='folder'?descendantsCount(row.id)+' bookmarks':row.url||'','url'));
    if(kind==='bookmark'&&row.tags?.length){const tags=el('div','','tags');for(const tag of row.tags)tags.append(el('span',tag,'tag'));content.append(tags)}
    if(kind==='bookmark'&&(state.view!=='folder'||state.query)){const where=el('div',pathText(row),'url');content.append(where)}
    const actions=el('div','','row-actions');
    if(kind==='bookmark'){
      const star=iconButton('star','',()=>mutate(()=>updateMeta(row.id,{favorite:!row.favorite}),row.favorite?'Removed from favorites.':'Added to favorites.'),row.favorite?'Remove favorite':'Mark favorite');
      star.classList.toggle('starred',row.favorite);star.setAttribute('aria-pressed',String(Boolean(row.favorite)));actions.append(star);
    }
    if(usable(row.id)){
      if(kind==='folder'&&canDestination(row.id))actions.append(categoryPinButton(row.id));
      actions.append(iconButton('pencil','',()=>openEditor(kind==='folder'?'rename':'edit',row.id),'Edit '+row.title),
        iconButton('arrow-up-right','',()=>openEditor('move',[row.id]),'Move '+row.title),
        iconButton('trash','',()=>confirmDelete([row.id]),'Delete '+row.title));
      attachDrag(item,row.id);
    }
    if(state.view==='folder'&&!state.query&&state.sort==='native'&&row.parentId===state.folder)attachRowDrop(item,kind,row);
    else if(kind==='folder'&&canDestination(row.id))attachDrop(item,row.id);
    item.append(box,icon,content,actions);list.append(item);
  }
  renderControls();
}
function renderControls(){
  const visible=state.selectable;
  const taggable=selectedBookmarks().length;
  $('selection-tools').hidden=visible.length===0&&!state.undoJournal;
  for(const node of $('selection-tools').querySelectorAll('[data-selection]'))node.hidden=visible.length===0;
  $('undo-selection').hidden=!state.undoJournal;
  $('undo-selection').disabled=state.busy||!state.ready;
  $('tag-selected').disabled=state.busy||state.searchPending||taggable===0;
  $('selected-count').textContent=selected.size?selected.size+' selected':'';
  $('select-all').checked=visible.length>0&&selected.size===visible.length;
  $('select-all').indeterminate=selected.size>0&&!$('select-all').checked;
  $('select-all').disabled=state.searchPending||state.busy;
  for(const id of ['move-selected','delete-selected','clear-selected'])$(id).disabled=state.busy||state.searchPending||selected.size===0;
  for(const id of ['new-bookmark','new-folder-side','new-category'])$(id).disabled=!state.ready||state.busy||!defaultDestination();
  for(const button of $('items').querySelectorAll('.row-actions button'))button.disabled=state.busy;
  for(const button of document.querySelectorAll('#category-list .category-pin,#folder-tree .category-pin'))button.disabled=state.busy;
  $('undo-move').disabled=state.busy||!state.ready||!state.undoJournal;
  $('transfer').disabled=state.busy||!state.ready;
  if($('page-icons'))$('page-icons').disabled=state.busy||!state.ready;
  const submit=$('details').querySelector('button[type=submit]');
  if(state.editor?.updateControls)state.editor.updateControls();
  else if(submit)submit.disabled=state.busy;
  $('list-layout').setAttribute('aria-pressed',String(state.layout==='list'));$('grid-layout').setAttribute('aria-pressed',String(state.layout==='grid'));
}
function render(){renderSidebar();renderBreadcrumb();renderItems()}
const selectedBookmarks=()=>[...selected].filter(id=>bookmarkBy(id)&&usable(id));
const plural=(count,word)=>count+' '+word+(count===1?'':'s');
function openTagDialog(){
  const ids=selectedBookmarks();
  if(state.busy||!state.ready||!ids.length)return;
  const skipped=selected.size-ids.length;
  $('tag-form').reset();$('tag-error').textContent='';$('tag-input').removeAttribute('aria-invalid');
  $('tag-summary').textContent='Applies to '+plural(ids.length,'selected bookmark')+'.'+(skipped?' '+plural(skipped,'selected folder')+' will not be changed.':'');
  $('tag-dialog').showModal();$('tag-input').focus();
}
async function submitTags(event){
  event.preventDefault();
  if(state.busy)return;
  const tags=parseTags($('tag-input').value),mode=$('tag-form').elements.mode.value,ids=selectedBookmarks();
  $('tag-input').setAttribute('aria-invalid',String(!tags.length));
  if(!tags.length){$('tag-error').textContent='Enter at least one tag.';$('tag-input').focus();return}
  if(!ids.length){$('tag-error').textContent='The selected bookmarks are no longer available.';return}
  $('tag-error').textContent='';
  let result;
  const controls=[...$('tag-form').elements];
  for(const control of controls)control.disabled=true;
  await mutate(async()=>{result=await updateStoredTags(api.storage.local,ids.map(id=>PREFIX+id),tags,mode)},
    ()=>(result.changed?'Tags '+(mode==='add'?'added to ':'removed from ')+plural(result.changed,'bookmark')+'.':'No tag changes were needed.'),
    ()=>{$('tag-dialog').close();selected.clear();render()},
    error=>$('tag-error').textContent=error?.message||'Could not save the tags.');
  for(const control of controls)control.disabled=false;
}
async function openBookmark(row){const url=safeURL(row.url);if(!url){message('This address is not HTTP or HTTPS and cannot be opened here.',true);return}
  try{await api.tabs.create({url:url.href})}catch(error){fail(error)}
}
function clearDrop(node){node.classList.remove('drop-target','drop-before','drop-after')}
function stopExpansion(){clearTimeout(expandTimer);expandTimer=null;expandTarget=null}
function hoverExpand(destination){
  if(expanded.has(destination)||!(state.folderChildren.get(destination)||[]).length)return;
  if(expandTarget===destination)return;
  stopExpansion();expandTarget=destination;
  expandTimer=setTimeout(()=>{if(state.drag.length){treeBranches.get(destination)?.();expanded.add(destination)}stopExpansion()},650);
}
function attachDrag(node,id){
  node.draggable=true;
  node.addEventListener('dragstart',event=>{
    if(state.busy||!usable(id)){event.preventDefault();return}
    state.drag=topLevel(selected.has(id)?[...selected]:[id]);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-akane-bookmarks','move');event.dataTransfer.setData('text/plain','Move selected bookmarks');
  });
  node.addEventListener('dragend',()=>{finishDrag();for(const n of document.querySelectorAll('.drop-target,.drop-before,.drop-after'))clearDrop(n)});
}
function validMove(ids,destination){
  return ids.length>0&&canDestination(destination)&&ids.every(id=>usable(id)&&id!==destination&&!folderBy(destination)?.ancestorIds?.includes(id));
}
function attachDrop(node,destination){
  node.addEventListener('dragover',event=>{
    if(!state.busy&&validMove(state.drag,destination)){event.preventDefault();event.dataTransfer.dropEffect='move';node.classList.add('drop-target');hoverExpand(destination)}
  });
  node.addEventListener('dragleave',event=>{if(event.relatedTarget&&node.contains(event.relatedTarget))return;clearDrop(node);stopExpansion()});
  node.addEventListener('drop',event=>{
    clearDrop(node);stopExpansion();if(state.busy||!validMove(state.drag,destination))return;
    event.preventDefault();event.stopPropagation();const ids=[...state.drag];finishDrag();
    moveItems(ids,destination);
  });
}
function attachRowDrop(node,kind,row){
  const plan=event=>{
    const ids=state.drag;
    if(state.busy||!ids.length||ids.includes(row.id))return null;
    const rect=node.getBoundingClientRect(), fraction=(event.clientY-rect.top)/Math.max(rect.height,1);
    if(kind==='folder'&&fraction>=.25&&fraction<=.75&&validMove(ids,row.id))return {ids,destination:row.id,mode:'drop-target'};
    const destination=row.parentId;
    if(!validMove(ids,destination))return null;
    const moving=new Set(ids);
    const siblings=(lookup(destination)?.children||[]).filter(n=>!moving.has(String(n.id)));
    const position=siblings.findIndex(n=>String(n.id)===row.id);
    if(position<0)return null;
    const after=fraction>.5;
    return {ids,destination,index:position+(after?1:0),mode:after?'drop-after':'drop-before'};
  };
  node.addEventListener('dragover',event=>{
    const next=plan(event);clearDrop(node);
    if(!next){stopExpansion();return}
    event.preventDefault();event.dataTransfer.dropEffect='move';node.classList.add(next.mode);
    if(next.mode==='drop-target')hoverExpand(next.destination);else stopExpansion();
  });
  node.addEventListener('dragleave',event=>{if(event.relatedTarget&&node.contains(event.relatedTarget))return;clearDrop(node);stopExpansion()});
  node.addEventListener('drop',event=>{
    const next=plan(event);clearDrop(node);stopExpansion();
    if(!next)return;
    event.preventDefault();event.stopPropagation();finishDrag();
    moveItems(next.ids,next.destination,next.index);
  });
}
function topLevel(ids){
  const unique=new Set(ids);
  return [...unique].filter(id=>!(folderBy(id)?.ancestorIds||bookmarkBy(id)?.ancestorIds||[]).some(other=>other!==id&&unique.has(other)&&folderBy(other)));
}
function moveItems(ids,destination,index){
  ids=topLevel(ids);if(!validMove(ids,destination)){message('Choose a different destination; a folder cannot move inside itself.',true);return}
  const name=folderBy(destination)?.title||'folder';
  let undoAvailable=false;
  mutate(async()=>{
    state.undoJournal=null;
    const before=await service.getTree();
    const plan=captureMoveUndo(before,ids);
    await service.moveItems(ids,index===undefined?{parentId:destination}:{parentId:destination,index});
    if(plan?.ok){
      try{
        const after=await service.getTree();
        const journal=completeMoveUndo(plan,after);
        if(journal?.ok){state.undoJournal=journal;undoAvailable=true}
      }catch{}
    }
  },()=>ids.length+' item(s) moved to '+name+'.'+(undoAvailable?'':' Undo is unavailable for this move.'),()=>{selected.clear();closeEditor();render()});
}
async function performUndo(){
  if(state.busy||!state.undoJournal)return;
  const journal=state.undoJournal;state.undoJournal=null;state.busy=true;renderControls();
  try{
    const result=await undoMove(service,journal);
    try{await refresh()}catch(error){message('Undo finished but the refreshed collection could not be verified. '+(error?.message||''),true);return}
    if(result?.ok&&result.verified){selected.clear();render();message('Last move undone.')}
    else{
      const count=Array.isArray(result?.completedIds)?result.completedIds.length:0;
      const reason=typeof result?.reason==='string'?result.reason:'The current bookmark tree could not be safely restored.';
      message((result?.mutated?'Undo was only partially completed ('+count+' items restored). Existing changes were kept. ':'Undo could not be completed. ')+reason,true);
    }
  }catch(error){try{await refresh()}catch{}message('Undo could not be verified. Existing changes were kept. '+(error?.message||''),true)}
  finally{finishBusy()}
}
function closeEditor(){state.editor=null;$('details').hidden=true;$('details').replaceChildren()}
function renderBookmarkIconField(form,editor,url){
  const section=el('section','','transfer-block page-icon-block');
  section.append(el('h3','Page icon'),el('p','Firefox keeps its own icon cache private. Use Page icons or Import / export to add existing icons in bulk, or pick an AKANE icon or local image here (enter a website address first). No sites are contacted. Identical bookmark addresses share this icon.','helper'));
  const preview=el('span','','item-icon'),picture=el('img','','page-favicon');picture.alt='Local icon preview';picture.referrerPolicy='no-referrer';
  picture.addEventListener('error',()=>{if(picture.parentNode===preview)preview.replaceChildren(symbol('link'))});section.append(preview);
  const gallery=createAkaneGallery((value,name)=>{
    if(state.busy||!key())return;
    token++;reading=false;pending=value;file.value='';selectionKey=key();feedback.textContent=name+' selected. Save the bookmark to apply it.';feedback.classList.remove('error');update();editor.updateControls?.();
  });
  section.append(gallery.element);
  const label=el('label','Or choose a local image (optional)','field'),file=el('input');file.id='bookmark-icon-file';file.type='file';file.accept='.png,.ico,.jpg,.jpeg,.gif,.webp,image/png,image/x-icon,image/vnd.microsoft.icon,image/jpeg,image/gif,image/webp';label.append(file);section.append(label);
  const feedback=el('p','','helper');feedback.setAttribute('role','status');section.append(feedback);
  let pending,selectionKey=null,reading=false,token=0;
  const key=()=>normalizeIconUrl(normalizeBookmarkURL(url.value)?.href);
  const existing=()=>key()?safeIconValue(state.pageIcons[key()]):null;
  const remove=btn('Use default icon',()=>{pending=null;file.value='';selectionKey=key();feedback.textContent='The default icon will be used when you save.';feedback.classList.remove('error');update()});
  remove.id='bookmark-icon-remove';
  const reset=btn('Keep current icon',()=>{pending=undefined;file.value='';selectionKey=key();feedback.textContent='';feedback.classList.remove('error');update()});
  section.append(remove,reset);form.append(section);
  function update(){
    const address=key(),data=pending===undefined?existing():pending;
    if(data){if(picture.parentNode!==preview)preview.replaceChildren(picture);setIconSource(picture,data)}else if(picture.parentNode===preview||!preview.firstChild)preview.replaceChildren(symbol('link'));
    gallery.update({disabled:state.busy||reading||!address,value:data});
    file.disabled=state.busy||reading||!address;remove.disabled=state.busy||reading||!data;reset.disabled=state.busy||reading||pending===undefined;
  }
  url.addEventListener('input',()=>{
    if(key()!==selectionKey){token++;reading=false;pending=undefined;file.value='';selectionKey=key();feedback.textContent='';feedback.classList.remove('error')}
    update();editor.updateControls?.();
  });
  file.addEventListener('change',async()=>{
    if(state.busy||!key())return;
    const chosen=file.files?.[0];if(!chosen)return;
    const current=++token;selectionKey=key();reading=true;feedback.textContent='Reading local image…';feedback.classList.remove('error');update();editor.updateControls?.();
    try{
      const data=await readLocalFavicon(chosen);
      if(current!==token||state.editor!==editor)return;
      pending=data;feedback.textContent='Icon ready. Save the bookmark to apply it.';
    }catch(error){
      if(current!==token||state.editor!==editor)return;
      file.value='';feedback.textContent=error?.message||'Could not read this local icon.';feedback.classList.add('error');
    }finally{if(current===token&&state.editor===editor){reading=false;update();editor.updateControls?.()}}
  });
  selectionKey=key();update();
  return {update,reading:()=>reading,selection:address=>normalizeIconUrl(address)===selectionKey?pending:undefined};
}
async function saveBookmarkIcon(address,value){
  if(value===undefined)return;
  const {pageIcons}=await api.storage.local.get('pageIcons');
  await api.storage.local.set({pageIcons:setPageIcon(pageIcons||{},address,value)});
}
function openEditor(mode,target=null){
  if(state.busy||!state.ready)return;
  const editor=state.editor={mode,target},pane=$('details');pane.hidden=false;pane.replaceChildren();
  pane.classList.toggle('selection-editor',mode==='move');
  const labels={add:'Add bookmark',edit:'Edit bookmark',folder:'Create folder',category:'Create category',rename:'Rename folder',move:'Move items',settings:'Settings',transfer:'Import / export','page-icons':'Page icons'};
  const header=el('div','','details-header'),close=iconButton('x','',closeEditor,'Close editor');header.append(el('h2',labels[mode]),close);pane.append(header);
  if(mode==='settings'){renderSettings(pane);return}
  if(mode==='transfer'){renderTransfer(pane,editor);return}
  if(mode==='page-icons'){const update=renderPageIconImport(pane,editor);editor.updateControls=()=>{close.disabled=state.busy;update()};return}
  const form=el('form');form.noValidate=true;pane.append(form);
  const errors=el('p','','helper error');errors.setAttribute('role','status');
  const current=mode==='edit'?bookmarkBy(target):mode==='rename'?folderBy(target):null;
  if((mode==='edit'||mode==='rename')&&!current){closeEditor();message('The item no longer exists.',true);return}
  const title=mode==='move'?null:field(form,mode==='add'?'Title (optional)':'Title','text',current?.title||'');
  if(mode==='add')form.append(el('p','Leave the title blank to use the website hostname.','helper'));
  if(mode==='category')form.append(el('p','Creates an ordinary Firefox folder under the selected parent and pins its shortcut here. Removing the shortcut will never delete the folder.','helper'));
  const url=mode==='add'||mode==='edit'?field(form,'Website address','text',current?.url||''):null;
  const urlFeedback=el('p','','helper');urlFeedback.setAttribute('role','status');urlFeedback.id='url-feedback';
  const duplicate=el('div','','helper duplicate-matches');
  if(url){
    url.inputMode='url';url.autocomplete='url';url.placeholder='example.com or https://example.com';url.setAttribute('aria-describedby','url-feedback');
    if(mode==='edit'&&!safeURL(current.url)){url.readOnly=true;form.append(el('p','This native address is read-only here.','helper'))}
    else form.append(el('p','Enter a domain or complete HTTP(S) address. Bare domains use HTTPS.','helper'));
    form.append(urlFeedback,duplicate);
  }
  function inspectURL(required=false){
    if(!url||url.readOnly)return null;
    const parsed=normalizeBookmarkURL(url.value),invalid=!parsed&&(required||Boolean(url.value.trim()));
    url.setAttribute('aria-invalid',String(invalid));urlFeedback.classList.toggle('error',invalid);
    urlFeedback.textContent=invalid?'Enter a valid website address, such as example.com or https://example.com. Only HTTP(S) is accepted.':parsed&&!/^https?:\/\//i.test(url.value.trim())?'Will save as '+parsed.href:'';
    duplicate.replaceChildren();
    if(parsed){
      const matches=findDuplicates(state.index,parsed.href).filter(r=>r.id!==current?.id);
      if(matches.length){
        duplicate.append(el('strong',matches.length+' matching bookmark'+(matches.length===1?'':'s')+' already exist.'));
        const list=el('ul');
        for(const match of matches.slice(0,5)){const item=el('li',match.title||'Untitled');const path=pathText(match);if(path)item.append(el('span',' · '+path));list.append(item)}
        duplicate.append(list);
        if(matches.length>5)duplicate.append(el('p','And '+(matches.length-5)+' more.','helper'));
      }
    }
    return parsed;
  }
  if(url){url.addEventListener('input',()=>inspectURL());inspectURL()}
  const tags=url?field(form,'Tags (comma separated)','text',(current?.tags||[]).join(', ')):null;
  let favorite=null;
  if(url){const label=el('label');favorite=el('input');favorite.type='checkbox';favorite.checked=Boolean(current?.favorite);label.append(favorite,document.createTextNode(' Favorite'));form.append(label)}
  const iconField=url&&!url.readOnly?renderBookmarkIconField(form,editor,url):null;
  let destination=null,folderSearch=null,updateInline=()=>{};
  if(['add','folder','category','move'].includes(mode)){
    const search=folderSearch=field(form,'Find destination folder','search',''),options=el('select'),label=el('label','Destination','field');label.append(options);form.append(label);
    const destinationHint=el('p','','helper');form.append(destinationHint);
    const eligible=id=>canDestination(id)&&(mode!=='move'||validMove(topLevel(target),id));
    const setOptions=(preferred=null)=>{
      const previous=preferred||options.value||(mode==='category'&&canDestination('unfiled_____')?'unfiled_____':defaultDestination()),query=search.value.trim();
      const suggestions=query?suggestFolders(state.index,query,{limit:100}):destinationList();
      const matches=suggestions.filter(f=>eligible(f.id));
      options.replaceChildren();
      for(const f of matches){const option=el('option',pathText(f)||f.title);option.value=f.id;options.append(option)}
      if(matches.some(f=>f.id===previous))options.value=previous;
      destinationHint.textContent=options.value?'Destination: '+(pathText(folderBy(options.value))||options.value):'No eligible destination.';
      updateInline();
    };
    search.addEventListener('input',()=>setOptions());options.addEventListener('change',()=>{destinationHint.textContent=options.value?'Destination: '+pathText(folderBy(options.value)):'No eligible destination.';updateInline()});
    setOptions();destination=options;
    if(mode==='add'||mode==='move'){
      const inline=el('div','','inline-destination'),details=el('div','','inline-destination-fields');details.hidden=true;
      const parentHint=el('p','','helper'),folderError=el('p','','helper error');folderError.setAttribute('role','status');
      details.append(parentHint);
      const inlineName=field(details,'New folder name','text','');inlineName.placeholder='My folder';inlineName.maxLength=256;
      const toggle=iconButton('folder-plus','New destination folder',()=>{details.hidden=!details.hidden;toggle.setAttribute('aria-expanded',String(!details.hidden));if(!details.hidden)inlineName.focus()});toggle.setAttribute('aria-expanded','false');
      const inlineCreate=iconButton('plus','Create destination folder',async()=>{
        if(state.busy)return;
        const parentId=options.value,name=inlineName.value.trim();
        if(!eligible(parentId)){folderError.textContent='Choose a writable parent folder.';return}
        if(!name){folderError.textContent='Enter a folder name.';inlineName.focus();return}
        let createdId=null;folderError.textContent='';
        await mutate(async()=>{const created=await service.createFolder({parentId,title:name});createdId=String(created.id)},'Destination folder created.',()=>{
          if(state.editor!==editor)return;
          search.value='';setOptions(createdId);
          if(options.value!==createdId){folderError.textContent='Folder was created, but could not be selected. Find it in the destination list.';return}
          inlineName.value='';details.hidden=true;toggle.setAttribute('aria-expanded','false');updateInline();options.focus();
        },error=>folderError.textContent=error?.message||'Could not create the folder.');
      });
      details.append(inlineCreate,folderError);inline.append(toggle,details);form.append(inline);
      updateInline=()=>{
        const parent=options.value;parentHint.textContent=parent?'Create inside: '+(pathText(folderBy(parent))||parent):'Select a writable parent folder first.';
        inlineCreate.disabled=state.busy||!eligible(parent);inlineName.disabled=state.busy;toggle.disabled=state.busy;
      };
      inlineName.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();inlineCreate.click()}});
      updateInline();
    }
  }
  form.append(errors);
  const actions=el('div','','actions'),submit=el('button',({move:'Move',add:'Save bookmark',folder:'Create folder',category:'Create category',edit:'Save changes',rename:'Rename folder'})[mode]||'Save','primary');submit.type='submit';
  const cancel=btn('Cancel',closeEditor);actions.append(submit,cancel);form.append(actions);
  editor.updateControls=()=>{
    submit.disabled=state.busy||Boolean(iconField?.reading());cancel.disabled=state.busy;close.disabled=state.busy;
    for(const field of [title,url,tags,favorite,destination,folderSearch])if(field)field.disabled=state.busy;
    updateInline();iconField?.update();
  };
  form.addEventListener('submit',event=>{
    event.preventDefault();if(state.busy||iconField?.reading())return;
    errors.textContent='';
    const parsed=url&&!url.readOnly?inspectURL(true):null;
    const name=title?.value.trim()||(mode==='add'&&parsed?parsed.hostname:null),address=url?.readOnly?url.value.trim():parsed?.href,parentId=destination?.value;
    if(url&&!url.readOnly&&!parsed){url.focus();return}
    if(title&&!name){errors.textContent='Enter a title.';title.focus();return}
    if(destination&&!canDestination(parentId)){errors.textContent='Select a valid destination.';destination.focus();return}
    if(mode==='move'){moveItems(target,parentId);return}
    const normalizedTags=tags?parseTags(tags.value):[];
    const metadata={tags:normalizedTags,favorite:Boolean(favorite?.checked)},iconSelection=iconField?.selection(address);
    let iconError=null;
    const applyIcon=async()=>{try{await saveBookmarkIcon(address,iconSelection)}catch(error){iconError=error?.message||'Page icon could not be saved.'}};
    const iconResult=()=>iconError?' Page icon could not be saved: '+iconError:iconSelection===null?' Default icon restored.':iconSelection!==undefined?' Page icon saved locally.':'';
    const finish=()=>{closeEditor();selected.clear();render()},onFailure=error=>errors.textContent=error?.message||'Could not save the item.';
    if(mode==='add'){
      let metadataFailed=false;
      mutate(async()=>{
        const created=await service.createBookmark({parentId,title:name,url:address});
        if(metadata.tags.length||metadata.favorite)try{await updateMeta(created.id,metadata)}catch{metadataFailed=true}
        await applyIcon();
      },()=>(metadataFailed?'Bookmark created, but tags/favorite could not be saved.':'Bookmark created.')+iconResult(),finish,onFailure);
    }
    if(mode==='edit')mutate(async()=>{await service.updateBookmark(target,url.readOnly?{title:name}:{title:name,url:address});await updateMeta(target,metadata);await applyIcon()},()=> 'Bookmark updated.'+iconResult(),finish,onFailure);
    if(mode==='category'){
      let createdId=null,pinned=false;
      mutate(async()=>{
        const created=await service.createFolder({parentId,title:name});createdId=String(created.id);
        try{await saveCategoryPin(createdId,true,true);pinned=true}catch{}
      },()=>pinned?'Category created and pinned.':'Folder created, but the category shortcut could not be saved.',()=>{
        finish();if(createdId&&folderBy(createdId))navigate('folder',createdId);
      },onFailure);
    }
    if(mode==='folder')mutate(()=>service.createFolder({parentId,title:name}),'Folder created.',finish,onFailure);
    if(mode==='rename')mutate(()=>service.renameFolder(target,name),'Folder renamed.',finish,onFailure);
  });
  editor.updateControls();
  (url||title||destination)?.focus();
  if(mode==='move')pane.scrollIntoView({block:'nearest'});
}
function field(form,labelText,type,value){
  const label=el('label',labelText,'field'),input=el('input');input.type=type;input.value=value;label.append(input);form.append(label);return input;
}
const MAX_IMPORT_BYTES=10*1024*1024;
function downloadText(content,type,name){
  const url=URL.createObjectURL(new Blob([content],{type}));
  const anchor=el('a');anchor.href=url;anchor.download=name;anchor.hidden=true;
  document.body.append(anchor);
  try{anchor.click()}finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
}
async function exportLocal(type){
  if(state.busy)return;
  state.busy=true;renderControls();
  try{
    await refresh();
    if(type==='html')downloadText(exportBookmarksHtml(state.tree),'text/html;charset=utf-8','akane-bookmarks.html');
    else downloadText(exportBackupJson(state.tree,state.meta),'application/json;charset=utf-8','akane-bookmark-backup.json');
    message('Export download requested. Check your browser downloads.');
  }catch(error){fail(error)}
  finally{finishBusy()}
}
function renderPageIconImport(pane,editor){
  const block=el('section','','transfer-block page-icon-block');
  block.append(el('h3','Import page icons'),el('p','In desktop Firefox, open Bookmarks Library (Ctrl+Shift+O) → Import and Backup → Export Bookmarks to HTML. Choose that local file below to display the icons Firefox saved for visited bookmarks. Only embedded, validated image data matching existing addresses is used. No sites are contacted and no bookmarks are created. Max 10 MiB.','helper'));
  const label=el('label','HTML file with embedded icons','field'),file=el('input');file.type='file';file.accept='.html,.htm,text/html';file.id='page-icon-file';label.append(file);block.append(label);
  const previewBox=el('div','','transfer-preview page-icon-preview');previewBox.hidden=true;previewBox.setAttribute('role','status');block.append(previewBox);
  const confirmLabel=el('label','','transfer-confirm'),confirm=el('input');confirm.type='checkbox';confirm.id='page-icon-confirm';confirmLabel.append(confirm,document.createTextNode(' Apply these matching icons locally. Existing icons are kept.'));block.append(confirmLabel);
  const feedback=el('p','','helper');feedback.setAttribute('role','status');block.append(feedback);
  let preview=null,sourceText=null,reading=false,token=0,clearArmed=false;
  const apply=iconButton('upload','Apply reviewed icons',applyIcons),clear=iconButton('trash','Clear stored page icons',()=>{clearArmed=true;update()}),clearActions=el('div','','actions');
  apply.id='page-icon-apply';clear.id='page-icon-clear';
  const clearConfirm=btn('Confirm clear',async()=>{
    if(state.busy||!clearArmed)return;
    state.busy=true;update();renderControls();
    try{
      await api.storage.local.remove('pageIcons');await refresh();
      clearArmed=false;feedback.textContent='Stored page icons cleared. Firefox bookmarks were not changed.';feedback.classList.remove('error');message(feedback.textContent);
    }catch(error){feedback.textContent=error?.message||'Could not clear local page icons.';feedback.classList.add('error');message(feedback.textContent,true)}
    finally{finishBusy()}
  });
  clearActions.append(clearConfirm,btn('Cancel clear',()=>{clearArmed=false;update()}));block.append(apply,clear,clearActions);pane.append(block);
  function update(){
    file.disabled=state.busy;confirm.disabled=state.busy||reading||!preview?.matched;
    apply.disabled=state.busy||reading||!preview?.matched||!confirm.checked;
    clear.disabled=state.busy;clearActions.hidden=!clearArmed;clearConfirm.disabled=state.busy;
  }
  function present(result){
    preview=result;
    previewBox.replaceChildren(el('strong','Icon preview'),el('p',String(result.matched)+' matching safe icon(s) · '+String(result.skipped)+' skipped'));
    previewBox.append(el('p','Duplicates and invalid or oversized images are skipped. Existing cached icons and the local size limit are preserved.','helper'));previewBox.hidden=false;
  }
  confirm.addEventListener('change',update);
  file.addEventListener('change',async()=>{
    if(state.busy)return;
    const chosen=file.files?.[0],current=++token;
    preview=null;sourceText=null;reading=false;confirm.checked=false;previewBox.hidden=true;feedback.textContent='';feedback.classList.remove('error');
    if(!chosen){update();return}
    if(chosen.size>MAX_IMPORT_BYTES){feedback.textContent='File exceeds 10 MiB. Choose a smaller HTML file.';feedback.classList.add('error');update();return}
    reading=true;feedback.textContent='Reading local HTML…';update();
    try{
      const text=await chosen.text();
      if(current!==token||state.editor!==editor)return;
      const existing=state.index.rows.map(row=>row.url);
      const result=extractEmbeddedBookmarkIcons(text,existing);
      sourceText=text;present(result);
      feedback.textContent=result.matched?'Review the counts before applying.':"No matching embedded icons found. Export from Firefox after visiting the bookmarks; AKANE’s own HTML export does not include icons.";
    }catch(error){
      if(current!==token||state.editor!==editor)return;
      feedback.textContent=error?.message||'Could not preview local page icons.';feedback.classList.add('error');
    }finally{if(current===token&&state.editor===editor){reading=false;update()}}
  });
  async function applyIcons(){
    if(state.busy||reading||!preview?.matched||!confirm.checked||sourceText===null)return;
    state.busy=true;confirm.checked=false;feedback.classList.remove('error');update();renderControls();
    try{
      const tree=await service.getTree(),existing=[];
      function visit(node){if(typeof node.url==='string')existing.push(node.url);for(const child of node.children||[])visit(child)}
      for(const root of tree)visit(root);
      const fresh=extractEmbeddedBookmarkIcons(sourceText,existing);
      const before=Object.keys(preview.icons).sort(),after=Object.keys(fresh.icons).sort();
      if(before.length!==after.length||before.some((key,index)=>key!==after[index])){
        present(fresh);feedback.textContent='Firefox bookmarks changed. Review the updated preview before applying.';return
      }
      const {pageIcons}=await api.storage.local.get('pageIcons'), merged=mergePageIcons(pageIcons||{},fresh.icons);
      if(merged.added>0)await api.storage.local.set({pageIcons:merged.icons});
      await refresh();
      feedback.textContent=merged.added+' new icon(s) stored locally · '+merged.skipped+' not added. Firefox bookmarks were not changed.';
      message(feedback.textContent);preview=null;sourceText=null;previewBox.hidden=true;file.value='';
    }catch(error){feedback.textContent=error?.message||'Could not apply local page icons.';feedback.classList.add('error');message(feedback.textContent,true)}
    finally{finishBusy()}
  }
  update();
  return update;
}
function renderTransfer(pane,editor){
  const exportBlock=el('section','','transfer-block'), exportHtml=iconButton('download','Export bookmarks (HTML)',()=>exportLocal('html')),exportJson=iconButton('download','Export backup (JSON)',()=>exportLocal('json'));
  exportBlock.append(el('h3','Export'),el('p','Save local files. JSON includes AKANE tags and favorites; HTML is for bookmark exchange.','helper'),exportHtml,exportJson);
  pane.append(exportBlock);
  const updatePageIconControls=renderPageIconImport(pane,editor);
  const form=el('form','','transfer-block');pane.append(form);
  form.append(el('h3','Import into a new folder'),el('p','Preview a local HTML bookmark file or AKANE JSON backup. Existing bookmarks will not be replaced. Unsafe addresses are skipped. Max 10 MiB.','helper'));
  const fileLabel=el('label','Choose local file','field'),file=el('input');file.type='file';file.accept='.html,.htm,.json,text/html,application/json';fileLabel.append(file);form.append(fileLabel);
  const wrapper=field(form,'New folder name','text','Imported bookmarks');wrapper.required=true;wrapper.maxLength=256;
  const folderFilter=field(form,'Find destination folder','search','');
  const destLabel=el('label','Destination','field'),dest=el('select');dest.required=true;destLabel.append(dest);form.append(destLabel);
  const previewBox=el('div','','transfer-preview');previewBox.hidden=true;previewBox.setAttribute('role','status');form.append(previewBox);
  const confirmLabel=el('label','','transfer-confirm'),confirm=el('input');confirm.type='checkbox';confirmLabel.append(confirm,document.createTextNode(' Create a new folder with these reviewed items.'));form.append(confirmLabel);
  const feedback=el('p','','helper');feedback.setAttribute('role','status');form.append(feedback);
  const submit=el('button','Import reviewed items','primary');submit.type='submit';submit.disabled=true;form.append(submit);
  let preview=null, reading=false, token=0, done=false;
  const setDestinations=()=>{
    const previous=dest.value||defaultDestination(),query=folderFilter.value.trim();
    const candidates=(query?suggestFolders(state.index,query,{limit:100}):destinationList()).filter(f=>canDestination(f.id));
    dest.replaceChildren();
    for(const f of candidates){const option=el('option',pathText(f)||f.title);option.value=f.id;dest.append(option)}
    if(candidates.some(f=>f.id===previous))dest.value=previous;
  };
  editor.updateControls=()=>{
    exportHtml.disabled=state.busy;exportJson.disabled=state.busy;updatePageIconControls();
    const close=pane.querySelector('.details-header button');if(close)close.disabled=state.busy;
    for(const field of [file,wrapper,folderFilter,dest,confirm])field.disabled=state.busy;
    submit.disabled=state.busy||reading||done||!preview||!preview.bookmarks&&!preview.folders||!confirm.checked||!wrapper.value.trim()||!canDestination(dest.value);
  };
  const invalidateConfirmation=()=>{confirm.checked=false;editor.updateControls()};
  setDestinations();
  folderFilter.addEventListener('input',()=>{setDestinations();invalidateConfirmation()});
  dest.addEventListener('change',invalidateConfirmation);wrapper.addEventListener('input',invalidateConfirmation);
  confirm.addEventListener('change',editor.updateControls);
  file.addEventListener('change',async()=>{
    if(state.busy)return;
    const chosen=file.files?.[0],current=++token;preview=null;done=false;reading=false;confirm.checked=false;previewBox.hidden=true;feedback.textContent='';feedback.classList.remove('error');
    if(!chosen){editor.updateControls();return}
    if(chosen.size>MAX_IMPORT_BYTES){feedback.textContent='File exceeds 10 MiB. Choose a smaller file.';feedback.classList.add('error');editor.updateControls();return}
    reading=true;feedback.textContent='Reading local file…';editor.updateControls();
    try{
      const text=await chosen.text();
      if(current!==token||state.editor!==editor)return;
      preview=previewImport(text,'auto');
      if(!preview||!Array.isArray(preview.roots))throw Error('The file could not be previewed.');
      const folders=Number(preview.folders)||0,bookmarks=Number(preview.bookmarks)||0,skipped=Number(preview.skipped)||0;
      previewBox.replaceChildren(el('strong','Preview'),el('p',folders+' folders · '+bookmarks+' bookmarks · '+skipped+' skipped'));
      if(skipped)previewBox.append(el('p','Skipped entries, including unsupported or unsafe URLs, will not be imported.','helper'));
      if(Array.isArray(preview.warnings)&&preview.warnings.length){
        const list=el('ul');
        for(const warning of preview.warnings.slice(0,8))list.append(el('li',String(warning)));
        if(preview.warnings.length>8)list.append(el('li',String(preview.warnings.length-8)+' additional warnings'));
        previewBox.append(list);
      }
      previewBox.hidden=false;feedback.textContent=folders||bookmarks?'Review the preview and destination before confirming.':'No supported bookmarks or folders found.';
    }catch(error){
      if(current!==token||state.editor!==editor)return;
      preview=null;feedback.textContent=error?.message||'Could not preview this file.';feedback.classList.add('error');
    }finally{if(current===token&&state.editor===editor){reading=false;editor.updateControls()}}
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(state.busy||reading||done||!preview||!confirm.checked||!wrapper.value.trim()||!canDestination(dest.value)||!preview.bookmarks&&!preview.folders)return;
    const options={parentId:dest.value,title:wrapper.value.trim()};
    state.busy=true;confirm.checked=false;feedback.classList.remove('error');feedback.textContent='Importing into a new folder…';editor.updateControls();renderControls();
    try{
      const result=await importIntoNewFolder(service,preview,options);
      done=true;
      const entries=Object.entries(result.metadata||{});
      let metadataFailed=false;
      if(entries.length){
        const data=Object.fromEntries(entries.map(([id,value])=>[PREFIX+id,{tags:Array.isArray(value.tags)?value.tags:[],favorite:value.favorite===true}]));
        try{await api.storage.local.set(data)}catch{metadataFailed=true}
      }
      const count=value=>Array.isArray(value)?value.length:Number(value)||0;
      const counts=count(result.createdFolders)+' folders and '+count(result.createdBookmarks)+' bookmarks created.';
      try{await refresh()}catch(error){feedback.textContent=counts+' Collection refresh failed; the created items were kept.';feedback.classList.add('error');message(feedback.textContent,true);return}
      feedback.textContent=counts+(metadataFailed?' Bookmarks were kept, but local tags/favorites could not be saved.':' Import complete.');
      feedback.classList.toggle('error',metadataFailed);message(feedback.textContent,metadataFailed);
    }catch(error){
      const count=value=>Array.isArray(value)?value.length:Number(value)||0;
      const folders=count(error?.createdFolders),bookmarks=count(error?.createdBookmarks);
      const partial=Boolean(error?.folderId||folders||bookmarks);
      feedback.textContent=(partial?'Partial import kept: '+folders+' folders, '+bookmarks+' bookmarks created. Nothing was deleted. A retry creates a new folder. ':'Import failed. ')+(error?.message||'Could not import the reviewed file.');
      if(error?.remaining!==undefined&&Number.isFinite(Number(error.remaining)))feedback.textContent+=' Remaining: '+Number(error.remaining)+'.';
      feedback.classList.add('error');message(feedback.textContent,true);
      try{await refresh()}catch{}
    }finally{finishBusy()}
  });
  editor.updateControls();
}
function renderSettings(pane){
  const form=el('form');pane.append(form);
  const themeLabel=el('label','Appearance','field'), select=el('select');
  for(const [value,label] of [['system','System'],['light','Light'],['dark','Dark']]){const option=el('option',label);option.value=value;select.append(option)}
  select.value=state.appearance.theme;themeLabel.append(select);form.append(themeLabel);
  const accent=field(form,'Accent color','color',state.appearance.accent),swatches=el('div','','swatches');form.append(swatches);
  for(const color of ['#ec8e7f','#d7b55e','#8fbda8','#87a8df','#b59ad6','#808793']){
    const button=btn('',()=>accent.value=color,'Accent '+color);button.style.backgroundColor=color;swatches.append(button);
  }
  const submit=el('button','Save appearance','primary');submit.type='submit';form.append(submit);
  form.addEventListener('submit',async event=>{event.preventDefault();if(!/^#[a-f0-9]{6}$/i.test(accent.value))return;
    try{state.appearance={theme:select.value,accent:accent.value};await api.storage.local.set({appearance:state.appearance});applyAppearance();message('Appearance saved.')}catch(error){fail(error)}
  });
  form.append(el('p','Your theme, accent, tags and favorites are stored only in this Firefox profile.','helper'));
}
let confirmation=null;
function confirmDelete(ids){
  if(state.busy||confirmation)return;
  ids=topLevel(ids).filter(usable);if(!ids.length)return;
  const folders=ids.filter(id=>folderBy(id));
  const requiresRecursive=folders.some(id=>(lookup(id).children||[]).length>0);
  $('confirm-title').textContent='Delete '+ids.length+' item'+(ids.length===1?'':'s')+'?';
  $('confirm-text').textContent='This removes the selected item(s) from Firefox bookmarks. This cannot be undone here.';
  $('recursive-label').hidden=!requiresRecursive;$('recursive').checked=false;$('confirm-yes').disabled=requiresRecursive;
  confirmation={ids,requiresRecursive};$('confirm').showModal();
}
$('recursive').addEventListener('change',()=>$('confirm-yes').disabled=confirmation?.requiresRecursive&&!$('recursive').checked);
$('confirm-no').addEventListener('click',()=>$('confirm').close());$('confirm').addEventListener('close',()=>{confirmation=null});
$('confirm-yes').addEventListener('click',()=>{
  const request=confirmation,recursive=$('recursive').checked;
  if(!request||state.busy||request.requiresRecursive&&!recursive)return;
  $('confirm').close();confirmation=null;
  mutate(async()=>{
    for(const id of request.ids){if(!usable(id))throw Error('A selected item changed. Refresh and try again.');
      const folder=folderBy(id),nested=folder&&recursive?state.index.rows.filter(row=>row.ancestorIds?.includes(id)).map(row=>PREFIX+row.id):[];
      const removedPins=folder?new Set([id,...(recursive?state.index.folders.filter(row=>row.ancestorIds?.includes(id)).map(row=>row.id):[])]):null;
      await service.removeItem(id,{recursive:Boolean(folder&&recursive)});await api.storage.local.remove([PREFIX+id,...nested]);
      if(removedPins){
        try{const stored=await api.storage.local.get('categoryPins'),pins=stored.categoryPins;if(Array.isArray(pins)&&pins.some(pin=>removedPins.has(pin)))await api.storage.local.set({categoryPins:pins.filter(pin=>!removedPins.has(pin))})}catch{}
      }}
  },'Selected items deleted.',()=>{selected.clear();closeEditor();render()});
});
$('search').addEventListener('input',()=>{
  clearTimeout(searchTimer);state.searchPending=true;selected.clear();
  for(const item of $('items').querySelectorAll('.item.selected')){item.classList.remove('selected');item.querySelector('input[type=checkbox]').checked=false}
  renderControls();
  searchTimer=setTimeout(()=>{state.searchPending=false;state.query=$('search').value.trim();state.page=0;selected.clear();render()},100);
});
$('page-prev').addEventListener('click',()=>{state.page--;renderPage()});
$('page-next').addEventListener('click',()=>{state.page++;renderPage()});
$('sort').addEventListener('change',()=>{state.sort=$('sort').value;state.page=0;renderItems()});
$('list-layout').addEventListener('click',()=>{state.layout='list';$('items').classList.remove('grid');renderPage()});
$('grid-layout').addEventListener('click',()=>{state.layout='grid';$('items').classList.add('grid');renderPage()});
$('new-bookmark').addEventListener('click',()=>openEditor('add'));
$('new-folder-side').addEventListener('click',()=>openEditor('folder'));
$('new-category').addEventListener('click',()=>openEditor('category'));
$('settings').addEventListener('click',()=>openEditor('settings'));
$('transfer').addEventListener('click',()=>openEditor('transfer'));
$('page-icons')?.addEventListener('click',()=>openEditor('page-icons'));
$('undo-move').addEventListener('click',performUndo);
$('select-all').addEventListener('change',()=>{selected.clear();if($('select-all').checked)for(const id of state.selectable)selected.add(id);renderPage()});
$('clear-selected').addEventListener('click',()=>{selected.clear();renderPage()});
$('move-selected').addEventListener('click',()=>openEditor('move',[...selected]));
$('tag-selected').addEventListener('click',openTagDialog);
$('tag-form').addEventListener('submit',submitTags);
$('tag-cancel').addEventListener('click',()=>$('tag-dialog').close());
$('tag-dialog').addEventListener('cancel',event=>{if(state.busy)event.preventDefault()});
$('undo-selection').addEventListener('click',async()=>{await performUndo();if($('status').classList.contains('error'))$('status').scrollIntoView({block:'nearest'})});
new ResizeObserver(()=>{const height=$('selection-tools').offsetHeight;document.documentElement.style.setProperty('--selection-offset',height?height+8+'px':'0px')}).observe($('selection-tools'));
$('delete-selected').addEventListener('click',()=>confirmDelete([...selected]));
document.addEventListener('keydown',event=>{if(event.key==='/'&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.target.matches?.('input,textarea,select,[contenteditable]')){event.preventDefault();$('search').focus()}});
try{await loadAppearance();await refresh()}catch(error){fail(error);renderControls()}
