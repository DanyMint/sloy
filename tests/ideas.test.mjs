import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ideaGroups,linkIdea,saveIdea} from '../dist/ideas.js';
import {ideasHTML} from '../dist/ideas-view.js';
import {seedState,validateBackup} from '../dist/model.js';

const draft=()=>({ideas:[],projects:[{id:'p',name:'Новый проект'}],tasks:[{id:'t',title:'Задача'}]});
test('ideas stay in Inbox until an existing task or project is linked',()=>{
 const state=draft();
 saveIdea(state,{id:'idea-a',title:'A',projectId:'p'},'2026-12-01T00:00:00Z');
 saveIdea(state,{id:'idea-b',title:'B'},'2026-12-02T00:00:00Z');
 assert.deepEqual(ideaGroups(state).inbox.map(entry=>entry.idea.id),['idea-b','idea-a']);
 assert.throws(()=>linkIdea(state,'idea-a','task','unknown'));
 linkIdea(state,'idea-a','task','t');
 linkIdea(state,'idea-b','project','p');
 assert.equal(ideaGroups(state).inbox.length,0);
 assert.deepEqual(ideaGroups(state).started.map(entry=>entry.target.kind),['project','task']);
 assert.throws(()=>linkIdea(state,'idea-a','project','p'));
 state.tasks.length=0;
 assert.equal(ideaGroups(state).inbox[0].idea.id,'idea-a');
});
test('idea UI uses live project names, safe text and collapsed started group',()=>{
 const state=draft();
 saveIdea(state,{id:'i',title:'<idea>',description:'<img src=x>',projectId:'p'});
 linkIdea(state,'i','task','t');
 const html=ideasHTML(state);
 assert.match(html,/<details class="ideas-started" data-collapse-key="ideas-started">/);
 assert.match(html,/<h1>Идеи<\/h1>/);
 assert.match(html,/<li class="idea-row">/);
 assert.match(html,/<details class="idea-menu">/);
 assert.doesNotMatch(html,/<article|idea-card/);
 assert.match(html,/Новый проект/);
 assert.match(html,/&lt;idea&gt;/);
 assert.doesNotMatch(html,/<img src=x>/);
 assert.match(html,/Задача: Задача/);
});
test('old browser backups have empty Ideas and malformed restored ideas are rejected',()=>{
 const state=seedState();
 delete state.ideas;
 assert.deepEqual(validateBackup(state).ideas,[]);
 state.ideas=[{id:'i',title:'Idea',description:'',createdAt:'',target:{kind:'area',id:'a'}}];
 assert.throws(()=>validateBackup(state),/Некорректная идея/);
});

test('idea destinations are explicit, optional, and mutually exclusive',()=>{
 const state={...draft(),areas:[{id:'a',name:'Дом <личное>'}]};
 const save=destination=>saveIdea(state,{id:'i',title:'Idea',...destination});
 assert.equal(save({areaId:'a'}).areaId,'a');
 assert.equal(save({}).projectId,null);
 assert.equal(save({}).areaId,'a');
 assert.match(ideasHTML(state),/Дом &lt;личное&gt;/);
 assert.throws(()=>save({areaId:'missing'}),/Зона больше не доступна/);
 assert.throws(()=>save({areaId:123}),/Зона больше не доступна/);
 state.areas.length=0;
 assert.equal(save({areaId:'a'}).areaId,'a');
 assert.equal(save({projectId:'p'}).projectId,'p');
 assert.equal(Object.hasOwn(state.ideas[0],'areaId'),false);
 assert.equal(save({}).projectId,'p');
 assert.equal(save({projectId:null,areaId:null}).projectId,null);
 state.areas=[{id:'a',name:'Дом'}];
 save({projectId:'p'});
 assert.equal(save({areaId:'a'}).projectId,null);
});

test('browser backups accept old and standalone-zone ideas but reject conflicting destinations',()=>{
 const state=seedState(), idea={id:'i',title:'Idea',description:'',projectId:null,createdAt:'',target:null};
 state.ideas=[idea];
 assert.deepEqual(validateBackup(state).ideas,[idea]);
 state.ideas=[{...idea,areaId:'a'}];
 assert.equal(validateBackup(state).ideas[0].areaId,'a');
 state.ideas=[{...idea,areaId:'a',projectId:'p'}];
 assert.throws(()=>validateBackup(state),/Некорректная идея/);
});
