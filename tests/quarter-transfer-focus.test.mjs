import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quarterTransferFocusId} from '../dist/journal-pages.js';

test('quarter transfers keep the next surviving control in the source pane',()=>{
 assert.equal(quarterTransferFocusId(['before','transfer','blocked','after'],'transfer',['before','after']),'after');
});

test('quarter transfers fall back to the nearest previous control when there is no successor',()=>{
 assert.equal(quarterTransferFocusId(['first','previous','blocked','transfer'],'transfer',['first','previous']),'previous');
});

test('quarter transfers handle newly available controls and fall back to the list when empty',()=>{
 assert.equal(quarterTransferFocusId(['transfer'],'transfer',['unblocked']),'unblocked');
 assert.equal(quarterTransferFocusId(['transfer'],'transfer',[]),null);
});
