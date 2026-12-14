import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {prepareBrowserBackup} from '../../dist/browser-backup.js';
import {STORAGE_KEY} from '../../dist/model.js';
import {defaultBoard} from '../../dist/kanban.js';
import {decodeVault} from '../codec.js';

const bin=process.env.SLOY_BROWSER_IMPORT_BIN;
const options={skip:process.platform!=='linux'||!bin,timeout:30000};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const checksumName='sloy-browser-checksums.json';
const plan={selected:[],goal:'Historical month',capacity:8,snapshot:null,reflection:'Preserve this'};

async function fixture(t){
 const root=fs.mkdtempSync(path.join(process.env.SLOY_BROWSER_TEST_PARENT??'/var/tmp','sloy-import-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source=path.join(root,'export'),home=path.join(root,'home');
 fs.mkdirSync(source);
 fs.mkdirSync(home);
 const kanban=defaultBoard();
 kanban.columns[1].title='Custom with no cards';
 const raw=JSON.stringify({version:1,tasks:[],plans:{'month:2026-12':plan},kanban});
 const storage={length:1,key:()=>STORAGE_KEY,getItem:key=>key===STORAGE_KEY?raw:null};
 const backup=await prepareBrowserBackup(storage,{origin:'https://example.invalid',source:'fixture',client:'v1'});
 for(const [name,bytes] of backup.files)fs.writeFileSync(path.join(source,name),bytes);
 const checksum=Buffer.from(JSON.stringify(backup.manifest,null,2)),sha=hash(checksum);
 fs.writeFileSync(path.join(source,checksumName),checksum);
 const env={...process.env,SLOY_BROWSER_IMPORT_TEST_HOME:home,PATH:path.dirname(process.execPath)+':'+process.env.PATH};
 const invoke=(args,overrides={})=>spawnSync(bin,args,{env:{...env,...overrides},encoding:'utf8'});
 const prepared=invoke(['plan',source,sha]);
 assert.equal(prepared.status,0,prepared.stderr);
 const result=JSON.parse(prepared.stdout),target=result.destination;
 assert.equal(result.files,2);
 assert.equal(fs.existsSync(path.dirname(target)),false);
 const args=['apply',source,sha,result.planId,'--confirm-local-unsynced'];
 const publish=()=>{const result=invoke(args);assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);};
 return {root,source,sha,env,target,args,invoke,publish,raw,checksum,kanban};
}
function disk(root){
 return fs.readdirSync(root,{recursive:true,withFileTypes:true})
  .filter(entry=>entry.isFile()).map(entry=>{
   const absolute=path.join(entry.parentPath,entry.name),m=fs.statSync(absolute,{bigint:true});
   return {path:path.relative(root,absolute),text:fs.readFileSync(absolute,'utf8'),identity:[m.ino,m.mtimeNs,m.ctimeNs]};
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
function checkVault(f){
 const content=disk(f.target),decoded=decodeVault(content);
 assert.equal(content.length,2);
 assert.deepEqual(decoded.state.plans,{});
 assert.deepEqual(decoded.state.monthHistory['month:2026-12'].plan,plan);
 assert.deepEqual(decoded.state.kanban,f.kanban);
 assert.equal(decoded.state.tasks.length,0);
 assert.equal(fs.readFileSync(path.join(f.source,'sloy-browser-v1.json'),'utf8'),f.raw);
 assert.deepEqual(fs.readFileSync(path.join(f.source,checksumName)),f.checksum);
 return content;
}
async function waitFile(file,child){
 for(let i=0;i<200;i++){
  if(fs.existsSync(file)&&fs.readFileSync(file,'utf8').trim())return fs.readFileSync(file,'utf8');
  if(child.exitCode!==null||child.signalCode!==null)break;
  await sleep(20);
 }
 assert.fail('Child did not report its checkpoint');
}

test('Linux entry publishes month history and a board without cards; replay writes nothing',options,async t=>{
 const f=await fixture(t);
 assert.equal(f.publish().status,'published');
 const snapshot=checkVault(f);
 const replay=f.publish();
 assert.equal(replay.status,'verified-existing');
 assert.equal(replay.writes,0);
 assert.deepEqual(checkVault(f),snapshot);
 const candidate=path.join(f.target,snapshot[0].path);
 fs.appendFileSync(candidate,'\nforeign change');
 assert.notEqual(f.invoke(f.args).status,0);
 assert.match(fs.readFileSync(candidate,'utf8'),/foreign change/);
});

test('changed export or occupied destination and unowned staging fail closed',options,async t=>{
 const f=await fixture(t);
 const file=path.join(f.source,'sloy-browser-v1.json');
 fs.writeFileSync(file,f.raw+' ');
 assert.match(f.invoke(f.args).stderr,/SHA-256 or size mismatch/);
 assert(!fs.existsSync(f.target));
 fs.writeFileSync(file,f.raw);
 fs.mkdirSync(f.target,{recursive:true,mode:0o700});
 const marker=path.join(f.target,'foreign.md');
 fs.writeFileSync(marker,'keep');
 assert.notEqual(f.invoke(f.args).status,0);
 assert.equal(fs.readFileSync(marker,'utf8'),'keep');
 fs.rmSync(f.target,{recursive:true});
 const unknown=path.join(path.dirname(f.target),'job-'+f.sha,'staging');
 fs.mkdirSync(unknown,{recursive:true,mode:0o700});
 fs.writeFileSync(path.join(unknown,'unknown'),'keep');
 assert.match(f.invoke(f.args).stderr,/Unowned import staging/);
 assert.equal(fs.readFileSync(path.join(unknown,'unknown'),'utf8'),'keep');
});

async function pausePublication(t,f){
 const wrapper=path.join(f.root,'wrappers'),ready=path.join(f.root,'ready'),release=path.join(f.root,'release');
 fs.mkdirSync(wrapper);
 fs.writeFileSync(path.join(wrapper,'node'), '#!'+process.execPath+'\n'+
  'import fs from "node:fs"; import cp from "node:child_process";\n'+
  'const args=process.argv.slice(2), fd=Number(args.at(-1).split("/").at(-1));\n'+
  'const stdio=["inherit","inherit","inherit"]; for(let i=3;i<=fd;i++)stdio[i]=i===fd?fd:"ignore";\n'+
  'const result=cp.spawnSync(process.execPath,args,{stdio}); if(result.status!==0)process.exit(1);\n'+
  'fs.writeFileSync(process.env.TEST_READY,String(process.pid)); setInterval(()=>{if(fs.existsSync(process.env.TEST_RELEASE))process.exit(0);},20);\n',{mode:0o700});
 const child=spawn(bin,f.args,{env:{...f.env,TEST_READY:ready,TEST_RELEASE:release,PATH:wrapper+':'+f.env.PATH},stdio:['ignore','ignore','pipe']});
 child.stderr.pipe(process.stderr);
 const exit=once(child,'exit');
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
 const worker=Number(await waitFile(ready,child));
 let stopped=false;
 const stop=()=>{if(!stopped){try{process.kill(worker,'SIGKILL');}catch{} stopped=true;}};
 t.after(stop);
 return {child,exit,stop,release:()=>{fs.writeFileSync(release,'');stopped=true;}};
}

test('kill before publish keeps the worker lock and a fresh invocation rebuilds its own stage',options,async t=>{
 const f=await fixture(t),{child,exit,stop}=await pausePublication(t,f);
 assert(!fs.existsSync(f.target));
 assert(child.kill('SIGKILL'));
 assert.deepEqual(await exit,[null,'SIGKILL']);
 assert.match(f.invoke(f.args).stderr,/Another browser import is active/);
 stop();
 for(let i=0;i<200;i++){
  const result=f.invoke(f.args);
  if(result.status===0){assert.equal(JSON.parse(result.stdout).status,'published');checkVault(f);return;}
  assert.match(result.stderr,/Another browser import is active/);
  await sleep(5);
 }
 assert.fail('OS lock was not released');
});

test('exclusive rename refuses a foreign directory created after disk verification',options,async t=>{
 const f=await fixture(t),{exit,release}=await pausePublication(t,f);
 fs.mkdirSync(f.target,{mode:0o700});
 const foreign=path.join(f.target,'foreign.md');
 fs.writeFileSync(foreign,'foreign');
 const before=fs.statSync(f.target);
 release();
 assert.deepEqual(await exit,[1,null]);
 assert.equal(fs.statSync(f.target).ino,before.ino);
 assert.deepEqual(fs.readdirSync(f.target),['foreign.md']);
 assert.equal(fs.readFileSync(foreign,'utf8'),'foreign');
 assert.notEqual(f.invoke(f.args).status,0);
 assert.equal(fs.readFileSync(foreign,'utf8'),'foreign');
});

test('lost reply after publication is recovered by a fresh read-only invocation',options,async t=>{
 const f=await fixture(t),ready=path.join(f.root,'reply');
 const code='const cp=require("node:child_process"), fs=require("node:fs");'+
  'const result=cp.spawnSync(process.argv[1],process.argv.slice(3),{encoding:"utf8"});'+
  'if(result.status!==0)process.exit(1); fs.writeFileSync(process.argv[2], result.stdout); setInterval(()=>{},1000);';
 const child=spawn(process.execPath,['-e',code,bin,ready,...f.args],{env:f.env,stdio:'ignore'});
 const exit=once(child,'exit');
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
 const result=JSON.parse(await waitFile(ready,child));
 assert.equal(result.status,'published');
 const snapshot=checkVault(f);
 assert(child.kill('SIGKILL'));
 assert.deepEqual(await exit,[null,'SIGKILL']);
 assert.equal(f.publish().writes,0);
 assert.deepEqual(checkVault(f),snapshot);
});
