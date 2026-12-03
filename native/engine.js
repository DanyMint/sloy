import {materializeRepeats} from '../dist/domain.js';
import {decodeVault,encodeVault,emptyState,finalizeKnowledge} from './codec.js';
export class VaultEngine {
 constructor(io,{settings={},onState=()=>{},onStatus=()=>{},today=()=>new Date().toISOString().slice(0,10)}={}){Object.assign(this,{io,settings,onState,onStatus,today});this.documents=new Map();this.state=emptyState();this.decoded=decodeVault([],settings);this.queue=Promise.resolve();this.pending=null;this.failure=null;this.requiresFull=true;}
 enqueue(fn){const result=this.queue.then(fn);this.queue=result.catch(()=>{});return result;}
 accept(report,{saved=false}={}){const candidate=report.full?new Map():new Map(this.documents);for(const p of report.deletedPaths||[])candidate.delete(p);for(const d of report.documents)candidate.set(d.path,d);const decoded=decodeVault([...candidate.values()],this.settings,this.decoded.notes);this.documents=candidate;this.decoded=decoded;this.state=decoded.state;this.requiresFull=false;this.onState(this.state,{saved});return this.state;}
 async commit(changes){
  const vaultPath=this.settings.vaultPath;
  await this.io.commit(changes,vaultPath);
  const report=await this.io.scan(false,this.requiresFull,vaultPath,changes.writes.map(write=>write.path));
  this.accept(report,{saved:true});
 }
 save(state){this.pending=structuredClone(state);this.failure=null;clearTimeout(this.timer);this.onStatus('saving');this.timer=setTimeout(()=>this.flush().catch(()=>{}),450);}
 async flush(){clearTimeout(this.timer);return this.enqueue(async()=>{if(this.failure)throw this.failure;if(!this.pending)return;const draft=this.pending;this.pending=null;try{const changes=encodeVault(draft,this.decoded,this.settings);if(changes.writes.length||changes.deletes.length)await this.commit(changes);this.onStatus('saved');}catch(e){this.pending??=draft;this.failure=e;this.requiresFull=true;this.onStatus('error',e);throw e;}});}
 async reconcile({rebuild=false,force=false}={}){await this.flush();return this.enqueue(async()=>{this.onStatus('checking');let sync;try{if(force)sync=await this.io.sync();const report=await this.io.scan(rebuild,this.requiresFull,this.settings.vaultPath);if(report.full||report.documents.length||report.deletedPaths?.length||!this.documents.size)this.accept(report);const state=structuredClone(this.state);const day=this.today();
 finalizeKnowledge(state,report.knowledge,day,undefined,report.knowledgeByType);
 let needsSync=false;
 for(const task of state.tasks){
  const binding=this.decoded.bindings.get(task.id);
  if(!binding?.needsSync)continue;
  if(task.done&&!task.completedAt)task.completedAt=day;
  needsSync=true;
 }
 const repeated=materializeRepeats(state,day);
 if(needsSync||repeated||JSON.stringify(state.knowledgeFacts||{})!==JSON.stringify(this.state.knowledgeFacts||{}))await this.commit(encodeVault(state,this.decoded,this.settings));this.onStatus('ready',{sync,report});return {sync,report};}catch(e){this.requiresFull=true;this.onStatus('error',e);throw e;}});}
 discardPending(){clearTimeout(this.timer);this.pending=null;this.failure=null;this.requiresFull=true;}
}
