// Internal worker run under the Linux launcher's inherited directory lock.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {browserPreferenceKeys,isBrowserPreferenceKey} from '../dist/browser-backup.js';
import {STORAGE_KEY} from '../dist/model.js';
import {maxBackupBytes} from '../native/browser-import-audit.js';
import {prepareBrowserImportStage,verifyBrowserImportStage} from '../native/browser-import-stage.js';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const fail=message=>{throw new Error(message);};
const checksumName='sloy-browser-checksums.json', plannerName='sloy-browser-v1.json';
function read(pathname,maximum,{privateRecord=false}={}){
 const fd=fs.openSync(pathname,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  if(!before.isFile()||before.size>BigInt(maximum)||!privateRecord&&before.nlink!==1n)fail('Unsupported input file');
  const bytes=Buffer.alloc(Number(before.size)+1);
  let total=0,count;
  while(total<bytes.length&&(count=fs.readSync(fd,bytes,total,bytes.length-total,null)))total+=count;
  const after=fs.fstatSync(fd,{bigint:true});
  if(total!==Number(before.size)||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)
   fail('Input changed during read');
  return bytes.subarray(0,total);
 }finally{fs.closeSync(fd);}
}
function json(bytes){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
function exportEvidence(folder,expectedHash,identity){
 const checksum=read(path.join(folder,checksumName),8*1024*1024);
 if(digest(checksum)!==expectedHash)fail('Export manifest SHA-256 mismatch');
 const manifest=json(checksum),preferences=new Map(),seen=new Set(),names=new Set([checksumName]);
 if(manifest?.encoding!=='UTF-8'||!Array.isArray(manifest.entries)||manifest.entries.length>40_100||
    [manifest.origin,manifest.client,manifest.source].some(s=>typeof s!=='string'||!s))
  fail('Invalid browser export manifest');
 let sourceBytes,preferenceBytes=0;
 for(const entry of manifest.entries){
  const {key,present}=entry;
  if(typeof key!=='string'||seen.has(key)||key!==STORAGE_KEY&&!isBrowserPreferenceKey(key)||typeof present!=='boolean')
   fail('Unknown, duplicate or malformed export entry');
  seen.add(key);
  if(!present){
   if(Object.keys(entry).length!==2)fail('Invalid absent entry');
   if(key!==STORAGE_KEY)preferences.set(key,null);
   continue;
  }
  const name=key===STORAGE_KEY?plannerName:key.replace(':','--')+'.txt';
  const maximum=key===STORAGE_KEY?maxBackupBytes:4*1024*1024-preferenceBytes;
  if(entry.file!==name||!hex(entry.sha256)||!Number.isSafeInteger(entry.bytes)||entry.bytes<0||entry.bytes>maximum)
   fail('Invalid export file description');
  const bytes=read(path.join(folder,name),maximum);
  if(bytes.length!==entry.bytes||digest(bytes)!==entry.sha256)fail('Export file SHA-256 or size mismatch: '+name);
  names.add(name);
  if(key===STORAGE_KEY)sourceBytes=bytes;
  else {preferenceBytes+=bytes.length;preferences.set(key,bytes);}
 }
 if(!sourceBytes?.length||browserPreferenceKeys.some(key=>!preferences.has(key))||
    fs.readdirSync(folder).sort().join('\0')!==[...names].sort().join('\0'))fail('Missing or extra browser export files');
 return {sourceIdentity:JSON.stringify([manifest.origin,manifest.source,expectedHash]),
  clientVersion:manifest.client,sourceBytes,preferences,targetIdentity:identity,
  isolated:true,syncEnabled:false,targetEntries:[]};
}
function sync(pathname){
 const fd=fs.openSync(pathname,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
 try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function localDir(pathname){
 const m=fs.lstatSync(pathname);
 if(!m.isDirectory()||m.uid!==process.getuid()||(m.mode&0o777)!==0o700)
  fail('Unexpected private directory');
 return m;
}
function listed(root,wanted){
 const files=[],parents=new Set();
 let total=0;
 for(const file of wanted.keys()){
  for(let dir=path.posix.dirname(file);dir!=='.';dir=path.posix.dirname(dir))parents.add(dir);
 }
 function visit(dir,rel=''){
  for(const name of fs.readdirSync(dir)){
   const key=rel?rel+'/'+name:name,absolute=path.join(dir,name);
   const m=fs.lstatSync(absolute);
   if(m.isDirectory()&&parents.has(key)){
    localDir(absolute);
    visit(absolute,key);
   }else if(m.isFile()&&wanted.has(key)){
    const maximum=wanted.get(key);
    if(!Number.isSafeInteger(maximum)||maximum<1||maximum>4*1024*1024||m.size!==maximum||
       (total+=maximum)>128*1024*1024)fail('Unexpected vault file size: '+key);
    files.push({path:key,bytes:read(absolute,maximum)});
   }
   else fail('Unexpected file, directory or link in vault: '+key);
  }
 }
 localDir(root);
 visit(root);
 return files;
}
function verify(evidence,receipt,plan,root){
 if(receipt.token!==plan||!Array.isArray(receipt.manifest?.files))fail('Missing import receipt or approval mismatch');
 localDir(root);
 const stat=fs.lstatSync(root,{bigint:true});
 if(String(stat.dev)!==receipt.device||String(stat.ino)!==receipt.inode)fail('Published directory differs from verified staging');
 const wanted=new Map(receipt.manifest.files.map(file=>[file.path,file.bytes]));
 const result=verifyBrowserImportStage(evidence,receipt.manifest,plan,listed(root,wanted));
 if(result.status!=='verified-fixture-only')fail('Independent disk verification failed: '+JSON.stringify(result.blockers.slice(0,8)));
 return result.fileCount;
}
function record(job,name,value){
 const candidate=path.join(job,'temporary-'+randomUUID());
 fs.writeFileSync(candidate,JSON.stringify(value),{flag:'wx',mode:0o600,flush:true});
 fs.linkSync(candidate,path.join(job,name));
 fs.unlinkSync(candidate);
 sync(job);
}
function authorizeJob(job,sha,plan){
 const expected={version:1,sha,plan};
 const marker=path.join(job,'owner');
 if(fs.readdirSync(job).includes('owner')){
  if(read(marker,1024,{privateRecord:true}).toString('utf8')!==JSON.stringify(expected))fail('Unknown or different import job');
 }else{
  // Without a durable owner marker accept only an empty directory or
  // interrupted publication of the first private metadata record.
  for(const name of fs.readdirSync(job)){
   if(!/^temporary-[0-9a-f-]{36}$/.test(name))fail('Unowned import staging');
   const temp=path.join(job,name);
   if(!fs.lstatSync(temp).isFile())fail('Unowned import staging');
   fs.unlinkSync(temp);
  }
  record(job,'owner',expected);
 }
}
function removeOld(job){
 for(const name of fs.readdirSync(job)){
  const location=path.join(job,name);
  if(name==='owner')continue;
  if(name==='staging'){
   localDir(location);
   fs.rmSync(location,{recursive:true});
  }else if(name==='intent'||/^temporary-[0-9a-f-]{36}$/.test(name)){
   const item=fs.lstatSync(location);
   if(!item.isFile()||item.uid!==process.getuid())fail('Unexpected intent metadata');
   fs.unlinkSync(location);
  }else fail('Unknown entry in import staging');
 }
 sync(job);
}
function publishCandidate(job,stage){
 const root=path.join(job,'staging'),dirs=new Set([root]);
 fs.mkdirSync(root,{mode:0o700});
 for(const item of stage.documents){
  const dest=path.join(root,item.path),parent=path.dirname(dest);
  for(let dir=parent;dir!==root&&!dirs.has(dir);dir=path.dirname(dir))dirs.add(dir);
  fs.mkdirSync(parent,{recursive:true,mode:0o700});
  fs.writeFileSync(dest,item.bytes,{mode:0o600,flag:'wx',flush:true});
 }
 for(const dir of [...dirs].sort((a,b)=>b.length-a.length))sync(dir);
 const {dev,ino}=fs.lstatSync(root,{bigint:true});
 return {manifest:stage.manifest,token:stage.integrityToken,device:String(dev),inode:String(ino)};
}
function run(){
 const [mode,source,sha,destination,plan,root]=process.argv.slice(2);
 if(!['plan','stage','verify'].includes(mode)||!hex(sha)||mode!=='plan'&&(!hex(plan)||!/^\/proc\/self\/fd\/\d+$/.test(root)))
  fail('Use the Linux browser import launcher');
 const evidence=exportEvidence(source,sha,destination);
 if(mode==='verify'){
  const job=path.join(root,'job-'+sha);
  localDir(job);
  const receipt=json(read(path.join(job,'intent'),32*1024*1024));
  return {files:verify(evidence,receipt,plan,path.join(root,'vault-'+sha)),writes:0};
 }
 const stage=prepareBrowserImportStage(evidence);
 if(stage.status!=='prepared-not-applied')fail('Import blocked: '+JSON.stringify(stage.blockers.slice(0,8)));
 if(mode==='plan')return {status:'prepared-not-applied',planId:stage.integrityToken,destination,
  files:stage.manifest.files.length,paths:stage.manifest.files.map(file=>file.path),
  preferencesInOriginalExport:[...evidence.preferences.values()].filter(value=>value!==null).length};
 if(stage.integrityToken!==plan)fail('Plan changed: prepare and approve again');
 const job=path.join(root,'job-'+sha);
 try{fs.mkdirSync(job,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
 localDir(job);
 authorizeJob(job,sha,plan);
 removeOld(job);
 const receipt=publishCandidate(job,stage);
 const files=verify(evidence,receipt,plan,path.join(job,'staging'));
 exportEvidence(source,sha,destination); // Validate the unchanged original after writing.
 record(job,'intent',receipt);
 // The root is the inherited fd path, whose canonical directory is still
 // pinned. This sync persists the job name before publication.
 sync(root+'/.');
 return {files,writes:files};
}
try{console.log(JSON.stringify(run()));}
catch(error){console.error(error.message);process.exitCode=1;}
