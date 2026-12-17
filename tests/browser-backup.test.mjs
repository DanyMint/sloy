import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {prepareBrowserBackup,assertBackupUnchanged} from '../dist/browser-backup.js';

const planner='kontur-planner-v1',dateOrder='sloy-today-order:2026-12-09';
const identity={origin:'http://127.0.0.1:8036',client:'synthetic 44b0836',source:'isolated fixture'};
function store(values){
 const expressed=new Map(Object.entries(values)),reads=new Set();
 return {expressed,reads,get length(){return expressed.size;},key:i=>[...expressed.keys()][i]??null,
  getItem:key=>{reads.add(key);return expressed.get(key)??null;}};
}
test('exact raw bytes and SHA-256 include whitespace, Cyrillic, carriage return and newlines',async()=>{
 const raw=' { "version": 1, "goal": "синтетика" } \r\n';
 const settings='  ["fixture-id-b","fixture-id-a"]\n';
 const storage=store({[planner]:raw,[dateOrder]:settings,unrelated:'must not be read','sloy-today-order:2026-99-88':'not a day'});
 const {manifest,files,values}=await prepareBrowserBackup(storage,identity);
 for(const [key,file,content] of [[planner,'sloy-browser-v1.json',raw],[dateOrder,'sloy-today-order--2026-12-09.txt',settings]]){
  assert.equal(new TextDecoder().decode(files.get(file)),content);
  assert.deepEqual(manifest.entries.find(row=>row.key===key),{
   key,present:true,file,bytes:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')
  });
 }
 assert.equal(values.get('kontur-tree'),null);
 assert.ok(!storage.reads.has('unrelated')&&!storage.reads.has('sloy-today-order:2026-99-88'));
 assert.deepEqual(Object.fromEntries(storage.expressed),{[planner]:raw,[dateOrder]:settings,unrelated:'must not be read','sloy-today-order:2026-99-88':'not a day'});
});
test('different profiles, absent, empty, corrupted and inaccessible are distinct; never seed',async()=>{
 const absent=await prepareBrowserBackup(store({}),identity);
 assert.deepEqual(absent.manifest.entries[0],{key:planner,present:false});
 assert.equal(absent.files.size,0);
 for(const raw of ['', '{']){
  const broken=await prepareBrowserBackup(store({[planner]:raw}),identity);
  assert.equal(new TextDecoder().decode(broken.files.get('sloy-browser-v1.json')),raw);
 }
 await assert.rejects(prepareBrowserBackup({get length(){throw new Error('denied');}},identity),/denied/);
 await assert.rejects(prepareBrowserBackup(store({[planner]:'\ud800'}),identity),/UTF-8/);
});
test('detects a changed or added allowlisted key before delivering another file',async()=>{
 const storage=store({[planner]:'{}'});
 const prepared=await prepareBrowserBackup(storage,identity);
 storage.expressed.set(dateOrder,'[]');
 assert.throws(()=>assertBackupUnchanged(storage,prepared.values),/изменилось/);
});
test('the standalone page does not load the planner or send data anywhere',async()=>{
 const html=await readFile(new URL('../dist/browser-backup.html',import.meta.url),'utf8');
 assert.match(html,/default-src 'none'; script-src 'self'/);
 assert.deepEqual([...html.matchAll(/<script.*?src="([^"]+)"/g)].map(match=>match[1]),['browser-backup-page.js']);
});
