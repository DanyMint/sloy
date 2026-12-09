import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectCandidateVault,createPreviewProgress,formatPreviewEta} from '../vault-connection.js';
import {paintVaultProgress} from '../vault-progress-ui.js';
import {VaultEngine} from '../engine.js';

const oldPath='/storage/emulated/0/Sloy';
const target={vaultPath:'content://test/tree/Nexus',androidTreeUri:'content://test/tree/Nexus'};
const full={full:true,documents:[],knowledge:{},deletedPaths:[]};

test('settings change only after the candidate preview has been decoded',async()=>{
 const calls=[];
 let active=oldPath;
 const result=await connectCandidateVault(target,{
  preview:async next=>{calls.push('read');assert.equal(active,oldPath);assert.equal(next,target);return full;},
  prepare:(report,next)=>{
   calls.push('decode');
   assert.equal(active,oldPath);
   const candidate=new VaultEngine({}, {settings:next,onState:()=>false});
   candidate.accept(report);
   return candidate;
  },
  save:async next=>{calls.push('save');active=next.vaultPath;return next;}
 });
 assert.deepEqual(calls,['read','decode','save']);
 assert.equal(result.settings.vaultPath,target.vaultPath);
 assert.equal(result.candidate.settings.vaultPath,target.vaultPath);
 assert.equal(result.candidate.requiresFull,false);
});

test('the previously active settings survive unreadable or invalid candidate data',async()=>{
 for(const failure of ['provider','decode']){
  let saved=false;
  await assert.rejects(connectCandidateVault(target,{
   preview:async()=>{if(failure==='provider')throw new Error('permission revoked');return full;},
   prepare:()=>{throw new Error('invalid note');},
   save:async()=>{saved=true;}
  }),/Не удалось прочитать папку.*(permission revoked|invalid note)/);
  assert.equal(saved,false);
 }
});

const defer=()=>Promise.withResolvers();
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('a preview can run past the former 45-second deadline without activating early',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const slow=defer();
 let saved=0,cleared=0;
 const work=connectCandidateVault(target,{
  preview:()=>slow.promise,prepare:()=>({}),save:async next=>{saved++;return next;},
  clear:()=>{cleared++;}
 });
 t.mock.timers.tick(60000);
 await settle();
 assert.equal(saved,0);
 assert.equal(cleared,0);
 slow.resolve(full);
 assert.equal((await work).settings,target);
 assert.equal(saved,1);
 assert.equal(cleared,1);
});

test('progress polls do not overlap or replace preparation/connection with a late answer',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const slow=defer(),late=defer();
 const stages=[];
 let reads=0;
 const work=connectCandidateVault(target,{
  preview:()=>slow.promise,prepare:()=>({}),save:async next=>next,
  readStatus:()=>{reads++;return late.promise;},
  progress:status=>stages.push(status.phase)
 });
 t.mock.timers.tick(400);
 t.mock.timers.tick(4000);
 assert.equal(reads,1);
 slow.resolve(full);
 await work;
 late.resolve({phase:'reading',processed:2,total:5});
 await settle();
 t.mock.timers.tick(4000);
 assert.equal(reads,1);
 assert.deepEqual(stages,['listing','preparing','connecting']);
});

test('normal polling emits a count and optional status failures never stop indexing',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const slow=defer(),states=[];
 let reads=0;
 const work=connectCandidateVault(target,{
  preview:()=>slow.promise,prepare:()=>({}),save:async next=>next,progress:status=>states.push(status),
  readStatus:()=>{if(++reads===1)throw new Error('optional status unavailable');return {phase:'reading',processed:4,total:10,reused:3};}
 });
 t.mock.timers.tick(400);await settle();
 t.mock.timers.tick(400);await settle();
 assert.deepEqual(states.at(-1),{phase:'reading',processed:4,total:10,reused:3,etaSeconds:null});
 slow.resolve(full);
 await work;
 t.mock.timers.tick(400);await settle();
 assert.equal(reads,2);
});

