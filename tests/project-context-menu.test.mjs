import test from 'node:test';
import assert from 'node:assert/strict';
import {projectMenuActions} from '../dist/project-context-menu.js';
import {sidebarTreeHTML} from '../dist/workspace-v2.js';

function fixture(){
 return {areas:[{id:'area',name:'Зона'}],projects:[
  {id:'parent',name:'Главный "тест"',areaId:'area'},
  {id:'child',name:'Подпроект',parentId:'parent'},
  {id:'done',name:'Готовый',completedAt:'2026-12-01'},
  {id:'inherited',name:'Часть готового',parentId:'done'},
  {id:'archived',name:'Архивный',archived:true},
  {id:'archived-child',name:'Часть архивного',parentId:'archived'}
 ]};
}

test('project menu offers only actions valid for the project lifecycle',()=>{
 const state=fixture(),actions=id=>projectMenuActions(state,id).map(command=>command.action);
 for(const id of ['parent','child']){
  assert.deepEqual(actions(id),['edit-project','sidebar-project-add-task','complete-project','archive-project','delete-project']);
 }
 assert.deepEqual(actions('done'),['reopen-project','archive-project','delete-project']);
 assert.deepEqual(actions('inherited'),['archive-project','delete-project']);
 for(const id of ['missing','area','__inbox','archived','archived-child'])assert.deepEqual(actions(id),[]);
});

test('only visible workspace project rows get menu controls when the sidebar opts in',()=>{
 const state=fixture(),context={page:'projects',entityId:'parent',expanded:{'project:parent':true}};
 const html=sidebarTreeHTML(state,{...context,projectMenu:true});
 assert.equal((html.match(/data-project-menu-trigger/g)||[]).length,4);
 assert.equal((html.match(/aria-keyshortcuts="Shift\+F10"/g)||[]).length,4);
 assert.match(html,/aria-haspopup="menu" aria-expanded="false" aria-label="Действия проекта: Главный &quot;тест&quot;"/);
 assert.doesNotMatch(html,/Действия проекта: (Зона|Inbox|Архивный)/);
 assert.doesNotMatch(sidebarTreeHTML(state,context),/data-project-menu-trigger|aria-keyshortcuts="Shift\+F10"/);
});
