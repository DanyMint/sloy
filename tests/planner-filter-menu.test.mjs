import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dismissPlannerMenu} from '../dist/select-menu.js';

function menu(id){
 let focused=false;
 return {id,open:true,querySelector:()=>({focus(){focused=true;}}),focused:()=>focused};
}

test('dismissal never collapses the always-visible day filter',()=>{
 const filter=menu('task-filter-menu');
 assert.equal(dismissPlannerMenu(filter,'day',{restoreFocus:true}),false);
 assert.equal(dismissPlannerMenu(filter,'day'),false);
 assert.equal(filter.open,true);
 assert.equal(filter.focused(),false);
});

test('dismissal closes the weekly filter or project menu and restores focus on Escape',()=>{
 for(const id of ['task-filter-menu','']){
  const popup=menu(id);
  assert.equal(dismissPlannerMenu(popup,'week',{restoreFocus:true}),true);
  assert.equal(popup.open,false);
  assert.equal(popup.focused(),true);
  assert.equal(dismissPlannerMenu(popup,'week',{restoreFocus:true}),false);
 }
});
