import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyMcpTool} from '../mcp-actions.js';
import {decodeVault,encodeVault,emptyState} from '../codec.js';

test('MCP supports read-only access by default and delegates allowed changes to vault encoding',()=>{
 const base=decodeVault([]),state=base.state;
 assert.deepEqual(applyMcpTool(state,'list_ideas',{}),{items:[]});
 assert.throws(()=>applyMcpTool(state,'create_idea',{title:'MCP idea'}),/disabled/);
 assert.equal(state.ideas.length,0);
 const idea=applyMcpTool(state,'create_idea',{title:'MCP idea',description:'private body'},{allowCreate:true});
 const task=applyMcpTool(state,'create_task',{title:'MCP task'},{allowCreate:true});
 const diff=encodeVault(state,base);
 assert.match(diff.writes.find(w=>w.path===`Ideas/${idea.id}.md`).text,/private body/);
 assert.ok(diff.writes.some(w=>w.path.startsWith('Tasks/')&&w.text.includes(task.id)));
 const results=applyMcpTool(state,'search_sloy',{query:'MCP',limit:5});
 assert.equal(results.items.length,2);
 assert.ok(!JSON.stringify(results).includes('private body'));
});
test('MCP creation validates destinations and never exposes destructive actions',()=>{
 const state=emptyState();
 assert.throws(()=>applyMcpTool(state,'create_task',{title:'Task',projectId:'missing'},{allowCreate:true}),/not available/);
 assert.throws(()=>applyMcpTool(state,'delete_idea',{},{allowCreate:true}),/Unknown/);
 assert.throws(()=>applyMcpTool(state,'search_sloy',{query:'',limit:200}),/between/);
});
test('MCP creates zone, project, tasks and schedule with independent opt-in permissions',()=>{
 const base=decodeVault([]),state=base.state;
 const task={allowCreate:true},structure={allowCreateStructure:true};
 assert.throws(()=>applyMcpTool(state,'create_area',{title:'QA area'},task),/disabled/);
 const area=applyMcpTool(state,'create_area',{title:'QA area'},structure);
 const project=applyMcpTool(state,'create_project',{title:'QA project',areaId:area.id},structure);
 const subproject=applyMcpTool(state,'create_project',{title:'Child project',parentProjectId:project.id},structure);
 assert.equal(subproject.areaId,area.id);
 assert.throws(()=>applyMcpTool(state,'create_task',{title:'QA task',projectId:project.id},structure),/disabled/);
 const parent=applyMcpTool(state,'create_task',{title:'QA parent',projectId:project.id},task);
 const child=applyMcpTool(state,'create_task',{title:'QA child',parentTaskId:parent.id},task);
 const monday=applyMcpTool(state,'create_task',{title:'QA Monday',due:'2026-12-07',recurrence:'weekly'},task);
 const weekdays=applyMcpTool(state,'create_task',{title:'QA weekdays',areaId:area.id,due:'2026-12-04',recurrence:'weekdays'},task);
 assert.equal(child.projectId,project.id);
 assert.equal(child.areaId,area.id);
 const reloaded=decodeVault(encodeVault(state,base).writes).state;
 assert.equal(reloaded.areas.find(a=>a.id===area.id).name,'QA area');
 assert.equal(reloaded.projects.find(p=>p.id===subproject.id).parentId,project.id);
 assert.equal(reloaded.tasks.find(t=>t.id===child.id).parentTaskId,parent.id);
 assert.equal(reloaded.tasks.find(t=>t.id===monday.id).recurrence,'weekly');
 assert.equal(reloaded.tasks.find(t=>t.id===monday.id).due,'2026-12-07');
 assert.equal(reloaded.tasks.find(t=>t.id===weekdays.id).recurrence,'weekdays');
 assert.equal(reloaded.tasks.find(t=>t.id===weekdays.id).areaId,area.id);
});
test('MCP rejects ambiguous destinations and invalid repeats before inserting tasks',()=>{
 const state=emptyState();
 const create=args=>applyMcpTool(state,'create_task',{title:'QA task',...args},{allowCreate:true});
 assert.throws(()=>create({areaId:'x',projectId:'y'}),/one destination/);
 assert.throws(()=>create({parentTaskId:'missing'}),/not available/);
 assert.throws(()=>create({due:'2026-02-30'}),/real due date/);
 assert.throws(()=>create({recurrence:'weekly'}),/first due date/);
 assert.throws(()=>create({due:'2026-12-05',recurrence:'weekdays'}),/weekday/);
 assert.equal(state.tasks.length,0);
});
