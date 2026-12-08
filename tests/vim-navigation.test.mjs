import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeState,projectPathDraft,saveProject} from '../dist/domain.js';
import {workspaceSearchKey,workspaceSearchResults} from '../dist/workspace-search.js';
import {scopeHTML} from '../dist/workspace-v2.js';
import {journalBlockTarget,journalNavigationTarget} from '../dist/journal-navigation.js';
import {initVimProjectTree} from '../dist/vim-project-tree.js';
import {rangeSelection,readVimHelpButton,recoverActiveId,saveVimHelpButton,vimHelpHTML,vimKey,vimMenuKey,vimPrefixCommands,vimTaskTargets} from '../dist/vim-navigation.js';

const key=(code,key,extra={})=>({code,key,...extra});

test('the sidebar help button defaults to visible independently of the old Vim preference',t=>{
 const storage=new Map([['sloy-vim-navigation','off']]);
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 t.after(()=>{
  if(previous)Object.defineProperty(globalThis,'localStorage',previous);
  else Reflect.deleteProperty(globalThis,'localStorage');
 });
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key=>storage.get(key)??null,
  setItem:(key,value)=>storage.set(key,value)
 }});
 assert.equal(readVimHelpButton(),true);
 assert.equal(saveVimHelpButton(false),true);
 assert.equal(readVimHelpButton(),false);
 assert.equal(saveVimHelpButton(true),true);
 assert.equal(readVimHelpButton(),true);
});

test('physical letter keys work in either layout while Shift selects a distinct command',()=>{
 assert.equal(vimKey(key('KeyJ','о')),'down');
 assert.equal(vimKey(key('KeyK','л')),'up');
 assert.equal(vimKey(key('KeyG','п')),'prefix');
 assert.equal(vimKey(key('KeyG','п'),true),'first');
 assert.equal(vimKey(key('KeyP','з'),true),'projects');
 assert.equal(vimKey(key('KeyP','з')),'plan');
 assert.equal(vimKey(key('KeyF','а')),'toggle-focus');
 assert.equal(vimKey(key('KeyF','А',{shiftKey:true})),undefined);
 assert.equal(vimKey(key('KeyF','а',{ctrlKey:true})),undefined);
 assert.equal(vimKey(key('KeyF','а'),'g'),undefined);
 assert.equal(vimKey(key('KeyG','П',{shiftKey:true})),'last');
 assert.equal(vimKey(key('KeyJ','О',{shiftKey:true})),'journal-finer');
 assert.equal(vimKey(key('KeyK','Л',{shiftKey:true})),'journal-broader');
 assert.equal(vimKey(key('KeyH','Р',{shiftKey:true})),'journal-prev');
 assert.equal(vimKey(key('KeyL','Д',{shiftKey:true})),'journal-next');
 assert.equal(vimKey(key('KeyJ','О',{shiftKey:true}),'g'),undefined);
});

test('physical i is reserved for quick idea capture without modifiers or a prefix',()=>{
 assert.equal(vimKey(key('KeyI','i')),'add-idea');
 assert.equal(vimKey(key('KeyI','ш')),'add-idea');
 for(const modifier of ['shiftKey','ctrlKey','altKey','metaKey','isComposing']){
  assert.equal(vimKey(key('KeyI','i',{[modifier]:true})),undefined);
 }
 for(const prefix of ['g','space','z','window'])assert.equal(vimKey(key('KeyI','i'),prefix),undefined);
 assert.match(vimHelpHTML(),/Везде<\/h3>.*<kbd>i<\/kbd>.*Записать идею/);
});

