import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeState,projectPathDraft,saveProject} from '../dist/domain.js';
import {workspaceSearchKey,workspaceSearchResults} from '../dist/workspace-search.js';
import {scopeHTML} from '../dist/workspace-v2.js';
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

test('physical letter keys work in either layout and only shifted G goes to the end',()=>{
 assert.equal(vimKey(key('KeyJ','о')),'down');
 assert.equal(vimKey(key('KeyK','л')),'up');
 assert.equal(vimKey(key('KeyG','п')),'prefix');
 assert.equal(vimKey(key('KeyG','п'),true),'first');
 assert.equal(vimKey(key('KeyP','з'),true),'projects');
 assert.equal(vimKey(key('KeyP','з')),'plan');
 assert.equal(vimKey(key('KeyG','П',{shiftKey:true})),'last');
 assert.equal(vimKey(key('KeyJ','О',{shiftKey:true})),undefined);
});

test('punctuation and the Normal prefix follow physical codes in every layout',()=>{
 assert.equal(vimKey(key('Slash','?',{shiftKey:true})),'help');
 assert.equal(vimKey(key('Slash',',',{shiftKey:true})),'help');
 assert.equal(vimKey(key('Slash','.')),'search');
 assert.equal(vimKey(key('Digit7','?',{shiftKey:true})),undefined);
 assert.equal(vimKey(key('KeyE','у'),'space'),'explorer');
 assert.equal(vimKey(key('KeyE','у')),undefined);
 assert.equal(vimKey(key('Space',' ')),'select');
 for(const extra of [{isComposing:true},{keyCode:229},{defaultPrevented:true},{ctrlKey:true},{altKey:true},{metaKey:true}]){
  assert.equal(vimKey(key('KeyM','m',extra)),undefined);
 }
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
 assert.ok(vimPrefixCommands('g').some(([keys])=>keys==='g w'));
 assert.ok(!vimPrefixCommands('g').some(([keys])=>keys==='g g'));
 assert.deepEqual(vimPrefixCommands('g',true).at(-1),['g g','Первая строка']);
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
 assert.deepEqual(draft,{parent:undefined,parentName:'Parent',childName:'Child'});
 const parent=saveProject(state,{name:draft.parentName,areaId:'work'});
 assert.equal(projectPathDraft(state,'parent/Child','work').parent,parent);
 assert.throws(()=>projectPathDraft(state,'parent/Child',null),/другой зоне/);
 saveProject(state,{name:draft.childName,parentId:parent.id});
 assert.throws(()=>projectPathDraft(state,'Parent/child','work'),/уже существует/);
 assert.throws(()=>projectPathDraft(state,'Parent/Child/Nested','work'),/двух названий/);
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
