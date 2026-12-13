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