test('punctuation and the Normal prefix follow physical codes in every layout',()=>{
 assert.equal(vimKey(key('Slash','?',{shiftKey:true})),'help');
 assert.equal(vimKey(key('Slash',',',{shiftKey:true})),'help');
 assert.equal(vimKey(key('Slash','.')),'search');
 assert.equal(vimKey(key('Digit7','?',{shiftKey:true})),undefined);
 assert.equal(vimKey(key('KeyE','у'),'space'),'explorer');
 assert.equal(vimKey(key('KeyE','у')),undefined);
 assert.equal(vimKey(key('KeyJ','о'),'space'),undefined);
 assert.equal(vimKey(key('KeyK','л'),'space'),undefined);
 assert.equal(vimKey(key('Space',' ')),'select');
 for(const extra of [{isComposing:true},{keyCode:229},{defaultPrevented:true},{ctrlKey:true},{altKey:true},{metaKey:true}]){
  assert.equal(vimKey(key('KeyM','m',extra)),undefined);
 }
});

test('Ctrl+w starts a Journal panel prefix and supports released or held Ctrl without stealing Space',()=>{
 assert.equal(vimKey(key('KeyW','ц',{ctrlKey:true})),'journal-window-prefix');
 for(const [code,letter,direction] of [['KeyH','р','left'],['KeyJ','о','down'],['KeyK','л','up'],['KeyL','д','right']]){
  for(const ctrlKey of [false,true])assert.equal(vimKey(key(code,letter,{ctrlKey}),'window'),'journal-block-'+direction);
 }
 assert.equal(vimKey(key('Escape','Escape'),'window'),'escape');
 assert.equal(vimKey(key('Space',' ')),'select');
 assert.equal(vimKey(key('KeyJ','о',{altKey:true})),undefined);
 assert.equal(vimKey(key('KeyW','W',{ctrlKey:true,shiftKey:true})),undefined);
 assert.equal(vimKey(key('KeyW','w',{ctrlKey:true,altKey:true})),undefined);
 assert.equal(vimKey(key('KeyX','x'),'window'),undefined);
 assert.deepEqual(vimPrefixCommands('window').map(([keys])=>keys),['Ctrl+w h','Ctrl+w j','Ctrl+w k','Ctrl+w l']);
 assert.match(vimHelpHTML(),/<kbd>Ctrl\+w<\/kbd> <kbd>j<\/kbd>/);
});

test('za toggles branches using physical keys without remapping h, l or a',()=>{
 assert.equal(vimKey(key('KeyZ','я')),'branch-prefix');
 assert.equal(vimKey(key('KeyA','ф'),'z'),'branch');
 assert.equal(vimKey(key('KeyA','ф')),'add');
 assert.equal(vimKey(key('KeyH','р')),'left');
 assert.equal(vimKey(key('KeyL','д')),'right');
 assert.equal(vimKey(key('Escape','Escape'),'z'),'escape');
 assert.equal(vimKey(key('KeyL','д'),'z'),undefined);
 assert.equal(vimKey(key('KeyA','ф',{shiftKey:true}),'z'),undefined);
 assert.equal(vimKey(key('KeyZ','z',{ctrlKey:true})),undefined);
 assert.deepEqual(vimPrefixCommands('z'),[['z a','Свернуть или развернуть ветвь']]);
 assert.equal(vimMenuKey('branch'),'z a');
 assert.equal((vimHelpHTML().match(/<kbd>z<\/kbd> <kbd>a<\/kbd>/g)||[]).length,2);
});

