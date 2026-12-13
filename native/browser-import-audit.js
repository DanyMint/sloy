import {createHash} from 'node:crypto';
import {validateBackup} from '../dist/model.js';
import {defaultBoard,boardConfig} from '../dist/kanban.js';
import {decodeVault,encodeVault} from './codec.js';
import {sourceSchema} from './browser-import-schema.js';

export const maxBackupBytes=32*1024*1024;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const groups=new Map([['tasks','task'],['projects','project'],['areas','area'],['ideas','idea'],['habits','habit']]);
const profile=new Set(['vault','vaultPath']);
// Known projection defaults, not a general license to ignore extra data.
// Only an absent property may acquire one; explicit source values still match.
const readerDefaults={
 tasks:{attachments:[],description:''},areas:{icon:'',archived:false},
 projects:{icon:'',archived:false,completedAt:''},habits:{icon:''},
 ideas:{projectId:null,target:null}
};
const object=v=>v!==null&&typeof v==='object';
const record=v=>object(v)&&!Array.isArray(v);
const child=(path,key)=>path+'/'+String(key).replaceAll('~','~0').replaceAll('/','~1');

function parseRaw(raw){
 const source=JSON.parse(raw);
 // JSON.parse silently overwrites duplicate keys. Walk the already validated
 // grammar's tokens to detect them before touching the parsed source model.
 const token=/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,]+/gsu;
 const stack=[];
 for(const match of raw.matchAll(token)){
  const value=match[0],parent=stack.at(-1);
  if(value==='{'||value==='['){
   if(stack.length>=64)throw new Error('source-too-deep');
   stack.push(value==='{'?{keys:new Set(),key:true}:null);
  }else if(value==='}'||value===']')stack.pop();
  else if(parent&&value===',')parent.key=true;
  else if(parent?.key){
   const key=JSON.parse(value);
   if(parent.keys.has(key))throw new Error('duplicate-source-key');
   if(key==='__proto__'||key==='constructor'||key==='prototype')throw new Error('unsafe-source-key');
   parent.keys.add(key);
   parent.key=false;
  }
 }
 return source;
}

function visit(value,schema,path,classify,set){
 if(schema?.nullable){
  if(value===null)set(path,value,classify);
  else visit(value,schema.nullable,path,classify,set);
 }
 else if(typeof schema==='function'){
  const status=schema(value)?classify:'invalid-source';
  set(path,value,status);
  if(status==='invalid-source'&&object(value))for(const [key,item] of Object.entries(value))
   visit(item,null,child(path,key),status,set);
 }
 else{
  let problem=classify;
  if(classify==='invalid-source'||classify==='unsupported-field')problem=classify;
  else if(!schema)problem='unsupported-field';
  else if(schema.list?!Array.isArray(value):!record(value))problem='invalid-source';
  set(path,value,problem);
  if(!object(value))return;
  for(const key of schema?.required??[])if(!Object.hasOwn(value,key))set(child(path,key),undefined,'missing-source-field');
  for(const [key,item] of Object.entries(value)){
   if(problem==='unsupported-field'||problem==='invalid-source')visit(item,undefined,child(path,key),problem,set);
   else if(schema?.map&&!schema.map(key))visit(item,null,child(path,key),'invalid-source',set);
   else visit(item,schema?.list??schema?.item??(Object.hasOwn(schema?.fields??{},key)?schema.fields[key]:undefined),child(path,key),problem,set);
  }
 }
}

function inventory(source){
 const rows=new Map(),set=(path,value,status)=>rows.set(path,{path,type:value===null?'null':Array.isArray(value)?'array':typeof value,status});
 visit(source,sourceSchema,'','unverified',set);
 if(!record(source))return rows;
 const ids=new Set();
 for(const group of groups.keys())for(const [i,entity] of (Array.isArray(source[group])?source[group]:[]).entries()){
  const path=child(child('',group),i);
  if(!record(entity))continue;
  if(typeof entity.id==='string'&&ids.has(entity.id))set(child(path,'id'),entity.id,'duplicate-source-id');
  ids.add(entity.id);
  if(Array.isArray(entity.attachments)&&entity.attachments.length&&rows.get(child(path,'attachments'))?.status==='unverified')
   set(child(path,'attachments'),entity.attachments,'unverified-attachments');
 }
 for(const key of profile)if(typeof source[key]==='string')set(child('',key),source[key],'profile-setting');
 if(record(source.plans))for(const period of Object.keys(source.plans))if(period.startsWith('month:')){
  const path=child('/plans',period);
  for(const [name,row] of rows)if((name===path||name.startsWith(path+'/'))&&row.status==='unverified')row.status='unsupported-month';
 }
 if(record(source.kanban)){
  const status=equal(source.kanban,defaultBoard())?'unsupported-explicit-default-board':'unsupported-global-board';
  for(const [path,row] of rows)if((path==='/kanban'||path.startsWith('/kanban/'))&&row.status==='unverified')row.status=status;
 }
 return rows;
}

