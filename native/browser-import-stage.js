/*
 * Unwired proof for the browser transition. This module cannot read/write a
 * vault, open a browser profile, approve a transfer or publish an import.
 * A future Core executor must verify the evidence and own that transaction.
 */
import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {browserPreferenceKeys,isBrowserPreferenceKey} from '../dist/browser-backup.js';
import {compareBrowserImportProjection,deriveBrowserImportCandidate,maxBackupBytes} from './browser-import-audit.js';
import {decodeVault} from './codec.js';

const rules='browser-v1-to-native-codec/default-folders/dry-run/1';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const compareKey=(a,b)=>a<b?-1:a>b?1:0;
const byPath=(a,b)=>compareKey(a.path,b.path);
const hex=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const hasControl=value=>Array.from(value).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127);
const identity=value=>typeof value==='string'&&value.length>0&&value.length<=512&&!hasControl(value);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const problem=(status,path='')=>({path,status});
const blocked=(...blockers)=>({status:'blocked',blockers});
const maxPreferenceBytes=4*1024*1024;
const maxDocumentBytes=4*1024*1024;
const maxStagingBytes=128*1024*1024;
const maxDocuments=50_000;

function safeDocument(path){
 if(typeof path!=='string'||!path.endsWith('.md')||path.length>600||Buffer.byteLength(path)>900)return false;
 return path.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/[. ]$/u.test(part)&&
  !/[<>:"\\|?*]/u.test(part)&&!hasControl(part)&&Buffer.byteLength(part)<=255&&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[.]|$)/iu.test(part));
}

function sources(evidence){
 if(!identity(evidence?.sourceIdentity)||!identity(evidence?.clientVersion)||
    !identity(evidence?.targetIdentity)||!(
     evidence?.sourceBytes instanceof Uint8Array&&evidence.sourceBytes.length<=maxBackupBytes
    )||!(evidence?.preferences instanceof Map))return null;
 const prefs=evidence.preferences;
 if(prefs.size>40_100||browserPreferenceKeys.some(key=>!prefs.has(key)))return null;
 const entries=[];
 let bytes=0;
 for(const key of [...prefs.keys()].sort(compareKey)){
  if(typeof key!=='string'||!isBrowserPreferenceKey(key))return null;
  const value=prefs.get(key);
  if(value===null){entries.push({key,present:false});continue;}
  if(!(value instanceof Uint8Array)||(bytes+=value.length)>maxPreferenceBytes)return null;
  try{new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(value);}
  catch{return null;}
  entries.push({key,present:true,bytes:value.length,sha256:digest(value)});
 }
 const {sourceIdentity,clientVersion,sourceBytes,targetIdentity}=evidence;
 return {
  source:{identity:sourceIdentity,clientVersion,bytes:sourceBytes.length,sha256:digest(sourceBytes),preferences:entries},
  target:{identity:targetIdentity,configuration:'default-folders',initialState:'empty-isolated-no-sync'}
 };
}

const canonicalManifest=(evidence,files)=>({rules,source:evidence.source,target:evidence.target,files});
const seal=manifest=>digest(JSON.stringify(manifest));

function filePlan(files){
 if(!Array.isArray(files)||files.length>maxDocuments)return null;
 const seen=new Set(),all=[];
 let bytes=0;
 for(const file of files){
  if(!safeDocument(file?.path)||!hex(file.sha256)||!Number.isSafeInteger(file.bytes)||
     file.bytes<=0||file.bytes>maxDocumentBytes||(bytes+=file.bytes)>maxStagingBytes)return null;
  const portable=file.path.normalize('NFC').toLowerCase();
  if(seen.has(portable))return null;
  seen.add(portable);
  all.push({path:file.path,sha256:file.sha256,bytes:file.bytes});
 }
 return all.sort(byPath);
}

export function prepareBrowserImportStage(evidence){
 const origin=sources(evidence);
 if(!origin)return blocked(problem('invalid-source-or-identity'));
 // Only facts already obtained by a test/operator; booleans are never a
 // substitute for the future executor checking the path and sync itself.
 if(evidence.isolated!==true||evidence.syncEnabled!==false||
    !Array.isArray(evidence.targetEntries)||evidence.targetEntries.length)
  return blocked(problem('target-not-empty-isolated'));
 const result=deriveBrowserImportCandidate(evidence.sourceBytes);
 if(result.status==='blocked')return {status:'blocked',blockers:result.blockers};
 const files=filePlan(result.files);
 if(!files)return blocked(problem('unsafe-candidate-path-or-size'));
 const manifest=canonicalManifest(origin,files);
 return {
  status:'prepared-not-applied',manifest,integrityToken:seal(manifest),
  documents:result.documents.map(({path,text})=>({path,bytes:new TextEncoder().encode(text)}))
 };
}

// Staging verification only sees a new byte inventory. Readers must reject
// symlinks/special files and must enumerate everything, including unexpected
// directories, before reading allowed paths. It never calls the mapper.
export function verifyBrowserImportStage(evidence,manifest,expectedToken,observed){
 const origin=sources(evidence);
 if(!origin)return blocked(problem('invalid-source-or-identity'));
 if(evidence.isolated!==true||evidence.syncEnabled!==false)return blocked(problem('target-not-isolated'));
 const expected=filePlan(manifest?.files);
 if(!expected||!hex(expectedToken)||manifest.rules!==rules||!same(manifest.source,origin.source)||
    !same(manifest.target,origin.target)||seal(canonicalManifest(origin,expected))!==expectedToken)
  return blocked(problem('stale-or-rebound-stage'));
 if(!Array.isArray(observed)||observed.length>maxDocuments)return blocked(problem('invalid-destination-inventory'));
 const target=new Map(expected.map(file=>[file.path,file])),seen=new Set(),documents=[],problems=[];
 let bytes=0;
 for(const file of observed){
  const wanted=target.get(file?.path);
  if(!wanted||!safeDocument(file?.path)){problems.push(problem('unexpected-destination-path',file?.path??''));continue;}
  if(seen.has(file.path)){problems.push(problem('duplicate-destination-path',file.path));continue;}
  seen.add(file.path);
  if(!(file.bytes instanceof Uint8Array)||file.bytes.length>maxDocumentBytes||(bytes+=file.bytes.length)>maxStagingBytes){
   problems.push(problem('invalid-destination-file',file.path));continue;
  }
  const hash=digest(file.bytes);
  if(hash!==wanted.sha256||file.bytes.length!==wanted.bytes)problems.push(problem('destination-file-changed',file.path));
  try{
   const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes);
   documents.push({path:file.path,text,hash});
  }catch{problems.push(problem('invalid-destination-utf8',file.path));}
 }
 for(const file of expected)if(!seen.has(file.path))problems.push(problem('missing-destination-file',file.path));
 try{
  const reread=decodeVault(documents.sort(byPath),{},[]);
  for(const row of compareBrowserImportProjection(evidence.sourceBytes,reread))problems.push(row);
 }catch{
  problems.push(problem('destination-decode-rejected'));
 }
 return problems.length?{status:'blocked',blockers:problems}:{status:'verified-fixture-only',fileCount:expected.length,blockers:[]};
}
