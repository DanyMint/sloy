import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manifestSettingsHTML,exportSavedVaultLayout} from '../vault-manifest-ui.js';

test('portable settings export is a standalone action, not a vault setup submission',async()=>{
 const html=manifestSettingsHTML();
 assert.match(html,/<button type="button"[^>]*data-native-manifest-export>Создать sloy\.json<\/button>/);
 assert.match(html,/data-native-manifest-status role="status"/);
 const calls=[];
 const result=await exportSavedVaultLayout(async(...args)=>calls.push(args),'/vault/current');
 assert.deepEqual(calls,[['vault_manifest_export',{vaultPath:'/vault/current'}]]);
 assert.match(result,/создан/);
});

test('a failed export never reports success',async()=>{
 const error=new Error('Имя sloy.json уже занято в корне.');
 await assert.rejects(exportSavedVaultLayout(async()=>{throw error;},'/vault/current'),error);
});
