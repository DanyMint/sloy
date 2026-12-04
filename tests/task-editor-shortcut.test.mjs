import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleTaskEditorSaveShortcut} from '../dist/task-editor.js';

function attempt({panel='main',copying=false,saving=false,disabled=false,link=false,...keys}={}){
 const submit={},submitted=[];
 const form={
  dataset:{editorPanel:panel,copyingAttachment:copying?'true':undefined,savingTask:saving?'true':undefined},
  querySelector:()=>disabled?null:submit,
  requestSubmit:button=>submitted.push(button)
 };
 const event={
  ctrlKey:true,key:'Enter',target:{closest:selector=>link&&selector==='#task-link-editor'},
  preventDefault(){this.defaultPrevented=true;},...keys
 };
 handleTaskEditorSaveShortcut(form,event);
 if(submitted.length)assert.deepEqual(submitted,[submit]);
 return {prevented:!!event.defaultPrevented,submitted:submitted.length};
}

test('Ctrl+Enter requests the real form submission',()=>{
 assert.deepEqual(attempt(),{prevented:true,submitted:1});
});

test('other keystrokes, nested editor panels and attachment drafts retain their own behavior',()=>{
 for(const keys of [
  {ctrlKey:false},{altKey:true},{shiftKey:true},{metaKey:true},{key:'Tab'},{isComposing:true},{link:true},
  ...['parent','status','repeat','actions','file'].map(panel=>({panel}))
 ])assert.deepEqual(attempt(keys),{prevented:false,submitted:0});
});

test('repeated or busy Ctrl+Enter does not submit twice or while save is unavailable',()=>{
 for(const state of [{repeat:true},{copying:true},{saving:true},{disabled:true},{defaultPrevented:true}]){
  assert.deepEqual(attempt(state),{prevented:true,submitted:0});
 }
});
