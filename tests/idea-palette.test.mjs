import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ideaDestinationFields,ideaDestinationToken,ideaDestinationValue,ideaDestinations,ideaPaletteHTML,matchIdeaDestinations} from '../dist/idea-palette.js';

test('the same + token can search zone or project names without parsing literal pluses',()=>{
 const value='Идея для команды +Работа с текстом';
 const token=ideaDestinationToken(value);
 assert.deepEqual(token,{index:'Идея для команды'.length,query:'Работа с текстом'});
 assert.equal(value.slice(0,token.index),'Идея для команды');
 assert.deepEqual(ideaDestinationToken('Шаблон +'),{index:6,query:''});
 for(const title of ['C++','Переход A + B','2+2','Задача @понедельник'])assert.equal(ideaDestinationToken(title),null);
});

test('idea candidates show full ancestry, distinguish duplicate names, and exclude completed projects',()=>{
 const state={areas:[{id:'a',name:'Работа'},{id:'b',name:'Личное'}],projects:[
  {id:'p',name:'Дом',areaId:'a'},
  {id:'q',name:'Дом',areaId:'b'},
  {id:'s',name:'Подпроект',parentId:'p'},
  {id:'old',name:'Дом',areaId:'a',completedAt:'2026-12-04'}
 ]};
 const results=ideaDestinations(state);
 const home=matchIdeaDestinations(results,'Дом');
 assert.deepEqual(new Set(home.slice(0,2).map(x=>x.path)),new Set(['Работа › Дом','Личное › Дом']));
 assert.equal(home[2].path,'Работа › Дом › Подпроект');
 assert.ok(!home.some(x=>x.id==='old'));
 assert.ok(matchIdeaDestinations(results,'раб').some(x=>x.kind==='area'&&x.id==='a'));
 assert.deepEqual(ideaDestinationFields(ideaDestinationValue(results.find(x=>x.id==='a'))),{projectId:null,areaId:'a'});
 assert.deepEqual(ideaDestinationFields(ideaDestinationValue(results.find(x=>x.id==='q'))),{projectId:'q',areaId:null});
 assert.deepEqual(ideaDestinationFields(''),{projectId:null,areaId:null});
});

test('the capture form starts compact, with optional description and assignment',()=>{
 const form=ideaPaletteHTML();
 assert.match(form,/data-idea-palette/);
 assert.match(form,/<input[^>]*name="title"[^>]*required autofocus/);
 assert.match(form,/<textarea[^>]*name="description"[^>]*hidden/);
 assert.match(form,/<input type="hidden" name="destination">/);
 assert.match(form,/aria-keyshortcuts="Control\+Enter"/);
});
