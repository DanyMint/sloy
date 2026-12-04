import {test} from 'node:test';
import assert from 'node:assert/strict';
import {maskQuickLinks,materialLinks,resolveQuickLinks} from '../dist/task-materials.js';
import {parseQuickTask} from '../dist/quick-task.js';

test('quick input keeps date tokens separate from URL text and copies each URL once',async()=>{
 const address='https://example.org/guide_(new)#steps';
 const {title,links,marker}=maskQuickLinks('Прочти ['+address+']('+address+') и '+address+'. @завтра');
 const parsed=parseQuickTask(title,[{id:'athena',name:'Athena'}],'2026-12-01');
 let lookups=0;
 const task=await resolveQuickLinks(parsed,links,marker,async()=>{lookups++;return 'Руководство';});
 assert.deepEqual(task,{title:'Прочти (Руководство) и (Руководство).',suggestOn:'2026-12-02',projectId:undefined,attachments:[address]});
 assert.equal(lookups,1);
});

test('offline quick entry keeps an attachment and supplies a title for URL-only tasks',async()=>{
 const {title,links,marker}=maskQuickLinks('https://example.org/report');
 const result=await resolveQuickLinks({title},links,marker,async()=> '');
 assert.equal(result.title,'example.org');
 assert.deepEqual(result.attachments,['https://example.org/report']);
 assert.equal(result.description,undefined);
});

test('description links include web URLs, wikilinks and relative Markdown files',()=>{
 const attachments=materialLinks('Текст [[Attachments/Бриф.pdf|Бриф]], [Таблица](../Docs/Таблица.pdf), https://example.org/report). [Не вложение](#раздел)');
 assert.deepEqual(attachments.map(({address,label,suffix})=>[address,label,suffix]),[
  ['Attachments/Бриф.pdf','Бриф',''],['../Docs/Таблица.pdf','Таблица',''],['https://example.org/report','',').']
 ]);
});

test('English aliases match the same dates as Russian commands',()=>{
 for(const name of ['сегодня','today','2day','TODAY'])assert.equal(parseQuickTask('Задача @'+name,[],'2026-12-01').suggestOn,'2026-12-01');
 for(const name of ['завтра','tomorrow','2morrow'])assert.equal(parseQuickTask('Задача @'+name,[],'2026-12-01').suggestOn,'2026-12-02');
});

test('task plan aliases target the current day or week independently of the recommendation date',()=>{
 for(const [names,flag] of [[['d','day','день'],'day'],[['w','week','неделя'],'week']]){
  for(const name of names){
   const parsed=parseQuickTask('Задача @2morrow @'+name,[],'2026-12-01');
   assert.deepEqual(parsed,{title:'Задача',suggestOn:'2026-12-02',projectId:undefined,[flag]:true});
  }
 }
 assert.deepEqual(parseQuickTask('Задача @d @w',[],'2026-12-01'),{title:'Задача',suggestOn:'',projectId:undefined,day:true,week:true});
 for(const token of ['q','quarter','квартал','y','year','год'])assert.throws(()=>parseQuickTask('Задача @'+token,[],'2026-12-01'),/для проектов/);
 assert.equal(parseQuickTask('Задача #Athena',[],'2026-12-01').title,'Задача #Athena');
});
