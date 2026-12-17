import assert from 'node:assert/strict';
import {test} from 'node:test';
import {VaultEngine} from '../engine.js';
import {diaryFormHTML} from '../../dist/wellness-pages.js';

const day='2026-12-09',path='Journals/Daily/Fixture.md';
function report(wakeTime,hash,durationMinutes){
 const document={path,hash,text:'---\nperiod: day:'+day+'\nsloy_day:\n  bedDate: 2026-12-08\n  bedTime: 23:30\n  wakeTime: '+wakeTime+'\n---\n'};
 return {documents:[document],sleepByPath:{[path]:{hash,value:{date:day,bedDate:'2026-12-08',bedTime:'23:30',wakeTime,durationMinutes}}}};
}
test('Journal uses the published Core projection without a file operation',()=>{
 const io={scan:()=>assert.fail('Unexpected scan'),commit:()=>assert.fail('Unexpected commit')};
 let visible,reader,editorOpen=false;
 const engine=new VaultEngine(io,{onState:(next,{readSleep})=>{
  if(editorOpen)return false;
  visible=next;reader=readSleep;
 }});
 const html=()=>diaryFormHTML(visible,day,'24',reader?.(day,visible.dayLogs[day]));
 // A distinctive duration makes a fallback to the JS calculation fail this assertion.
 engine.accept({...report('07:15','initial',123),full:true});
 assert.match(html(),/2 ч 03 мин/);
 assert.match(html(),/07:15/);
 engine.accept({documents:[],sleepByPath:{}});
 assert.match(html(),/2 ч 03 мин/);
 editorOpen=true;
 engine.accept(report('07:16','updated',466));
 assert.match(html(),/2 ч 03 мин/);
 editorOpen=false;
 engine.refreshView();
 assert.match(html(),/7 ч 46 мин/);
 assert.match(html(),/07:16/);
 assert.equal(reader(day,{...visible.dayLogs[day],wakeTime:'07:17'}),undefined);
 engine.accept({documents:[],deletedPaths:[path],sleepByPath:{}});
 assert.equal(reader(day,visible.dayLogs[day]).durationMinutes,null);
 assert.doesNotMatch(html(),/07:16/);
 const newVault=new VaultEngine(io,{onState:(next,{readSleep})=>{visible=next;reader=readSleep;}});
 newVault.accept({full:true,documents:[],sleepByPath:{}});
 assert.equal(reader(day,visible.dayLogs[day]).durationMinutes,null);
});

test('projection is versioned and feature-off keeps the legacy view',()=>{
 const engine=new VaultEngine({});
 const fixture=report('07:15','document',123);
 fixture.sleepByPath[path].hash='other';
 const state=engine.accept({...fixture,full:true});
 assert.match(diaryFormHTML(state,day,'24',engine.sleepReader()(day,state.dayLogs[day])),/Сохранённая запись сна недоступна/);
 engine.accept({full:true,documents:fixture.documents});
 assert.equal(engine.sleepReader(),null);
 assert.match(diaryFormHTML(state,day),/7 ч 45 мин/);
});

test('visible verification uses one typed request and never trusts the previous projection after access loss',async()=>{
 const initial=report('07:15','old',465),updated=report('07:16','new',466);
 const calls=[];
 let denied=false;
 const engine=new VaultEngine({
  verifySleep:request=>{
   calls.push(request);
   if(denied)return {status:'unavailable'};
   return {status:'verifiedAtRead',document:updated.documents[0],sleep:updated.sleepByPath[path],verifiedAt:123};
  },
  scan:()=>assert.fail('verification must not scan'),commit:()=>assert.fail('verification must not write')
 });
 engine.accept({...initial,full:true,sleepBindings:{[path]:'opaque'}});
 const promise=engine.selectVisibleSleep(day);
 for(let i=0;i<20;i++)assert.equal(engine.selectVisibleSleep(day),promise);
 assert.equal(engine.presentedSleep(day,engine.state.dayLogs[day]).status,'checking');
 await promise;
 assert.deepEqual(calls,[{date:day,binding:'opaque'}]);
 assert.equal(engine.state.dayLogs[day].wakeTime,'07:16');
 assert.equal(engine.presentedSleep(day,engine.state.dayLogs[day]).durationMinutes,466);
 for(let i=0;i<20;i++)await engine.selectVisibleSleep(day);
 assert.equal(calls.length,1);
 denied=true;
 await engine.selectVisibleSleep(day,{force:true});
 const result=engine.presentedSleep(day,engine.state.dayLogs[day]);
 assert.equal(result.status,'unavailable');
 const html=diaryFormHTML(engine.state,day,'24',result);
 assert.doesNotMatch(html,/07:16|7 ч 46 мин/);
 assert.match(html,/Запись сна недоступна/);
 assert.equal(engine.state.dayLogs[day].wakeTime,'07:16');
 assert.equal(calls.length,2);
});

test('leaving a day discards an in-flight result; stable feature-off does not invoke the pilot',async()=>{
 const initial=report('07:15','old',465),updated=report('07:16','new',466);
 let resolve,starts;
 const started=new Promise(result=>starts=result);
 const engine=new VaultEngine({verifySleep:()=>{
  starts();
  return new Promise(result=>resolve=result);
 }});
 engine.accept({...initial,full:true});
 assert.equal(engine.selectVisibleSleep(day),undefined);
 engine.accept({...initial,full:true,sleepBindings:{[path]:'opaque'}});
 const promise=engine.selectVisibleSleep(day);
 await started;
 engine.selectVisibleSleep('2026-12-10');
 resolve({status:'verifiedAtRead',document:updated.documents[0],sleep:updated.sleepByPath[path],verifiedAt:123});
 await promise;
 assert.equal(engine.state.dayLogs[day].wakeTime,'07:15');
 assert.equal(engine.presentedSleep('2026-12-10',{}).status,'stale');
});

test('mismatched verified bytes and projection fail closed',async()=>{
 const initial=report('07:15','old',465),updated=report('07:16','new',466);
 const engine=new VaultEngine({verifySleep:()=>({
  status:'verifiedAtRead',document:updated.documents[0],sleep:initial.sleepByPath[path],verifiedAt:123
 })});
 engine.accept({...initial,full:true,sleepBindings:{[path]:'opaque'}});
 await engine.selectVisibleSleep(day);
 assert.equal(engine.state.dayLogs[day].wakeTime,'07:15');
 assert.equal(engine.presentedSleep(day,engine.state.dayLogs[day]).status,'unavailable');
});