test('tree branch toggles keep focus and never replace opening or parent navigation',t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'document');
 t.after(()=>{
  if(old)Object.defineProperty(globalThis,'document',old);
  else Reflect.deleteProperty(globalThis,'document');
 });
 Object.defineProperty(globalThis,'document',{configurable:true,value:{addEventListener(){}}});
 let focused,expanded=true,opened,child;
 const tree={id:'sidebar-tree',querySelectorAll:()=>expanded?[area,child]:[area],getClientRects:()=>[{}],closest:()=>null};
 const row=(key,hasChildren)=>({
  dataset:{key},getClientRects:()=>[{}],focus(){focused=key;},scrollIntoView(){},click(){opened=key;},
  parentElement:{querySelector:()=>hasChildren?{}:null},
  closest(selector){
   if(selector==='[inert]')return null;
   if(selector==='[data-tree-open]')return this;
   if(selector==='li')return {parentElement:{closest:()=>hasChildren?null:{querySelector:()=>area}}};
   return tree;
  }
 });
 const area=row('area:a',true);
 child=row('project:p',false);
 const explorer=initVimProjectTree({toggle:key=>{assert.equal(key,'area:a');expanded=!expanded;},create:()=>true});
 assert.equal(explorer.run('left',area),false);
 assert.equal(expanded,true);
 assert.equal(explorer.run('left',child),true);
 assert.equal(focused,'area:a');
 assert.equal(explorer.run('right',area),true);
 assert.equal(opened,'area:a');
 assert.equal(expanded,true);
 assert.equal(explorer.run('open',child),true);
 assert.equal(opened,'project:p');
 assert.equal(explorer.run('branch',child),false);
 assert.equal(explorer.run('branch',area),true);
 assert.equal(expanded,false);
 assert.equal(focused,'area:a');
 assert.equal(explorer.run('branch',area),true);
 assert.equal(expanded,true);
});

test('the prefix hint shows only available shortcuts and keeps their key sequences',()=>{
 assert.deepEqual(vimPrefixCommands('space'),[['Space e','Дерево проектов']]);
 for(const [letter,code,period] of [['в','KeyD','day'],['ц','KeyW','week'],['й','KeyQ','quarter'],['н','KeyY','year']]){
  assert.equal(vimKey(key(code,letter),'g'),period);
  assert.ok(vimPrefixCommands('g').some(([keys])=>keys==='g '+code.at(-1).toLowerCase()));
 }
 assert.ok(!vimPrefixCommands('g').some(([keys])=>keys==='g g'));
 assert.deepEqual(vimPrefixCommands('g',true).at(-1),['g g','Первая строка']);
});

test('Journal shifts dates without losing weekday or exceeding month length; zoom keeps the anchor',()=>{
 assert.deepEqual(journalNavigationTarget('day','2026-12-31','journal-next'),{type:'day',anchor:'2027-01-01'});
 assert.deepEqual(journalNavigationTarget('week','2026-12-04','journal-prev'),{type:'week',anchor:'2026-11-27'});
 assert.deepEqual(journalNavigationTarget('quarter','2026-12-31','journal-prev'),{type:'quarter',anchor:'2026-09-30'});
 assert.deepEqual(journalNavigationTarget('year','2024-02-29','journal-next'),{type:'year',anchor:'2025-02-28'});
 assert.deepEqual(journalNavigationTarget('week','2026-12-04','journal-broader'),{type:'quarter',anchor:'2026-12-04'});
 assert.deepEqual(journalNavigationTarget('week','2026-12-04','journal-finer'),{type:'day',anchor:'2026-12-04'});
 assert.equal(journalNavigationTarget('day','2026-12-04','journal-finer'),null);
 assert.equal(journalNavigationTarget('year','2026-12-04','journal-broader'),null);
});

test('Journal block navigation follows the layout and remembers the column below the calendar',()=>{
 const block=(id,left,top,right,bottom)=>({id,left,top,right,bottom});
 const calendar=block('calendar',0,0,200,30),source=block('source',0,40,95,200),focus=block('focus',105,40,200,240),blocks=[calendar,source,focus];
 assert.equal(journalBlockTarget(blocks,undefined,'down'),'calendar');
 assert.equal(journalBlockTarget(blocks,'source','right'),'focus');
 assert.equal(journalBlockTarget(blocks,'focus','left'),'source');
 assert.equal(journalBlockTarget(blocks,'source','up'),'calendar');
 assert.equal(journalBlockTarget(blocks,'focus','up'),'calendar');
 assert.equal(journalBlockTarget(blocks,'calendar','down','focus'),'focus');
 assert.equal(journalBlockTarget(blocks,'calendar','right'),undefined);
 assert.equal(journalBlockTarget(blocks,'source','down'),undefined);
 assert.equal(journalBlockTarget(blocks,'calendar','up'),undefined);
 assert.equal(journalBlockTarget([],undefined,'down'),undefined);
 const stacked=[calendar,block('source',0,40,200,180),block('focus',0,190,200,400)];
 assert.equal(journalBlockTarget(stacked,'source','down'),'focus');
 assert.equal(journalBlockTarget(stacked,'focus','up'),'source');
 assert.equal(journalBlockTarget(stacked,'source','right'),undefined);
});