function equal(a,b){
 if(Object.is(a,b))return true;
 if(!object(a)||!object(b)||Array.isArray(a)!==Array.isArray(b))return false;
 return Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,value])=>Object.hasOwn(b,k)&&equal(value,b[k]));
}

// Compares reparsed destination with the original, never with the encoder's
// input/output inventory. All source paths remain addressed as JSON pointers.
function compare(a,b,path,result,trackExtras,extraAllowed,context){
 if(!object(a)||!object(b)||Array.isArray(a)!==Array.isArray(b)){
  const status=b===undefined?'missing':equal(a,b)?'exact':'different';
  result.set(path,{path,status,...context});
  if(object(a))for(const [key,item] of Object.entries(a))compare(item,undefined,child(path,key),result,trackExtras,extraAllowed,context);
  return;
 }
 let status='exact';
 if(Array.isArray(a)&&a.length!==b.length)status='different-length';
 if(!Object.keys(a).length&&Object.keys(b).length)status='different';
 result.set(path,{path,status,...context});
 for(const [key,v] of Object.entries(a))compare(v,Object.hasOwn(b,key)?b[key]:undefined,child(path,key),result,trackExtras,extraAllowed,context);
 if(trackExtras)for(const [key,v] of Object.entries(b)){
  const target=child(path,key);
  if(!Object.hasOwn(a,key))result.set(target,{path:target,status:extraAllowed(target,v)?'verified-default-added':'unexpected',...context});
 }
}

export function auditBrowserDestination(source,observed,normalized=source){
 const result=new Map(),destination=observed.state;
 const emptyDefaults=decodeVault([]).state;
 const extraAllowed=(path,value)=>{
  // Defaults explicitly added by the v1 validator are reported separately.
  // No blanket tolerance for nested additions to plans, boards or snapshots.
  const parts=path.split('/').slice(1).map(part=>part.replaceAll('~1','/').replaceAll('~0','~'));
  if(parts.length===1)return equal(emptyDefaults[parts[0]],value);
  if(parts.length!==3||!groups.has(parts[0]))return false;
  const expected=normalized[parts[0]]?.[parts[1]];
  if(Object.hasOwn(expected??{},parts[2]))return equal(expected[parts[2]],value);
  const defaults=readerDefaults[parts[0]];
  return Object.hasOwn(defaults,parts[2])&&equal(defaults[parts[2]],value);
 };
 for(const [key,value] of Object.entries(source)){
  const path=child('',key);
  if(profile.has(key)){
   result.set(path,{path,status:'profile-setting'});
   continue;
  }
  if(key==='kanban'&&!Object.hasOwn(destination,key)){
   compare(value,boardConfig(destination),path,result,true,()=>false,{});
   result.set(path,{path,status:'missing-persisted-board'});
   continue;
  }
  if(groups.has(key)){
   const candidates=destination[key]??[],mapped=new Map(candidates.map(item=>[item.id,item]));
   const expected=new Set(value.map(item=>item.id));
   const status=mapped.size!==candidates.length||candidates.some(item=>!expected.has(item.id))?'unexpected-id':
    candidates.length===value.length&&candidates.some((item,i)=>item.id!==value[i].id)?'different-order':'exact';
   result.set(path,{path,status});
   for(const [index,item] of value.entries()){
    const binding=observed.bindings.get(item.id);
    const context={binding:item.id,document:binding?.note.path??null};
    const observedItem=binding?.kind===groups.get(key)?mapped.get(item.id):undefined;
    compare(item,observedItem,child(path,index),result,true,extraAllowed,context);
   }
   continue;
  }
  if(['plans','dayLogs','knowledgeFacts','habitEntries','projectBoards'].includes(key)&&record(value)){
   const actual=destination[key],targetKeys=Object.keys(actual??{});
   result.set(path,{path,status:actual===undefined?'missing':targetKeys.some(k=>!Object.hasOwn(value,k))?'unexpected':'exact'});
   for(const [k,item] of Object.entries(value)){
    const binding=key==='plans'?k:key==='habitEntries'?'counters:'+k:key==='projectBoards'?k:'day:'+k;
    const context={binding,document:observed.bindings.get(binding)?.note.path??null};
    compare(item,context.document?actual?.[k]:undefined,child(path,k),result,true,extraAllowed,context);
   }
   continue;
  }
  compare(value,destination[key],path,result,true,extraAllowed,{});
 }
 for(const [key,value] of Object.entries(destination)){
  const path=child('',key);
  if(!Object.hasOwn(source,key)&&!extraAllowed(path,value))result.set(path,{path,status:'unexpected'});
 }
 return [...result.values()];
}

