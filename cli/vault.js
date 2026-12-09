import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {decodeVault,defaults,encodeVault} from '../native/codec.js';

export class CliError extends Error {
 constructor(code,message,details){super(message);this.code=code;this.details=details;}
}
export function fail(code,message,details){throw new CliError(code,message,details);}
export const digest=value=>createHash('sha256').update(value).digest('hex');
const limit=32*1024*1024;
const stat=file=>{
 try{return fs.lstatSync(file);}
 catch(error){if(error.code!=='ENOENT')throw error;return null;}
};
const inside=(root,candidate)=>{
 const relative=path.relative(root,candidate);
 return !relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));
};
const parts=value=>{
 if(typeof value!=='string'||value.split('/').some(part=>!part||part.startsWith('.')||/[\\:]/u.test(part)||[...part].some(char=>char.charCodeAt(0)<32)))
  fail('UNSAFE_PATH','Invalid vault-relative path: '+value);
 return value.split('/');
};
const ancestorsSafe=(file)=>{
 for(let current=file;;current=path.dirname(current)){
  if(stat(current)?.isSymbolicLink())fail('UNSAFE_PATH','Symbolic links are not allowed: '+current);
  if(path.dirname(current)===current)return;
 }
};
function fileData(file){
 const metadata=stat(file);
 if(!metadata)return null;
 if(!metadata.isFile()||metadata.isSymbolicLink()||metadata.size>limit)
  fail('UNSAFE_FILE','Not a regular file of at most 32 MiB: '+file);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{
  const fresh=fs.fstatSync(fd);
  if(!fresh.isFile()||fresh.size>limit||fresh.ino!==metadata.ino||fresh.dev!==metadata.dev)
   fail('CONFLICT','File changed while opening: '+file);
  const buffer=fs.readFileSync(fd);
  if(buffer.length>limit)fail('UNSAFE_FILE','File grew beyond 32 MiB: '+file);
  return {buffer,hash:digest(buffer)};
 }finally{fs.closeSync(fd);}
}
const asText=buffer=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer);
const fileHash=file=>fileData(file)?.hash??null;
function flushDirectory(folder){
 if(process.platform==='win32')return;
 const fd=fs.openSync(folder,'r');
 try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function atomicWrite(file,body,{verify=()=>{},mode=0o600}={}){
 const dir=path.dirname(file);
 const tmp=path.join(dir,'.syncthing.sloy-cli-'+randomUUID()+'.tmp');
 try{
  const fd=fs.openSync(tmp,'wx',mode);
  try{fs.fchmodSync(fd,mode);fs.writeFileSync(fd,body);fs.fsyncSync(fd);}
  finally{fs.closeSync(fd);}
  verify();
  fs.renameSync(tmp,file);
  flushDirectory(dir);
 }finally{if(stat(tmp))fs.unlinkSync(tmp);}
}
const stateFolder=()=>process.env.SLOY_STATE_DIR||path.join(process.env.XDG_STATE_HOME||path.join(os.homedir(),'.local','state'),'sloy-cli');
const readJson=file=>{
 const data=fileData(file);
 if(!data)fail('NOT_FOUND','File not found: '+file);
 try{return JSON.parse(asText(data.buffer));}
 catch{fail('INVALID_JSON','Invalid JSON: '+file);}
};
export function getInput(file){return readJson(path.resolve(file));}
const rootSettings=['areas','projects','habits','habitRecords','journals','knowledge','attachments'];
export function openVault(location,settingsFile){
 const root=fs.realpathSync(path.resolve(location));
 if(!stat(root)?.isDirectory())fail('INVALID_VAULT','Vault is not a directory.');
 const raw=settingsFile?readJson(path.resolve(settingsFile)):{};
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>![...rootSettings,'timezone'].includes(key)))
  fail('INVALID_CONFIG','Settings must contain only folder overrides and timezone.');
 const cfg={...defaults,...raw};
 const managed=['Tasks','Ideas',...rootSettings.slice(0,5).map(key=>cfg[key])];
 const checked=[...managed,cfg.knowledge,cfg.attachments].map(value=>parts(value).join('/').toLowerCase());
 if(checked.some((a,i)=>checked.slice(i+1).some(b=>a===b||a.startsWith(b+'/')||b.startsWith(a+'/'))))
  fail('INVALID_CONFIG','Vault folders cannot overlap.');
 if(typeof cfg.timezone!=='string'||!cfg.timezone)fail('INVALID_CONFIG','Invalid vault timezone.');
 const dates=new Intl.DateTimeFormat('en-CA',{timeZone:cfg.timezone,year:'numeric',month:'2-digit',day:'2-digit'});
 const privateRoot=path.resolve(stateFolder(),digest(process.platform==='win32'?root.toLowerCase():root));
 ancestorsSafe(privateRoot);
 if(inside(root,privateRoot)||inside(privateRoot,root))fail('UNSAFE_PATH','CLI recovery state must be separate from the vault.');
 const target=(relative,create=false)=>{
  const names=parts(relative);
  const resolved=path.join(root,...names);
  if(!managed.some(folder=>relative.startsWith(folder+'/'))||!relative.endsWith('.md')||!inside(root,resolved))
   fail('UNSAFE_PATH','Not a managed Markdown path: '+relative);
  let current=root;
  for(const name of names.slice(0,-1)){
   current=path.join(current,name);
   const entry=stat(current);
   if(entry&&!entry.isDirectory())fail('UNSAFE_PATH','Not a regular directory: '+current);
   if(!entry&&create){
    try{fs.mkdirSync(current);flushDirectory(path.dirname(current));}catch(error){if(error.code!=='EEXIST')throw error;}
    if(!stat(current)?.isDirectory())fail('UNSAFE_PATH','Not a regular directory: '+current);
   }
  }
  if(stat(resolved)&&!stat(resolved).isFile())fail('UNSAFE_PATH','Not a regular Markdown file: '+relative);
  return resolved;
 };
 const scan=()=>{
  const documents=[];
  function walk(relative){
   const resolved=path.join(root,...parts(relative));
   ancestorsSafe(resolved);
   const metadata=stat(resolved);
   if(!metadata)return;
   if(!metadata.isDirectory())fail('UNSAFE_PATH','Not a regular directory: '+relative);
   for(const entry of fs.readdirSync(resolved,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
    if(entry.name.startsWith('.'))continue;
    const note=relative+'/'+entry.name;
    if(entry.isSymbolicLink())fail('UNSAFE_PATH','Symbolic links inside managed folders are not allowed: '+note);
    if(entry.isDirectory())walk(note);
    else if(entry.isFile()&&entry.name.endsWith('.md')){
     if(entry.name.includes('.sync-conflict-'))fail('CONFLICT','Resolve Syncthing conflict first: '+note);
     const data=fileData(target(note));
     if(!data)fail('CONFLICT','File disappeared during scan: '+note);
     documents.push({path:note,text:asText(data.buffer),hash:data.hash,modified:0});
    }
   }
  }
  for(const folder of managed)walk(folder);
  const decoded=decodeVault(documents,cfg);
  return {decoded,state:structuredClone(decoded.state),revision:digest(JSON.stringify(
   [cfg,documents.map(doc=>[doc.path,doc.hash])]))};
 };
 const privateFile=name=>path.join(privateRoot,name);
 const journal=privateFile('recovery.json'),lock=privateFile('write.lock');
 const pending=()=>stat(journal)!==null;
 const journalGuard=()=>{if(pending())fail('RECOVERY_REQUIRED','An interrupted write needs recovery before using this vault. Run recovery status.');};
 function withLock(fn){
  ancestorsSafe(privateRoot);
  fs.mkdirSync(privateRoot,{recursive:true,mode:0o700});
  let fd;
  try{fd=fs.openSync(lock,'wx',0o600);}
  catch(error){
   if(error.code==='EEXIST')fail('VAULT_BUSY','Another CLI operation holds the recovery lock. Run recovery status if it may be stale.');
   throw error;
  }
  try{fs.writeFileSync(fd,JSON.stringify({pid:process.pid}));fs.fsyncSync(fd);return fn();}
  finally{fs.closeSync(fd);fs.unlinkSync(lock);}
 }
 function changesFor(before,after){
  const old=encodeVault(structuredClone(before.state),before.decoded,cfg);
  const next=encodeVault(structuredClone(after),before.decoded,cfg);
  const previous=new Map(old.writes.map(w=>[w.path,w.text]));
  if(next.deletes.length)fail('UNSAFE_WRITE','The CLI does not delete vault notes.');
  return next.writes.filter(w=>previous.get(w.path)!==w.text);
 }
 const proposalFile=id=>{
  if(!/^[0-9a-f]{64}$/.test(id||''))fail('INVALID_PROPOSAL','Invalid proposal ID.');
  return privateFile('proposal-'+id+'.json');
 };
 const resultFile=id=>privateFile(path.basename(proposalFile(id)).replace('proposal-','result-'));
 function storeProposal(proposal){
  journalGuard();
  const value=JSON.stringify({...proposal,root});
  const id=digest(value);
  fs.mkdirSync(privateRoot,{recursive:true,mode:0o700});
  if(!stat(proposalFile(id)))atomicWrite(proposalFile(id),value);
  return id;
 }
 function loadProposal(id){
  const file=proposalFile(id),p=readJson(file);
  if(p.root!==root||fileHash(file)!==id)fail('INVALID_PROPOSAL','Proposal does not match this vault or was modified.');
  return p;
 }
 function storedResult(id){
  const file=resultFile(id);
  return stat(file)?readJson(file):null;
 }
 function resume(tx){
  const states=tx.writes.map(w=>{
   const actual=fileHash(target(w.path));
   return actual===digest(w.text)?'applied':actual===w.expectedHash?'pending':'conflict';
  });
  if(states.includes('conflict'))fail('CONFLICT','Recovery conflicts with an external edit: '+tx.writes[states.indexOf('conflict')].path+'. No recovery writes were applied.');
  for(const [i,w] of tx.writes.entries()){
   if(states[i]==='applied')continue;
   const file=target(w.path,true);
   atomicWrite(file,w.text,{mode:stat(file)?.mode&0o777||0o600,verify:()=>{
    if(fileHash(target(w.path))!==w.expectedHash)fail('CONFLICT','File changed before replacement: '+w.path);
   }});
  }
  if(tx.proposalId)atomicWrite(resultFile(tx.proposalId),JSON.stringify(tx.result));
  fs.unlinkSync(journal);flushDirectory(privateRoot);
  return tx.result;
 }
 function commit(writes,result,proposalId){
  const seen=new Set();
  for(const w of writes){
   if(seen.has(w.path))fail('UNSAFE_WRITE','Two changes target the same path.');
   seen.add(w.path);
   if(fileHash(target(w.path))!==w.expectedHash)fail('CONFLICT','File changed since read: '+w.path);
  }
  const transaction=JSON.stringify({root,writes,result,proposalId});
  if(Buffer.byteLength(transaction)>limit)fail('UNSAFE_WRITE','Transaction exceeds the 32 MiB recovery limit.');
  atomicWrite(journal,transaction);
  return resume({writes,result,proposalId});
 }
 function recoveryStatus(){
  let lockOwner=null;
  if(stat(lock)){
   try{lockOwner=readJson(lock);}catch{lockOwner={pid:null,unreadable:true};}
  }
  return {pending:pending(),files:pending()?readJson(journal).writes.map(w=>w.path):[],lock:lockOwner,lockPath:lock};
 }
 function recoveryResume(){
  const tx=readJson(journal);
  if(tx.root!==root)fail('UNSAFE_WRITE','Recovery state belongs to another vault.');
  return resume(tx);
 }
 return {scan,dates,journalGuard,withLock,changesFor,storeProposal,loadProposal,storedResult,commit,recoveryStatus,recoveryResume};
}