test('all Journal day sections are reachable independently in wide and stacked layouts',()=>{
 const block=(id,left,top,right,bottom)=>({id,left,top,right,bottom});
 const path=block('path',0,0,75,28),calendar=block('calendar',0,40,200,110);
 const overdue=block('overdue',0,125,200,185),source=block('source',0,200,95,400),focus=block('focus',105,200,200,400);
 const review=block('review',0,420,200,540),metrics=block('metrics',0,560,200,700);
 const wide=[path,calendar,overdue,source,focus,review,metrics];
 for(const [from,direction,to,preferred] of [
  ['path','down','calendar'],['calendar','up','path'],['calendar','down','overdue','focus'],
  ['overdue','down','focus','focus'],['focus','left','source'],['source','up','overdue'],
  ['focus','down','review'],['source','down','review'],['review','up','source','source'],
  ['review','down','metrics'],['metrics','up','review'],['metrics','down',undefined],
 ]){
  assert.equal(journalBlockTarget(wide,from,direction,preferred),to,from+' '+direction);
 }
 const stacked=[path,calendar,overdue,block('source',0,200,200,292),block('focus',0,305,200,400),review,metrics];
 for(let i=0;i<stacked.length-1;i++){
  assert.equal(journalBlockTarget(stacked,stacked[i].id,'down'),stacked[i+1].id);
  assert.equal(journalBlockTarget(stacked,stacked[i+1].id,'up'),stacked[i].id);
 }
});

test('the Journal summary and chart share one keyboard destination',()=>{
 const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
 const start=html.indexOf('id="journal-statistics"'),end=html.indexOf('id="year-statistics"',start);
 const summary=html.slice(start,end);
 assert.match(summary,/^id="journal-statistics"[^>]*data-journal-vim-block="metrics"/);
 assert.match(summary,/id="metrics"/);
 assert.match(summary,/id="period-chart"/);
 assert.equal(summary.match(/data-journal-vim-block/g)?.length,1);
 assert.equal(summary.match(/tabindex/g)?.length,1);
});

test('active ID is kept on reorder and recovered next, then previous, when removed',()=>{
 const old=['a','b','c','d'];
 assert.equal(recoverActiveId(old,['d','b','c'],'b'),'b');
 assert.equal(recoverActiveId(old,['a','d'],'b'),'d');
 assert.equal(recoverActiveId(old,['a'],'b'),'a');
 assert.equal(recoverActiveId(old,['new'],'b'),'new');
 assert.equal(recoverActiveId(old,[],'b'),undefined);
});

test('range contracts toward its anchor in visible order and preserves outside choices',()=>{
 const order=['a','b','c','e'],base=new Set(['outside','a']);
 assert.deepEqual([...rangeSelection(order,'b','e',base)],['outside','a','b','c','e']);
 assert.deepEqual([...rangeSelection(order,'b','c',base)],['outside','a','b','c']);
 assert.deepEqual([...rangeSelection(order,'b','a',base)],['outside','a','b']);
 assert.deepEqual([...base],['outside','a']);
});

test('Vim group commands retain selection outside the cursor and row commands ignore it',()=>{
 const selection=new Set(['first','third','fifth']);
 for(const command of ['move','plan','complete']){
  assert.deepEqual(vimTaskTargets(command,'sixth',selection),{ids:['first','third','fifth'],usesSelection:true});
  assert.deepEqual(vimTaskTargets(command,'sixth',new Set()),{ids:['sixth'],usesSelection:false});
 }
 for(const command of ['open','subtask']){
  assert.deepEqual(vimTaskTargets(command,'sixth',selection),{ids:['sixth'],usesSelection:false});
 }
 assert.deepEqual(vimTaskTargets('complete','sixth',new Set(['first'])),{ids:['first'],usesSelection:true});
});

