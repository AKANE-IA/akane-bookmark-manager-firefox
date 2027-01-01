export const MAX_TAGS=30;
export const MAX_TAG_LENGTH=80;

export function parseTags(text){
  return [...new Set(String(text).split(',').map(t=>t.trim()).filter(Boolean))].slice(0,MAX_TAGS).map(t=>t.slice(0,MAX_TAG_LENGTH));
}

export function applyTagChange(current,tags,mode){
  if(mode==='remove'){
    const removed=new Set(tags),next=current.filter(tag=>!removed.has(tag));
    return {tags:next,changed:next.length!==current.length};
  }
  if(mode!=='add')throw Error('Choose whether to add or remove tags.');
  const present=new Set(current),next=[...current];
  for(const tag of tags){
    if(present.has(tag))continue;
    present.add(tag);next.push(tag);
  }
  return {tags:next,changed:next.length!==current.length};
}

export async function updateStoredTags(storage,keys,tags,mode){
  const stored=await storage.get(keys),updates={};
  for(const key of keys){
    const current=stored[key]||{};
    const result=applyTagChange(Array.isArray(current.tags)?current.tags.filter(t=>typeof t==='string'):[],tags,mode);
    if(!result.changed)continue;
    if(mode==='add'&&result.tags.length>MAX_TAGS)throw Error('A selected bookmark would exceed '+MAX_TAGS+' tags. Nothing was changed.');
    updates[key]={tags:result.tags,favorite:current.favorite===true};
  }
  const changed=Object.keys(updates).length;
  if(changed)await storage.set(updates);
  return {changed};
}
