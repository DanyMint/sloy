import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseSetupMode,setupFieldsHTML} from '../vault-setup.js';
import {defaults} from '../codec.js';
test('the setup form can create a structure only for a verified empty vault',()=>{
 assert.equal(chooseSetupMode({source:'empty',manifestStatus:'missing'}),'initialize');
 assert.equal(chooseSetupMode({source:'review',manifestStatus:'unknown'},true),'local');
 assert.equal(chooseSetupMode({source:'review',manifestStatus:'invalid'},true),'local');
 assert.equal(chooseSetupMode({source:'review',manifestStatus:'unreadable'},true),'local');
 assert.equal(chooseSetupMode({source:'manifest',manifestStatus:'valid'},true),'local');
 assert.equal(chooseSetupMode({source:'legacy',manifestStatus:'missing'}),'local');
 assert.equal(chooseSetupMode({source:'legacy',manifestStatus:'missing'},true),'saveManifest');
});
test('the rule editor preserves allowed fields and escapes notes-derived filenames',()=>{
 const html=setupFieldsHTML({...defaults,areas:'Area"><img src=x>',knowledgeMode:'properties',knowledgeTypeProperty:'mood'});
 assert.match(html,/Area&quot;&gt;&lt;img src=x&gt;/);
 assert.doesNotMatch(html,/<img src=x>/);
 assert.match(html,/name="knowledgeTypeProperty" value="mood"/);
 assert.match(html,/name="createdProperty"[^>]*value="created"/);
});
