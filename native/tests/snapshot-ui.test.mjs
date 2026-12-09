import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {showSnapshotPreview,snapshotSettingsHTML} from '../snapshot-ui.js';

function placement(){
 function element(kind){
  return {kind,children:[],dataset:{},textContent:'',append(...children){this.children.push(...children);},remove(){this.removed=true;}};
 }
 const before=element('p');
 before.ownerDocument={createElement:element};
 before.parentElement=element('div');
 before.after=value=>{before.panel=value;};
 return before;
}

test('show read-only cards immediately, never rendering synchronized HTML or reporting it as saved',async()=>{
 const before=placement(),settings={vaultPath:'content://test/tree/Nexus'},calls=[];
 const unsafe='<script>alert(1)</script>';
 const hide=await showSnapshotPreview({settings,before,invoke:(name,data)=>{
  calls.push(name);assert.equal(data.settings,settings);
  return Promise.resolve({documentCount:50000,cards:[{title:unsafe,excerpt:'<img onerror=test>'}]});
 }});
 assert.deepEqual(calls,['vault_snapshot_preview']);
 assert.equal(before.panel.children[2].children[0].textContent,unsafe);
 assert.equal(before.panel.children[2].children[1].textContent,'<img onerror=test>');
 assert.equal(before.panel.children[2].kind,'details');
 assert.match(before.panel.children[1].textContent,/Только чтение/);
 hide();
 assert.equal(before.panel.removed,true);
});

test('missing and invalid snapshots do not block normal connection',async()=>{
 for(const invoke of [async()=>null,async()=>{throw Error('revoked');}]){
  const before=placement();
  const hide=await showSnapshotPreview({invoke,settings:{},before});
  assert.equal(before.panel,undefined);
  hide();
 }
});

test('export is explicit and explains that the snapshot syncs private note text',()=>{
 const html=snapshotSettingsHTML();
 assert.match(html,/data-native-snapshot-export/);
 assert.match(html,/sloy-index\.snapshot/);
 assert.match(html,/содержит текст заметок/);
});

test('slow optional preview neither delays connection nor appears after it is done',async()=>{
 const before=placement();
 let release;
 const deferred=new Promise(resolve=>{release=resolve;});
 const {withSnapshotPreview}=await import('../snapshot-ui.js');
 assert.equal(await withSnapshotPreview({before,settings:{},invoke:()=>deferred},async()=>42),42);
 release({cards:[{title:'Late',excerpt:'Ignored'}]});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(before.panel,undefined);
});

test('initial connection and resume share the same optional preview without changing the canonical result',async()=>{
 const before=placement();
 const {withSnapshotPreview}=await import('../snapshot-ui.js');
 let connected;
 const canonical=new Promise(resolve=>{connected=resolve;});
 const settings={vaultPath:'content://test/resumed'};
 const calls=[];
 const result=withSnapshotPreview({before,settings,invoke:(_,arg)=>{calls.push(['preview',arg.settings.vaultPath]);return Promise.resolve({cards:[{title:'Read-only',excerpt:'Review'}]});}},()=>{
  calls.push(['connect',settings.vaultPath]);
  return canonical;
 });
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[['preview','content://test/resumed'],['connect','content://test/resumed']]);
 assert.equal(before.panel.children[2].children[0].textContent,'Read-only');
 connected('verified');
 assert.equal(await result,'verified');
 assert.equal(before.panel.removed,true);
});


test('portable preview uses confirmed layout and the matching progress slot',()=>{
 const runtime=readFileSync(new URL('../runtime.js',import.meta.url),'utf8');
 const layout=readFileSync(new URL('../vault-setup.js',import.meta.url),'utf8');
 const confirmed=runtime.slice(runtime.indexOf('async function configureSelectedVault'),runtime.indexOf('async function browseVault'));
 assert.ok(confirmed.indexOf("await invoke('vault_setup_apply'")>=0);
 assert.ok(confirmed.indexOf("await invoke('vault_setup_apply'")<confirmed.indexOf('await openVaultWithSnapshot'));
 assert.match(confirmed,/openVaultWithSnapshot\(\{\.\.\.settings,\.\.\.choice,folders\},\{setup:true\},previewAnchor\)/);
 assert.match(confirmed,/vault-layout-setup\[open\].*data-vault-progress=layout/);
 assert.match(layout,/vaultProgressHTML\('layout'\)/);
 assert.match(runtime,/openVaultWithSnapshot\(resume,\{resuming:true\},dialog.querySelector\('\[data-vault-progress=setup\]'\)\)/);
});
