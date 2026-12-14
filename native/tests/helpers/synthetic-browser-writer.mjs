/*
 * Test-only publisher. It creates both its own vault and its own private
 * journal. No tool, UI or CLI/MCP command can pass a destination to it.
 * Production publication, locking and durable recovery belong in Core.
 */
import {mkdtemp,mkdir,readFile,writeFile,open,link,unlink,lstat,readdir,realpath,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareBrowserImportStage,verifyBrowserImportStage} from '../../browser-import-stage.js';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const stat=async path=>lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
const fail=message=>{throw new Error(message);};
async function syncDirectory(path){
 if(process.platform==='win32')return;
 const fd=await open(path,'r');
 try{await fd.sync();}finally{await fd.close();}
}
async function durableCreate(path,bytes){
 const fd=await open(path,'wx',0o600);
 try{await fd.writeFile(bytes);await fd.sync();}finally{await fd.close();}
 await syncDirectory(dirname(path));
}

export async function createSyntheticBrowserWriter(t,observe,supervisedRoot){
 const root=supervisedRoot||await realpath(await mkdtemp(join(tmpdir(),'sloy-synthetic-browser-writer-')));
 if(!supervisedRoot)t.after(()=>rm(root,{recursive:true,force:true}));
 const vault=join(root,'vault'),privateDir=join(root,'recovery');
 if(!supervisedRoot){await mkdir(vault,{mode:0o700});await mkdir(privateDir,{mode:0o700});}
 const lock=join(privateDir,'lock'),pending=join(privateDir,'pending'),receipt=join(privateDir,'receipt');
 const targetArgs=source=>({...source,targetIdentity:vault,isolated:true,syncEnabled:false,targetEntries:[]});
 const prepare=async(source)=>prepareBrowserImportStage({...targetArgs(source),targetEntries:await readdir(vault)});
 async function inspectExisting(files,expected){
  const list=new Map(expected.map((file,index)=>[file.path,{...file,index}])),seen=new Set(),linked=[];
  for(const file of files){
   const entry=list.get(file.path);
   if(!entry||seen.has(file.path))fail('destination-conflict');
   let bytes=file.bytes;
   if(bytes===null){
    // The only recoverable non-single-link file is the inode this fixture
    // just staged, with its private scratch hard link still present.
    const scratch=join(privateDir,'source-'+entry.index),linkPath=join(vault,...file.path.split('/'));
    const sourceStat=await stat(scratch),targetStat=await stat(linkPath);
    if(!sourceStat?.isFile()||!targetStat?.isFile()||sourceStat.nlink!==2||targetStat.nlink!==2||
       sourceStat.dev!==targetStat.dev||sourceStat.ino!==targetStat.ino)fail('destination-conflict');
    bytes=await readFile(scratch);
    linked.push(scratch);
   }
   if(!(bytes instanceof Uint8Array)||bytes.length!==entry.bytes||hash(bytes)!==entry.sha256)fail('destination-conflict');
   seen.add(file.path);
  }
  return {seen,linked};
 }
 async function createKnownParents(file){
  const parts=file.split('/');let parent=vault;
  for(const name of parts.slice(0,-1)){
   const next=join(parent,name);
   if(!await stat(next)){
    await mkdir(next,{mode:0o700});
    await syncDirectory(parent);
   }
   if(!(await stat(next))?.isDirectory())fail('not-a-real-directory');
   parent=next;
  }
  return join(parent,parts.at(-1));
 }
 async function apply(source,approvalToken,{interruptAfter,failAfterLink=false,failAfterReceipt=false,beforeLink,afterIntent,afterPublish,afterReceipt,requireNew=false}={}){
  const stage=prepareBrowserImportStage(targetArgs(source));
  if(stage.status!=='prepared-not-applied'||stage.integrityToken!==approvalToken)fail('stale-or-unapproved-fixture');
  try{await writeFile(lock,'lock',{flag:'wx',mode:0o600});}catch(error){
   if(error.code==='EEXIST')fail('synthetic-import-locked');
   throw error;
  }
  try{
   const stamp=JSON.stringify([approvalToken,stage.manifest.files]),hadReceipt=await stat(receipt),hadPending=await stat(pending);
   if(requireNew&&(hadReceipt||hadPending))fail('synthetic-target-already-used');
   const current=await observe(vault,stage.manifest.files);
   if(hadReceipt){
    if(await readFile(receipt,'utf8')!==stamp||
       verifyBrowserImportStage(targetArgs(source),stage.manifest,approvalToken,current.files).status!=='verified-fixture-only')
     fail('completed-target-conflict');
    if(hadPending){
     if(await readFile(pending,'utf8')!==stamp)fail('recovery-intent-mismatch');
     await unlink(pending);
     await syncDirectory(privateDir);
    }
    return {status:'unchanged',writes:0};
   }
   if(hadPending){
    if(await readFile(pending,'utf8')!==stamp)fail('recovery-intent-mismatch');
   }else{
    if((await readdir(vault)).length)fail('destination-not-empty');
    await durableCreate(pending,stamp);
    await afterIntent?.();
   }
   const {seen:already,linked}=await inspectExisting(current.files,stage.manifest.files);
   for(const scratch of linked)await unlink(scratch);
   if(linked.length)await syncDirectory(privateDir);
   let writes=0;
   for(const [index,document] of stage.documents.entries()){
    if(already.has(document.path))continue;
    const target=await createKnownParents(document.path),scratch=join(privateDir,'source-'+index);
    // A complete staged inode stays outside the vault before the exclusive
    // link. Reuse only a hash-identical scratch after a synthetic interruption.
    if(await stat(scratch)){
     if(hash(await readFile(scratch))!==hash(document.bytes))fail('staging-bytes-conflict');
    }else await durableCreate(scratch,document.bytes);
    await beforeLink?.(target);
    await link(scratch,target); // EEXIST is a hard failure, no replace/rename fallback.
    if(failAfterLink)fail('synthetic-link-interrupt');
    // Keep the journal independently recoverable while final notes are regular
    // single-link files for the independent scanner.
    await unlink(scratch);
    await syncDirectory(privateDir);
    await syncDirectory(dirname(target));
    writes++;
    await afterPublish?.(writes);
    if(writes===interruptAfter)fail('synthetic-interrupt');
   }
   const reread=await observe(vault,stage.manifest.files);
   if(verifyBrowserImportStage(targetArgs(source),stage.manifest,approvalToken,reread.files).status!=='verified-fixture-only')
    fail('independent-verification-failed');
   await durableCreate(receipt,stamp);
   await afterReceipt?.();
   if(failAfterReceipt)fail('synthetic-reply-lost');
   await unlink(pending);
   await syncDirectory(privateDir);
   return {status:'verified-synthetic-publication',writes};
  }finally{await unlink(lock);}
 }
 return {root,vault,prepare,apply,verify:(source,stage,observed)=>
  verifyBrowserImportStage(targetArgs(source),stage.manifest,stage.integrityToken,observed)};
}