function normalizationChanges(source,validated){
 const changes=new Map();
 compare(source,validated,'',changes,true,()=>false,{});
 return [...changes.values()].filter(row=>row.status!=='exact');
}

function inspectBrowserImport(bytes,retainDocuments){
 const facts={bytes:bytes.length,sha256:sha256(bytes)};
 const reject=status=>({...facts,status:'blocked',coverage:[],blockers:[{path:'',status}],files:[]});
 if(!bytes.length)return reject('empty-source');
 if(bytes.length>maxBackupBytes)return reject('source-too-large');
 let source;
 try{
  const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  source=parseRaw(raw);
 }catch(error){
  return reject(['source-too-deep','duplicate-source-key','unsafe-source-key'].includes(error.message)?error.message:'invalid-utf8-or-json');
 }
 const rows=inventory(source);
 const structuralProblems=new Set(['invalid-source','missing-source-field','unsupported-field','duplicate-source-id']);
 const statuses=new Set(['profile-setting','exact','verified-default-added','unverified']);
 const finish=(normalization=[],files=[],extra=[])=>{
  const coverage=[...rows.values()],blockers=[...coverage.filter(row=>!statuses.has(row.status)),...extra];
  return {...facts,status:blockers.length?'blocked':'representable-in-memory',coverage,normalization,blockers,files:blockers.length?[]:files};
 };
 if([...rows.values()].some(row=>structuralProblems.has(row.status))){
  for(const row of rows.values())if(row.status==='unverified')row.status='not-assessed-invalid-source';
  return finish();
 }
 let validated;
 try{validated=validateBackup(source);}catch{
  for(const row of rows.values())if(row.status==='unverified')row.status='not-assessed-invalid-source';
  return finish([],[],[{path:'',status:'invalid-v1-domain'}]);
 }
 const normalization=normalizationChanges(source,validated);
 // Do not try to render an unsupported month or read attachment paths.
 // Compare the other, independent portions in memory.
 const supported=structuredClone(validated);
 for(const period of Object.keys(supported.plans))if(period.startsWith('month:'))delete supported.plans[period];
 delete supported.kanban;
 let candidate,observed;
 try{
  candidate=encodeVault(supported,decodeVault([]));
  const files=[...candidate.writes].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const folded=files.map(file=>file.path.normalize('NFC').toLowerCase());
  if(new Set(folded).size!==files.length||candidate.deletes.length)
   throw new Error('unsafe-destination-file-list');
  const documents=files.map(({path,text})=>({path,text,hash:sha256(text)}));
  observed=decodeVault(documents,{},[]);
  const mapped=auditBrowserDestination(source,observed,validated);
  for(const row of mapped){
   const original=rows.get(row.path);
   if(!original||statuses.has(original.status)&&original.status!=='profile-setting')
    rows.set(row.path,{...original,...row});
   else if(original)rows.set(row.path,{...row,...original});
  }
  // Group roots and the source root can only be exact after every descendant
  // has been visited; otherwise the preflight has incomplete coverage.
  rows.get('').status='exact';
  for(const row of rows.values())if(row.status==='unverified')row.status='unmapped-source-field';
  const report=finish(normalization,documents.map(({path,hash,text})=>({path,sha256:hash,bytes:new TextEncoder().encode(text).length})));
  return retainDocuments&&report.status==='representable-in-memory'?{...report,documents}:report;
 }catch(error){
  for(const row of rows.values())if(row.status==='unverified')row.status='not-assessed-target-rejected';
  return finish(normalization,[],[{path:'',status:error.message==='unsafe-destination-file-list'?error.message:'target-codec-rejected'}]);
 }
}

// The external audit returns only metadata. A separate unwired staging proof
// receives the same in-memory bytes, not a second mapper or file writer.
export const preflightBrowserImport=bytes=>inspectBrowserImport(bytes,false);
export const deriveBrowserImportCandidate=bytes=>inspectBrowserImport(bytes,true);

// This post-staging check reparses the source and observes an independently
// obtained projection. It never runs the encoder or trusts its coverage.
export function compareBrowserImportProjection(bytes,observed){
 if(!bytes.length||bytes.length>maxBackupBytes)return [{path:'',status:'invalid-source-size'}];
 try{
  const source=parseRaw(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
  const problems=[...inventory(source).values()].filter(row=>row.status!=='unverified'&&row.status!=='profile-setting');
  if(problems.length)return problems;
  return auditBrowserDestination(source,observed,validateBackup(source)).filter(row=>
   !['exact','profile-setting','verified-default-added'].includes(row.status));
 }catch{
  return [{path:'',status:'invalid-v1-domain'}];
 }
}
