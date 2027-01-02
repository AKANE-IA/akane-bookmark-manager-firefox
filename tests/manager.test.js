function assert(condition,message){if(!condition)throw Error(message)}
function equal(actual,expected,message){assert(JSON.stringify(actual)===JSON.stringify(expected),`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)}

async function until(check,message){
  for(let i=0;i<300;i++){if(check())return;await new Promise(done=>setTimeout(done,10))}
  throw Error('Timed out: '+message);
}

function mockBrowser(count){
  const folder=(id,title,parentId,children=[])=>({id,title,parentId,type:'folder',children});
  const source=folder('source','Source','toolbar_____'),target=folder('target','Target','toolbar_____');
  for(let i=0;i<count;i++)source.children.push({id:'b'+i,parentId:'source',type:'bookmark',title:'Bookmark '+i,url:'https://example.com/'+i,dateAdded:i});
  const toolbar=folder('toolbar_____','Toolbar','root________',[source,target]);
  const root={id:'root________',title:'',type:'folder',children:[toolbar]};
  const find=(id,node=root)=>node.id===id?node:(node.children||[]).map(child=>find(id,child)).find(Boolean);
  const reindex=(node=root)=>(node.children||[]).forEach((child,index)=>{child.index=index;child.parentId=node.id;reindex(child)});
  reindex();
  const data={'bookmarkMeta:b0':{tags:['first'],favorite:true}};
  return {data,find,api:{
    bookmarks:{
      getTree:async()=>structuredClone([root]),
      get:async id=>[structuredClone(find(id))],
      create:async()=>{throw Error('unused')},
      update:async()=>{throw Error('unused')},
      remove:async()=>{throw Error('unused')},
      move:async(id,{parentId,index})=>{
        const node=find(id),from=find(node.parentId),to=find(parentId);
        from.children.splice(from.children.indexOf(node),1);
        to.children.splice(index??to.children.length,0,node);
        reindex();return structuredClone(node);
      }
    },
    storage:{onChanged:{addListener(){}},local:{
      get:async keys=>{
        const names=keys===null?Object.keys(data):[keys].flat();
        return Object.fromEntries(names.filter(key=>key in data).map(key=>[key,structuredClone(data[key])]));
      },
      set:async values=>{Object.assign(data,structuredClone(values))},
      remove:async keys=>{for(const key of [keys].flat())delete data[key]}
    }},
    tabs:{create:async()=>{}}
  }};
}

async function openManager(width,height,count=60){
  const markup=await (await fetch('../manager.html')).text();
  const parsed=new DOMParser().parseFromString(markup,'text/html');
  for(const script of parsed.querySelectorAll('script'))script.remove();
  const base=parsed.createElement('base');base.href=new URL('../',location.href).href;parsed.head.prepend(base);
  const frame=document.createElement('iframe');
  frame.style.cssText=`position:fixed;left:0;top:0;border:0;width:${width}px;height:${height}px`;
  document.body.append(frame);
  const win=frame.contentWindow,doc=win.document,mock=mockBrowser(count);
  doc.open();doc.write('<!doctype html>'+parsed.documentElement.outerHTML);doc.close();
  Object.defineProperty(win,'browser',{value:mock.api,configurable:true});
  const script=doc.createElement('script');script.type='module';script.src='src/responsive.js';doc.body.append(script);
  const $=id=>doc.getElementById(id);
  await until(()=>doc.querySelectorAll('#items .item').length&&doc.styleSheets.length,'manager load');
  await until(()=>win.getComputedStyle(doc.querySelector('.shell')).display==='grid','styles');
  doc.querySelector('#folder-tree .tree-toggle').click();
  [...doc.querySelectorAll('#folder-tree .nav-button')].find(node=>node.title==='Open folder Source').click();
  const boxes=()=>[...doc.querySelectorAll('#items .item input[type=checkbox]')];
  return {frame,win,doc,mock,$,boxes,close:()=>frame.remove()};
}

function reachable(page,id){
  const node=page.$(id),rect=node.getBoundingClientRect();
  assert(rect.width>0&&rect.top>=0&&rect.bottom<=page.win.innerHeight&&rect.left>=0&&rect.right<=page.win.innerWidth,id+' is outside the viewport');
  assert(node.contains(page.doc.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),id+' is obstructed');
}

async function selectAtBottom(page,indexes){
  for(const index of indexes)page.boxes().at(index).click();
  page.win.scrollTo(0,page.doc.documentElement.scrollHeight);
  await new Promise(done=>setTimeout(done,50));
  assert(page.win.scrollY>500,'list did not scroll');
}

async function submitTags(page,mode,text){
  page.$('tag-selected').click();
  assert(page.$('tag-dialog').open,'dialog did not open');
  page.doc.querySelector(`input[name=mode][value=${mode}]`).click();
  page.$('tag-input').value=text;
  page.$('tag-form').requestSubmit();
}

const layouts=[[1400,700],[1000,600],[760,600],[360,640]];
const cases={};
for(const [width,height] of layouts)cases[`toolbar stays reachable and unobstructed at ${width}x${height}`]=async()=>{
  const page=await openManager(width,height);
  try{
    await selectAtBottom(page,[-1,-2]);
    for(const id of ['move-selected','tag-selected','delete-selected','clear-selected'])reachable(page,id);
    assert(page.doc.documentElement.scrollWidth<=page.win.innerWidth,'horizontal overflow');
    const control=page.boxes().at(-12);control.focus({preventScroll:true});control.scrollIntoView({block:'start'});
    assert(control.getBoundingClientRect().top>=page.$('selection-tools').getBoundingClientRect().bottom,'focused row is hidden under the toolbar');
  }finally{page.close()}
};

cases['batch tags persist for selected bookmarks only and preserve bookmark data']=async()=>{
  const page=await openManager(1000,600);
  try{
    const before=JSON.stringify(await page.mock.api.bookmarks.getTree());
    page.boxes()[0].click();page.boxes()[1].click();
    await submitTags(page,'add',' read , later,read ');
    await until(()=>!page.$('tag-dialog').open,'add');
    equal(page.mock.data['bookmarkMeta:b0'],{tags:['first','read','later'],favorite:true},'first');
    equal(page.mock.data['bookmarkMeta:b1'],{tags:['read','later'],favorite:false},'second');
    equal(page.mock.data['bookmarkMeta:b2'],undefined,'unselected');
    assert(page.doc.querySelector('#items .item .tags').textContent.includes('later'),'tags not rendered');
    await until(()=>!page.boxes()[0].disabled&&!page.$('select-all').disabled,'idle');
    page.boxes()[0].click();
    await submitTags(page,'remove','read');
    await until(()=>!page.$('tag-dialog').open,'remove');
    equal(page.mock.data['bookmarkMeta:b0'],{tags:['first','later'],favorite:true},'removed');
    equal(page.mock.data['bookmarkMeta:b1'],{tags:['read','later'],favorite:false},'other kept');
    equal(JSON.stringify(await page.mock.api.bookmarks.getTree()),before,'tree changed');
  }finally{page.close()}
};

cases['batch tags validate, cancel and require a selected bookmark']=async()=>{
  const page=await openManager(1000,600);
  try{
    assert(page.$('tag-selected').disabled,'enabled without selection');
    page.boxes()[0].click();
    await submitTags(page,'add',' , ');
    assert(page.$('tag-dialog').open&&page.$('tag-error').textContent,'empty input accepted');
    page.$('tag-input').value='discard';page.$('tag-cancel').click();
    assert(!page.$('tag-dialog').open,'cancel');
    equal(Object.keys(page.mock.data),['bookmarkMeta:b0'],'cancel wrote data');
    page.$('clear-selected').click();
    page.doc.querySelector('#breadcrumb button:nth-of-type(2)').click();
    page.boxes()[0].click();
    assert(page.$('tag-selected').disabled,'enabled for folders only');
  }finally{page.close()}
};

cases['batch tags over the limit are rejected with feedback and change nothing']=async()=>{
  const page=await openManager(1000,600);
  try{
    page.mock.data['bookmarkMeta:b1']={tags:Array.from({length:30},(_,i)=>'t'+i),favorite:false};
    const before=JSON.stringify(page.mock.data);
    page.boxes()[0].click();page.boxes()[1].click();
    await submitTags(page,'add','extra');
    await until(()=>page.$('tag-error').textContent&&!page.$('tag-input').disabled,'rejection');
    equal(page.$('tag-error').textContent,'A selected bookmark would exceed 30 tags. Nothing was changed.','message');
    assert(page.$('tag-dialog').open,'dialog closed');
    equal(JSON.stringify(page.mock.data),before,'data changed');
    equal(page.$('selected-count').textContent,'2 selected','selection lost');
  }finally{page.close()}
};

for(const [width,height] of layouts)cases[`move editor is reachable from the bottom of the list at ${width}x${height}`]=async()=>{
  const page=await openManager(width,height);
  try{
    await selectAtBottom(page,[-1,-2]);
    const before=page.win.scrollY;
    page.$('move-selected').click();
    await new Promise(done=>setTimeout(done,50));
    const select=page.$('details').querySelector('select'),rect=select.getBoundingClientRect();
    assert(rect.top>=0&&rect.bottom<=page.win.innerHeight,'destination is outside the viewport');
    assert(select.contains(page.doc.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),'destination is obstructed');
    assert(page.doc.activeElement===select,'destination is not focused');
    if(width>1100)assert(page.win.scrollY>500&&Math.abs(page.win.scrollY-before)<200,'desktop view jumped from '+before+' to '+page.win.scrollY);
    else assert(page.win.scrollY<before,'narrow view did not scroll to the editor');
  }finally{page.close()}
};

cases['undo stays in the sticky toolbar after moving and restores the order']=async()=>{
  const page=await openManager(760,600);
  try{
    const ids=()=>page.mock.find('source').children.map(node=>node.id);
    const before=ids();
    await selectAtBottom(page,[-1,-2]);
    page.$('move-selected').click();
    const select=page.$('details').querySelector('select');select.value='target';
    page.$('details').querySelector('form').requestSubmit();
    await until(()=>!page.$('undo-selection').hidden&&!page.$('undo-selection').disabled,'move');
    equal(ids().length,before.length-2,'moved');
    page.win.scrollTo(0,page.doc.documentElement.scrollHeight);
    reachable(page,'undo-selection');
    page.$('undo-selection').click();
    await until(()=>page.$('status').textContent==='Last move undone.','undo');
    assert(page.$('undo-selection').hidden,'undo still offered');
    equal(ids(),before,'order');
  }finally{page.close()}
};

cases['undo remains available when a folder is emptied']=async()=>{
  const page=await openManager(1000,600,2);
  try{
    page.$('select-all').click();page.$('move-selected').click();
    page.$('details').querySelector('select').value='target';
    page.$('details').querySelector('form').requestSubmit();
    await until(()=>!page.$('undo-selection').hidden&&!page.$('undo-selection').disabled,'move');
    assert(!page.$('selection-tools').hidden&&page.$('move-selected').hidden,'empty folder toolbar');
    reachable(page,'undo-selection');
  }finally{page.close()}
};

export async function runManagerTests(){
  const report=[];
  for(const [name,run] of Object.entries(cases)){
    try{await run();report.push({name,passed:true})}catch(error){report.push({name,passed:false,error:String(error)})}
  }
  return report;
}
