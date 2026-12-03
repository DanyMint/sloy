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
