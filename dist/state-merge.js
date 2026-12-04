// Rebase only the changes made between two local states; the latest vault is
// authoritative for everything else. A conflicting edit is never replayed
// against a freshly accepted hash.
const own=(value,key)=>Object.hasOwn(value,key)?value[key]:undefined;
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const collections=new Set(['areas','projects','tasks','ideas','habits']);
const same=(a,b)=>a===b||a==null&&b==null||
 Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((item,i)=>same(item,b[i]))||
 record(a)&&record(b)&&[...new Set([...Object.keys(a),...Object.keys(b)])].every(key=>same(own(a,key),own(b,key)));
const ids=items=>items.map(item=>item.id);
const indexed=items=>new Map(items.map(item=>[item.id,item]));
export class StateMergeConflict extends Error{
 constructor(path){
  super('Изменение пересекается с другой правкой: '+path.join(' / '));
  this.name='StateMergeConflict';
 }
}

export function mergeState(before,edited,latest){
 function merge(base,draft,current,path){
  if(same(base,draft)||same(draft,current))return current;
  if(path.length===1&&collections.has(path[0])&&[base,draft,current].every(Array.isArray)){
   const known=indexed(base),local=indexed(draft),remote=indexed(current),items=new Map();
   for(const id of new Set([...remote.keys(),...local.keys(),...known.keys()])){
    const item=merge(known.get(id),local.get(id),remote.get(id),[...path,id]);
    if(item!==undefined)items.set(id,item);
   }
   const shared=id=>known.has(id)&&local.has(id)&&remote.has(id);
   const original=ids(base).filter(shared),intended=ids(draft).filter(shared),visible=ids(current).filter(shared);
   const reorder=!same(original,intended);
   if(reorder&&!same(original,visible)&&!same(intended,visible))throw new StateMergeConflict(path);
   let slot=0;
   const order=ids(current).filter(id=>items.has(id)).map(id=>reorder&&shared(id)?intended[slot++]:id);
   // Undoing a deletion should insert restored rows in their original place.
   const placed=new Set(order),insertions=new Map();
   let anchor=null;
   for(let i=draft.length-1;i>=0;i--){
    const id=draft[i].id;
    if(placed.has(id))anchor=id;
    else if(items.has(id)){
     if(!insertions.has(anchor))insertions.set(anchor,[]);
     insertions.get(anchor).push(id);
    }
   }
   return [...order,null].flatMap(id=>{
    const inserted=(insertions.get(id)||[]).reverse();
    if(id!==null)inserted.push(id);
    return inserted.map(key=>items.get(key));
   });
  }
  if(record(base)&&record(draft)&&record(current)){
   const merged=new Map();
   for(const key of new Set([...Object.keys(current),...Object.keys(draft),...Object.keys(base)])){
    const value=merge(own(base,key),own(draft,key),own(current,key),[...path,key]);
    if(value!==undefined)merged.set(key,value);
   }
   return Object.fromEntries(merged);
  }
  if(same(base,current))return draft;
  throw new StateMergeConflict(path);
 }
 return structuredClone(merge(before,edited,latest,[]));
}

export function undoableStateChanged(before,after){return !same(before,after);}

// A blocked batch can be shown in Recovery without duplicating the entire
// vault snapshot or placing unrelated notes in a recovery copy.
export function describeStateChanges(before,edited){
 const changes=[];
 function describe(base,draft,path){
  if(same(base,draft))return;
  if(path.length===1&&collections.has(path[0])&&Array.isArray(base)&&Array.isArray(draft)){
   const old=indexed(base),next=indexed(draft);
   for(const id of new Set([...old.keys(),...next.keys()]))describe(old.get(id),next.get(id),[...path,id]);
   const common=id=>old.has(id)&&next.has(id);
   if(!same(ids(base).filter(common),ids(draft).filter(common)))changes.push({path:[...path,'order'],before:ids(base),after:ids(draft)});
  }else if(record(base)&&record(draft)){
   for(const key of new Set([...Object.keys(base),...Object.keys(draft)]))describe(own(base,key),own(draft,key),[...path,key]);
  }else changes.push({path,...(base!==undefined?{before:base}:{}),...(draft!==undefined?{after:draft}:{})});
 }
 describe(before,edited,[]);
 return changes;
}