test('only opt-in lists have a search and selection status and menu hints use the same bindings',()=>{
 const state=normalizeState({version:1,areas:[],projects:[{id:'test',name:'Test',description:''}],tasks:[],plans:{}});
 const context={page:'projects',entityId:'test'};
 assert.doesNotMatch(scopeHTML(state,context),/data-vim-list/);
 assert.doesNotMatch(scopeHTML(state,{...context,vim:true,layout:'kanban'}),/data-vim-list/);
 const list=scopeHTML(state,{...context,vim:true});
 assert.match(list,/data-vim-list/);
 assert.doesNotMatch(list,/type="search"/);
 assert.match(list,/data-vim-count role="status"/);
 for(const [command,key] of [['move','m'],['plan','p'],['toggle-done','x'],['subtask','o']]){
  assert.equal(vimMenuKey(command),key);
  assert.match(vimHelpHTML(true),new RegExp('<kbd>'+key+'</kbd>'));
 }
 assert.match(vimHelpHTML(),/<kbd>Space<\/kbd> <kbd>e<\/kbd>/);
 assert.match(vimHelpHTML(),/Дерево проектов/);
 assert.match(vimHelpHTML(),/vim-help-ideas.*Создать идею/);
});

test('a project path resolves an existing root within the selected area',()=>{
 const state=normalizeState({version:1,areas:[{id:'work',name:'Work',description:''}],projects:[],tasks:[],plans:{}});
 const draft=projectPathDraft(state,' Parent / Child ','work');
 assert.deepEqual(draft,{parent:null,missingParents:['Parent'],childName:'Child'});
 const parent=saveProject(state,{name:draft.missingParents[0],areaId:'work'});
 assert.equal(projectPathDraft(state,'parent/Child','work').parent,parent);
 assert.throws(()=>projectPathDraft(state,'parent/Child',null),/другой зоне/);
 const child=saveProject(state,{name:draft.childName,parentId:parent.id});
 assert.throws(()=>projectPathDraft(state,'Parent/child','work'),/уже существует/);
 assert.deepEqual(projectPathDraft(state,'Parent/Child/Nested/Leaf','work'),{parent:child,missingParents:['Nested'],childName:'Leaf'});
 assert.throws(()=>projectPathDraft(state,'Parent//Leaf','work'),/путь через/);
});


test('workspace search finds projects, areas and tasks by title or hierarchy',()=>{
 const state=normalizeState({version:1,areas:[{id:'zone',name:'Дизайн'}],projects:[
  {id:'root',name:'Редизайн',areaId:'zone'},{id:'child',name:'Панели',parentId:'root',areaId:'zone'}
 ],tasks:[{id:'item',title:'Окно поиска',projectId:'child'}],plans:{}});
 assert.deepEqual(workspaceSearchResults(state,'ДИЗАЙН').map(item=>item.id).sort(),['child','item','root','zone']);
 assert.deepEqual(workspaceSearchResults(state,'окно панели').map(item=>item.id),['item']);
 assert.equal(workspaceSearchResults(state,'панели')[0].kind,'project');
});


test('search result shortcuts use physical keys only after leaving the query',()=>{
 for(const [code,value,action] of [['KeyJ','о','down'],['KeyK','л','up'],['KeyL','д','open'],['Slash','.','edit']]){
  assert.equal(workspaceSearchKey(key(code,value),true),action);
  assert.equal(workspaceSearchKey(key(code,value),false),undefined);
  assert.equal(workspaceSearchKey(key(code,value,{isComposing:true}),true),undefined);
 }
 assert.equal(workspaceSearchKey(key('ArrowDown','ArrowDown'),false),'down');
 assert.equal(workspaceSearchKey(key('Enter','Enter'),false),'open');
 assert.equal(workspaceSearchKey(key('Escape','Escape'),true),'close');
});
