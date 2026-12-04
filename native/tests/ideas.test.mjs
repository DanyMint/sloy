import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeVault,encodeVault,parseNote} from '../codec.js';
import {ideaGroups,linkIdea,saveIdea} from '../../dist/ideas.js';

test('vault Ideas are individual Markdown notes with project and target properties',()=>{
 const project={path:'Projects/P.md',hash:'p1',text:'---\nsloy_type: project\nsloy_id: p\nname: Project\n---\n'};
 const unrelated={path:'Ideas/Ordinary.md',hash:'u1',text:'# Other note\n'};
 const decoded=decodeVault([project,unrelated]),state=decoded.state;
 saveIdea(state,{id:'idea-1',title:'Try it',description:'Prose\n\n# Keep my formatting\n',projectId:'p'});
 linkIdea(state,'idea-1','project','p');
 const write=encodeVault(state,decoded).writes.find(entry=>entry.path==='Ideas/idea-1.md');
 assert.ok(write);
 assert.equal(write.expectedHash,null);
 const note=parseNote(write);
 assert.equal(note.meta.project_id,'p');
 assert.equal(note.meta.target_kind,'project');
 assert.equal(note.meta.target_id,'p');
 assert.equal(note.body,state.ideas[0].description);
 const reloaded=decodeVault([project,unrelated,{...write,hash:'i1'}]);
 assert.equal(ideaGroups(reloaded.state).started[0].target.item.id,'p');
 assert.equal(reloaded.state.ideas.length,1);
 assert.equal(encodeVault(reloaded.state,reloaded).writes.some(entry=>entry.path.startsWith('Ideas/')),false);
 reloaded.state.ideas=[];
 assert.deepEqual(encodeVault(reloaded.state,reloaded).deletes,[{path:'Ideas/idea-1.md',expectedHash:'i1'}]);
});
test('editing a bound idea preserves unknown YAML and uses its current hash',()=>{
 const doc={path:'Ideas/Custom.md',hash:'i2',text:'---\nsloy_type: idea\nsloy_id: i\nname: Old\ncustom: keep # comment\n---\nLine\n'};
 const decoded=decodeVault([doc]);
 saveIdea(decoded.state,{id:'i',title:'New',description:decoded.state.ideas[0].description});
 const [write]=encodeVault(decoded.state,decoded).writes;
 assert.equal(write.path,doc.path);
 assert.equal(write.expectedHash,'i2');
 assert.match(write.text,/custom: keep # comment/);
 assert.equal(parseNote(write).body,'Line\n');
});

test('standalone zones roundtrip in idea notes and do not duplicate project relationships',()=>{
 const area={path:'Areas/Home.md',hash:'a1',text:'---\nsloy_type: area\nsloy_id: a\nname: Home\n---\n'};
 const project={path:'Projects/P.md',hash:'p1',text:'---\nsloy_type: project\nsloy_id: p\nname: Project\n---\n'};
 const decoded=decodeVault([area,project]);
 saveIdea(decoded.state,{id:'i',title:'Idea',description:'Line\n',areaId:'a'});
 const write=encodeVault(decoded.state,decoded).writes.find(entry=>entry.path==='Ideas/i.md');
 assert.equal(parseNote(write).meta.area_id,'a');
 assert.equal(parseNote(write).meta.project_id,undefined);

 const doc={...write,text:write.text.replace('area_id: a','area_id: a\ncustom: keep # comment'),hash:'i1'};
 const reloaded=decodeVault([area,project,doc]);
 assert.equal(reloaded.state.ideas[0].areaId,'a');
 assert.equal(encodeVault(reloaded.state,reloaded).writes.some(entry=>entry.path===doc.path),false);

 saveIdea(reloaded.state,{id:'i',title:'New',description:'Line\n',projectId:'p'});
 const updated=encodeVault(reloaded.state,reloaded).writes.find(entry=>entry.path===doc.path);
 assert.equal(parseNote(updated).meta.area_id,undefined);
 assert.equal(parseNote(updated).meta.project_id,'p');
 assert.match(updated.text,/custom: keep # comment/);
 assert.equal(parseNote(updated).body,'Line\n');
});
