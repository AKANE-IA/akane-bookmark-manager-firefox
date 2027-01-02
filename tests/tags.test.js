import {parseTags,applyTagChange,updateStoredTags} from '../src/tags.js';

function equal(actual,expected,message){
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function memoryStorage(initial){
  const data=structuredClone(initial),writes=[];
  return {data,writes,
    get:async keys=>Object.fromEntries(keys.filter(key=>key in data).map(key=>[key,structuredClone(data[key])])),
    set:async values=>{writes.push(structuredClone(values));Object.assign(data,structuredClone(values))}};
}

const cases={
  'parseTags trims, deduplicates and limits like the editor':()=>{
    equal(parseTags(' a, b ,,a, B '),['a','b','B'],'normalized');
    equal(parseTags(Array.from({length:40},(_,i)=>'t'+i).join(',')).length,30,'count limit');
    equal(parseTags('x'.repeat(100))[0].length,80,'length limit');
    equal(parseTags(' , '),[],'empty');
  },
  'a batch that would exceed the tag limit changes no bookmark':async()=>{
    const current=Array.from({length:29},(_,i)=>'t'+i);
    const initial={'m:1':{tags:[],favorite:true},'m:2':{tags:current,favorite:false}},storage=memoryStorage(initial);
    let message='';try{await updateStoredTags(storage,['m:1','m:2'],['new','extra'],'add')}catch(error){message=error.message}
    equal(message,'A selected bookmark would exceed 30 tags. Nothing was changed.','error');
    equal(storage.writes.length,0,'writes');equal(storage.data,initial,'data');
    equal(await updateStoredTags(storage,['m:1','m:2'],['t0','new'],'add'),{changed:2},'exactly at the limit');
    equal(storage.data['m:2'].tags,[...current,'new'],'tags');
  },
  'removing keeps other tags':()=>equal(applyTagChange(['a','b','c'],['b','zz'],'remove').tags,['a','c'],'tags'),
  'unknown mode is rejected':()=>{
    let rejected=false;try{applyTagChange([],['a'],'replace')}catch{rejected=true}
    equal(rejected,true,'rejected');
  },
  'batch add persists in one write, preserving favorites and unselected entries':async()=>{
    const storage=memoryStorage({'m:1':{tags:['old'],favorite:true},'m:3':{tags:['keep'],favorite:false}});
    const result=await updateStoredTags(storage,['m:1','m:2'],['new'],'add');
    equal(result,{changed:2},'result');
    equal(storage.writes.length,1,'writes');
    equal(storage.data,{'m:1':{tags:['old','new'],favorite:true},'m:3':{tags:['keep'],favorite:false},'m:2':{tags:['new'],favorite:false}},'data');
  },
  'batch change with no effect writes nothing':async()=>{
    const storage=memoryStorage({'m:1':{tags:['a'],favorite:false}});
    equal(await updateStoredTags(storage,['m:1','m:2'],['zz'],'remove'),{changed:0},'result');
    equal(storage.writes.length,0,'writes');
  },
  'storage failures are reported to the caller':async()=>{
    const storage=memoryStorage({});storage.set=async()=>{throw Error('disk')};
    let message='';try{await updateStoredTags(storage,['m:1'],['a'],'add')}catch(error){message=error.message}
    equal(message,'disk','error');
  }
};

export async function runTagTests(){
  const report=[];
  for(const [name,run] of Object.entries(cases)){
    try{await run();report.push({name,passed:true})}catch(error){report.push({name,passed:false,error:String(error)})}
  }
  return report;
}
