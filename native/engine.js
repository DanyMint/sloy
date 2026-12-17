import {materializeRepeats} from '../dist/domain.js';
import {validateBackup} from '../dist/model.js';
import {describeStateChanges,mergeState,StateMergeConflict} from '../dist/state-merge.js';
import {decodeVault,encodeVault,emptyState,finalizeKnowledge} from './codec.js';

export class VaultEngine {
 constructor(io,{settings={},onState=()=>{},onStatus=()=>{},onVisibleSleep=()=>{},today=()=>new Date().toISOString().slice(0,10)}={}){
  Object.assign(this,{io,settings,onState,onStatus,onVisibleSleep,today});
  this.documents=new Map();
  this.state=emptyState();
  this.decoded=decodeVault([],settings);
  this.queue=Promise.resolve();
  this.pending=this.pendingBase=this.committed=this.failure=null;
  this.requiresFull=true;
  this.viewState=structuredClone(this.state);
  this.viewDocuments=new Map();
  this.sleepByPath=null;
  this.sleepBindings=null;
  this.visibleSleep=null;
  this.externalIds=new Set();
  this.viewDirty=false;
  this.viewReset=false;
 }
 enqueue(fn){const result=this.queue.then(fn);this.queue=result.catch(()=>{});return result;}
 refreshView(){
  if(this.pending||this.inFlight||!this.viewDirty)return;
  const options={saved:!this.viewReset,externalIds:new Set(this.externalIds),readSleep:this.sleepReader()};
  if(this.onState(structuredClone(this.state),options)===false)return;
  this.viewState=this.state;
  this.viewDocuments=new Map(this.documents);
  this.externalIds.clear();
  this.viewReset=this.viewDirty=false;
 }
 accept(report,{saved=false,changes,validate}={}){
  const candidate=report.full?new Map():new Map(this.documents);
  for(const p of report.deletedPaths||[])candidate.delete(p);
  for(const d of report.documents)candidate.set(d.path,d);
  const decoded=decodeVault([...candidate.values()],this.settings,this.decoded.notes);
  if(validate&&!validate(decoded))return false;
  if(saved){
   const expected=new Map([...this.documents].map(([path,doc])=>[path,doc.text]));
   for(const d of changes.deletes)expected.delete(d.path);
   for(const w of changes.writes)expected.set(w.path,w.text);
   for(const [id,{note}] of [...decoded.bindings,...this.decoded.bindings])
    if(expected.get(note.path)!==candidate.get(note.path)?.text)this.externalIds.add(id);
  }
  if(report.sleepByPath!==undefined){
   const sleep=report.full?new Map():new Map(this.sleepByPath);
   for(const path of report.deletedPaths||[])sleep.delete(path);
   for(const {path} of report.documents)sleep.delete(path);
   for(const [path,value] of Object.entries(report.sleepByPath))sleep.set(path,value);
   this.sleepByPath=sleep;
  }else if(report.full)this.sleepByPath=null;
  if(report.sleepBindings!==undefined){
   const bindings=report.full?new Map():new Map(this.sleepBindings);
   for(const path of report.deletedPaths||[])bindings.delete(path);
   for(const {path} of report.documents)bindings.delete(path);
   for(const [path,token] of Object.entries(report.sleepBindings))bindings.set(path,token);
   this.sleepBindings=bindings;
  }else if(report.full)this.sleepBindings=null;
  this.documents=candidate;
  this.decoded=decoded;
  this.state=decoded.state;
  this.requiresFull=false;
  this.viewReset||=!saved;
  this.viewDirty=true;
  this.refreshView();
  return this.state;
 }
 sleepReader(){
  const {sleepByPath,decoded}=this;
  if(!sleepByPath)return null;
  return (date,draft)=>{
   const note=decoded.bindings.get('day:'+date)?.note;
   const sleep=note&&sleepByPath.get(note.path);
   if(note&&(!sleep||sleep.hash!==note.hash||sleep.value.date!==date))return {unavailable:true};
   const saved=decoded.state.dayLogs[date];
   // Edits in the existing sleep picker keep their local preview until saved.
   if(['bedDate','bedTime','wakeTime'].some(key=>(draft?.[key]||null)!==(saved?.[key]||null)))return undefined;
   return sleep?.value??{date,bedDate:null,bedTime:null,wakeTime:null,durationMinutes:null};
  };
 }
 visibleSleepBinding(day){
  const note=this.decoded.bindings.get('day:'+day)?.note;
  const token=note&&this.sleepBindings?.get(note.path);
  return token?{path:note.path,hash:note.hash,token}:null;
 }
 presentedSleep(day,draft){
  const view=this.visibleSleep;
  const binding=this.visibleSleepBinding(day);
  if(view?.day!==day||view.token!==binding?.token||view.hash!==binding?.hash)return {status:'checking'};
  if(view.status!=='verifiedAtRead')return {status:view.status,noBinding:view.noBinding};
  const saved=this.decoded.state.dayLogs[day];
  // Local edits continue to preview separately from the verified on-disk value.
  if(['bedDate','bedTime','wakeTime'].some(key=>(draft?.[key]||null)!==(saved?.[key]||null)))return {status:'draft'};
  return {...view.sleep,status:'verifiedAtRead',verifiedAt:view.verifiedAt};
 }
 selectVisibleSleep(day,{force=false}={}){
  if(!day||!this.sleepBindings){
   this.visibleSleep=null;
   return;
  }
  const binding=this.visibleSleepBinding(day);
  const current=this.visibleSleep;
  if(current?.day===day&&current.token===binding?.token&&current.hash===binding?.hash&&
   (!force||current.status==='checking'))return current.promise;
  const request=this.visibleSleep={day,...binding,status:binding?'checking':'stale',noBinding:!binding};
  if(!binding){this.onVisibleSleep(this);return;}
  request.promise=this.enqueue(async()=>{
   const stillCurrent=()=>{
    const now=this.visibleSleepBinding(day);
    return this.visibleSleep===request&&now?.token===request.token&&now.hash===request.hash;
   };
   if(!stillCurrent())return;
   try{
    const result=await this.io.verifySleep({date:day,binding:request.token});
    if(!stillCurrent())return;
    if(result.status!=='verifiedAtRead'){
     request.status=result.status==='stale'?'stale':'unavailable';
     return;
    }
    const {document,sleep,verifiedAt}=result;
    if(document.path!==request.path||document.hash!==sleep.hash||sleep.value.date!==day||!Number.isFinite(verifiedAt)){
     request.status='unavailable';
     return;
    }
    const publish=decoded=>{
     const note=decoded.bindings.get('day:'+day)?.note;
     if(note?.path!==document.path||note.hash!==document.hash)return false;
     Object.assign(request,{status:'verifiedAtRead',hash:document.hash,sleep:sleep.value,verifiedAt});
     return true;
    };
    const accepted=document.hash===binding.hash?publish(this.decoded):this.accept({
     documents:[document],sleepByPath:{[document.path]:sleep},sleepBindings:{[document.path]:request.token}
    },{validate:publish});
    if(!accepted)request.status='stale';
   }catch{
    if(this.visibleSleep===request)request.status='unavailable';
   }finally{
    if(this.visibleSleep===request)this.onVisibleSleep(this);
   }
  });
  this.onVisibleSleep(this);
  return request.promise;
 }
 async refreshCommitted(){
  if(!this.committed)return;
  const {vaultPath,changes}=this.committed;
  const report=await this.io.scan(false,this.requiresFull,vaultPath,changes.writes.map(write=>write.path));
  this.accept(report,{saved:true,changes});
  this.committed=null;
 }
 async commit(changes){
  const vaultPath=this.settings.vaultPath;
  await this.io.commit(changes,vaultPath);
  // The adapter confirmed the write. If the following read fails, retry the
  // scan rather than the write (which would now fail against its own hash).
  this.committed={changes,vaultPath};
  for(const {path} of changes.deletes)this.viewDocuments.delete(path);
  for(const {path,text} of changes.writes)
   if(this.viewDocuments.get(path)?.text===this.documents.get(path)?.text)this.viewDocuments.set(path,{text});
  await this.refreshCommitted();
 }
 save(state){
  this.pendingBase??=this.viewState;
  this.pending=structuredClone(state);
  this.viewState=this.pending;
  clearTimeout(this.timer);
  if(this.failure)return;
  this.onStatus('saving');
  this.timer=setTimeout(()=>this.flush().catch(()=>{}),450);
 }
 async flush({retry=false}={}){
  clearTimeout(this.timer);
  return this.enqueue(async()=>{
   if(this.failure&&!retry)throw this.failure;
   const scanForRetry=retry&&this.failure&&!this.committed;
   this.failure=null;
   let draft,base;
   try{
    await this.refreshCommitted();
    if(scanForRetry){
     const report=await this.io.scan(false,true,this.settings.vaultPath);
     this.accept(report);
    }
    if(!this.pending){if(retry)this.onStatus('saved');return;}
    draft=this.pending;
    base=this.pendingBase;
    this.pending=this.pendingBase=null;
    this.inFlight=true;
    const state=validateBackup(mergeState(base,draft,this.state));
    const changes=encodeVault(state,this.decoded,this.settings);
    // Like CLI changesFor, discard incidental canonicalization present on
    // both sides. A journal edit must not rewrite an unrelated legacy note.
    if(changes.writes.length){
     const baseline=new Map(encodeVault(this.state,this.decoded,this.settings).writes.map(write=>[write.path,write.text]));
     changes.writes=changes.writes.filter(write=>baseline.get(write.path)!==write.text);
    }
    // An unknown/custom Property or prose can have changed without showing
    // up in the parsed state. Never trash a note based on that stale view.
    for(const {path} of changes.deletes)
     if(this.documents.get(path)?.text!==this.viewDocuments.get(path)?.text)throw new StateMergeConflict([path]);
    if(changes.writes.length||changes.deletes.length)await this.commit(changes);
    this.onStatus('saved');
   }catch(error){
    if(draft&&!this.committed){this.pending??=draft;this.pendingBase=base;}
    this.failure=error;
    this.requiresFull=true;
    this.onStatus('error',error);
    throw error;
   }finally{
    this.inFlight=false;
    if(!this.failure)this.refreshView();
   }
  });
 }
 async reconcile({rebuild=false,force=false,retry=false}={}){
  await this.flush({retry});
  return this.enqueue(async()=>{
   this.onStatus('checking');
   let sync;
   try{
    if(force)sync=await this.io.sync();
    const report=await this.io.scan(rebuild,this.requiresFull,this.settings.vaultPath);
    if(report.full||report.documents.length||report.deletedPaths?.length||!this.documents.size)this.accept(report);
    const state=structuredClone(this.state),day=this.today();
    finalizeKnowledge(state,report.knowledge,day,undefined,report.knowledgeByType);
    let needsSync=false;
    for(const task of state.tasks){
     const binding=this.decoded.bindings.get(task.id);
     if(!binding?.needsSync)continue;
     if(task.done&&!task.completedAt)task.completedAt=day;
     needsSync=true;
    }
    const repeated=materializeRepeats(state,day);
    if(needsSync||repeated||JSON.stringify(state.knowledgeFacts||{})!==JSON.stringify(this.state.knowledgeFacts||{})){
     await this.commit(encodeVault(state,this.decoded,this.settings));
    }
    this.onStatus('ready',{sync,report});
    return {sync,report};
   }catch(error){
    if(this.committed)this.failure=error;
    this.requiresFull=true;
    this.onStatus('error',error);
    throw error;
   }
  });
 }
 get recoveryDraft(){return this.pending?describeStateChanges(this.pendingBase,this.pending):[];}
 discardPending(){clearTimeout(this.timer);this.pending=this.pendingBase=this.committed=this.failure=null;this.requiresFull=true;}
}