test('ETA uses observed reads and is hidden when stale, completed, or not meaningful',()=>{
 let time=0;
 const progress=createPreviewProgress(()=>time);
 assert.deepEqual(progress({phase:'listing'}),{phase:'listing'});
 const sample=(processed,total=120)=>progress({phase:'reading',processed,total,reused:50});
 assert.equal(sample(50).etaSeconds,null);
 time=1000;assert.equal(sample(52).etaSeconds,null);
 time=3000;assert.equal(sample(56).etaSeconds,32);
 time=4000;assert.equal(sample(60).etaSeconds,60/2.7);
 time=13000;assert.equal(sample(60).etaSeconds,null);
 assert.equal(sample(120).etaSeconds,null);
 assert.equal(sample(130).processed,120);
 assert.equal(sample(50,null).etaSeconds,null);
 assert.deepEqual(progress({phase:'listing',retry:1}),{phase:'listing',retry:1});
 time=14000;
 const retry=progress({phase:'reading',processed:60,total:120,reused:50,retry:1});
 assert.equal(retry.retry,1);
 assert.equal(retry.etaSeconds,null);
 time=21000;
 assert.equal(progress({phase:'reading',processed:65,total:120,reused:55,retry:1}).etaSeconds,null);
 assert.equal(formatPreviewEta(null),'');
 assert.equal(formatPreviewEta(40),'меньше минуты');
 assert.equal(formatPreviewEta(61),'около 2 мин');
 assert.equal(formatPreviewEta(3660),'около 2 ч');
});

test('a reopened UI resumes the pending candidate; an ordinary failure clears it and keeps old settings',async()=>{
 let pending,active=oldPath,clears=0;
 function operations(provider){
  return {
   preview:next=>{pending=next;assert.equal(active,oldPath);return provider();},
   prepare:()=>({}),
   save:async next=>{active=next.vaultPath;return next;},
   clear:()=>{pending=null;clears++;}
  };
 }
 // Simulate the old WebView terminating mid-call: it cannot run JS cleanup.
 const interrupted=defer();
 void connectCandidateVault(target,operations(()=>interrupted.promise));
 assert.equal(pending,target);
 assert.equal(clears,0);
 assert.equal(active,oldPath);
 await assert.rejects(connectCandidateVault(pending,operations(async()=>{throw new Error('permission revoked');})),/permission revoked/);
 assert.equal(active,oldPath);
 assert.equal(pending,null);
 assert.equal(clears,1);
 pending=target;
 await connectCandidateVault(pending,operations(async()=>full));
 assert.equal(active,target.vaultPath);
 assert.equal(pending,null);
 assert.equal(clears,2);
});

test('first-run, settings and global progress use one visible accessible indicator',()=>{
 function panel(slot){
  const title={},detail={},bar={hasAttribute:()=>true,removeAttribute(name){assert.equal(name,'value');delete this.value;}};
  return {dataset:{vaultProgress:slot},hidden:true,title,detail,bar,querySelector:selector=>({
   '.vault-index-stage':title,'.vault-index-detail':detail,progress:bar
  })[selector]};
 }
 const setup=panel('setup'),settings=panel('settings'),global=panel('global'),panels=[setup,settings,global];
 paintVaultProgress(panels,'setup',{phase:'listing'},{resuming:true});
 assert.equal(setup.title.textContent,'Продолжаем индексацию…');
 assert.equal(setup.bar.hidden,false);
 assert.equal(setup.bar.value,undefined);
 assert.deepEqual(panels.map(row=>row.hidden),[false,true,true]);
 paintVaultProgress(panels,'settings',{phase:'reading',processed:24,total:100,reused:20,etaSeconds:75},{connected:true});
 assert.equal(settings.bar.max,100);
 assert.equal(settings.bar.value,24);
 assert.match(settings.detail.textContent,/24 из 100.*из индекса: 20.*2 мин.*Прежнее хранилище/);
 assert.deepEqual(panels.map(row=>row.hidden),[true,false,true]);
 paintVaultProgress(panels,'global',{phase:'listing',retry:1});
 assert.match(global.title.textContent,/Файлы изменились.*Перепроверяем/);
 paintVaultProgress(panels,'global',{phase:'connecting'});
 assert.equal(global.bar.hidden,true);
 assert.deepEqual(panels.map(row=>row.hidden),[true,true,false]);
 paintVaultProgress(panels,'global',null);
 assert.deepEqual(panels.map(row=>row.hidden),[true,true,true]);
});
