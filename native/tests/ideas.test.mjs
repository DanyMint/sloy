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
