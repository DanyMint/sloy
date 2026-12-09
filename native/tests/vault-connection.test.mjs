import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectCandidateVault} from '../vault-connection.js';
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

test('timing out a slow provider does not activate it when it answers later',async()=>{
 let release,saved=0;
 const slow=new Promise(resolve=>{release=resolve;});
 const io={preview:()=>slow,prepare:()=>({}),save:async next=>{saved++;return next;},timeoutMs:5};
 await assert.rejects(connectCandidateVault(target,io),/не завершилось вовремя/);
 const retry=await connectCandidateVault(target,{...io,preview:async()=>full,timeoutMs:1000});
 assert.equal(retry.settings.vaultPath,target.vaultPath);
 release(full);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(saved,1);
});
