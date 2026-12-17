import {isAlias,isMap,isScalar,parseDocument,stringify,visit} from 'yaml';

export const unsupportedEdit=(path,reason)=>Object.assign(new Error('UnsupportedEdit: '+path+': '+reason),{code:'UnsupportedEdit'});

export function sameJournalValue(a,b){
 if(a===b||Number.isNaN(a)&&Number.isNaN(b))return true;
 if(a==null||b==null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameJournalValue(a[key],b[key]));
}

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const own=(obj,key)=>Object.hasOwn(obj,key)?obj[key]:undefined;
const set=(obj,key,value)=>Object.defineProperty(obj,key,{value,writable:true,enumerable:true,configurable:true});

// Only use ranges in the original source. Re-stringifying a Document can
// silently change whitespace, comments and scalar style outside the edit.
export function patchJournalYaml(note,fields,body,baseline){
 const reject=reason=>{throw unsupportedEdit(note.path,reason);};
 const header=note.frontmatter;
 if(!header||note.text.startsWith('\uFEFF')||note.text.includes('\r'))
  reject('неподдерживаемые границы YAML, BOM или переводы строк');
 if(note.yaml.errors.length||note.yaml.warnings.length||note.yaml.directives.yaml.explicit||!isMap(note.yaml.contents)||note.yaml.contents.flow)
  reject('неоднозначная структура YAML');
 visit(note.yaml,{
  Node(_key,node){
   if(isAlias(node)||node.anchor)reject('якорь или ссылка YAML');
   if(node.tag)reject('явный тег YAML');
  },
  Pair(_key,pair){
   if(!isScalar(pair.key)||typeof pair.key.value!=='string'||pair.key.value==='<<')
    reject('слияние или неоднозначный ключ YAML');
  }
 });

 const source=header.source, edits=[],inserts=new Map(),expected=structuredClone(note.meta);
 const lowerBound=from=>from===0?0:source.lastIndexOf('\n',from-1)+1;
 const lastValue=node=>{
  while(node?.items&&!node.flow)node=isMap(node)?node.items.at(-1)?.value:node.items.at(-1);
  return node;
 };
 const lineEnd=node=>{
  const end=lastValue(node)?.range?.[1];
  if(end===undefined)return undefined;
  if(source[end-1]==='\n')return end;
  const newline=source.indexOf('\n',end);
  return newline<0?undefined:newline+1;
 };
 const add=(offset,text)=>inserts.set(offset,(inserts.get(offset)||'')+text);
 const singleLine=value=>stringify(value,{collectionStyle:'flow',defaultStringType:'QUOTE_DOUBLE',lineWidth:0,aliasDuplicateObjects:false}).trimEnd();
 const insertLine=(key,value,offset,indent)=>{
  // Serialize new keys independently; their original neighbours stay intact.
  const lines=stringify({[key]:value},{lineWidth:0,aliasDuplicateObjects:false}).trimEnd().split('\n');
  add(offset,lines.map(line=>' '.repeat(indent)+line).join('\n')+'\n');
 };
 const hasComments=(node,root=true)=>{
  if(!node)return false;
  if((!root&&(node.comment!==undefined||node.commentBefore!==undefined))
    ||root&&(!isScalar(node)||node.type?.startsWith('BLOCK_'))&&node.comment!==undefined)return true;
  if(isMap(node))return node.items.some(pair=>hasComments(pair.key,false)||hasComments(pair.value,false));
  return Array.isArray(node.items)&&node.items.some(child=>hasComments(child,false));
 };
 const replace=(node,value)=>{
  if(!node?.range)reject('нет достоверных границ изменяемого значения YAML');
  const [start,end]=node.range;
  if(hasComments(node)||start>end||start<0||end>source.length)
   reject('изменение удалило бы комментарий или затронуло соседний YAML');
  let text=typeof value==='string'&&node.type==='QUOTE_SINGLE'&&!/[\r\n]/.test(value)
   ?"'"+value.replaceAll("'","''")+"'":typeof value==='string'&&node.type==='PLAIN'
    ?stringify(value,{lineWidth:0}).trimEnd():singleLine(value);
  if(text.includes('\n'))text=singleLine(value);
  if(text.includes('\n'))reject('неподдерживаемое многострочное значение YAML');
  // A null node from a bare colon has an empty span. A block scalar's span
  // may include the separating LF, unlike ordinary scalar spans.
  if(start===end&&source[start-1]===':')text=' '+text;
  if(end>start&&source[end-1]==='\n')text+='\n';
  edits.push({start,end,text});
 };
 function update(map,oldValue,wanted,key,before,next,isRoot=false){
  if(!isMap(map)||map.flow)reject('неподдерживаемая изменяемая карта YAML');
  const pair=map.items.find(item=>item.key.value===key),node=pair?.value,actual=own(oldValue,key);
  if(before!==undefined&&record(before)&&record(next)&&isMap(node)&&record(actual)){
   const changed=[...new Set([...Object.keys(before),...Object.keys(next)])]
    .filter(child=>!sameJournalValue(own(before,child),own(next,child)));
   if(node.flow&&node.items.length===0){
    const value=Object.fromEntries(changed.filter(child=>own(next,child)!==undefined).map(child=>[child,next[child]]));
    if(Object.keys(value).length){replace(node,value);set(wanted,key,value);}
   }else for(const child of changed)update(node,actual,own(wanted,key),child,own(before,child),own(next,child));
   return;
  }
  if(sameJournalValue(actual,next))return;
  if(next===undefined){
   const start=pair?.key.range?.[0],end=node?.range?.[2];
   if(start===undefined||end===undefined||source.slice(lowerBound(start),start).trim()
    ||source[end-1]!=='\n'||source.slice(start,end-1).includes('\n')
    ||pair.key.commentBefore!==undefined||node.comment!==undefined||node.commentBefore!==undefined)
    reject('удаление затронуло бы оформление или комментарий YAML');
   edits.push({start:lowerBound(start),end,text:''});
   delete wanted[key];
  }else{
   if(!pair){
    const first=map.items[0]?.key?.range?.[0],last=lineEnd(map.items.at(-1)?.value);
    const indent=isRoot?0:first===undefined?-1:first-lowerBound(first);
    // Insert after the last value's physical line, before any following
    // standalone comment (which may describe the next field).
    const offset=last;
    if(indent<0||offset===undefined||offset!==0&&source[offset-1]!=='\n')
     reject('нет безопасного места для вставки поля YAML');
    insertLine(key,next,offset,indent);
   }else replace(node,next);
   // Match YAML's treatment of optional properties, used by plan snapshots.
   set(wanted,key,JSON.parse(JSON.stringify(next)));
  }
 }
 for(const [key,next] of Object.entries(fields))update(note.yaml.contents,note.meta,expected,key,baseline[key],next,true);

 for(const [start,text] of inserts)edits.push({start,end:start,text});
 let updated=source,limit=source.length;
 for(const {start,end,text} of edits.sort((a,b)=>b.start-a.start||b.end-a.end)){
  if(end>limit)reject('пересекающиеся правки YAML');
  updated=updated.slice(0,start)+text+updated.slice(end);
  limit=start;
 }
 // Verify the entire result, not only the fields the app understands. In
 // particular, a questionable insertion cannot silently re-parent a key.
 const result=parseDocument(updated,{uniqueKeys:true});
 if(result.errors.length||result.warnings.length||!sameJournalValue(result.toJS(),expected))
  reject('изменение затронуло бы другие значения YAML');
 return header.open+updated+header.close+body;
}
