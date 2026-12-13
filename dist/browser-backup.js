import {STORAGE_KEY} from './model.js';
import {validDay} from './wellness.js';

export const browserPreferenceKeys=Object.freeze([
 'sloy-today-view','kontur-tree','kontur-project-layouts','kontur-open-day',
 'kontur-habit-view','kontur-projects-view','kontur-areas-view','kontur-tasks-view',
 'sloy-task-estimate-minimum','sloy-subtask-estimate-minimum','kontur-time-format',
 'kontur-color-theme','kontur-sidebar','sloy-vim-help-button'
]);
const orderPrefix='sloy-today-order:';
const isDatedOrder=key=>key?.startsWith(orderPrefix)&&validDay(key.slice(orderPrefix.length));
export const isBrowserPreferenceKey=key=>browserPreferenceKeys.includes(key)||isDatedOrder(key);

export function readBrowserBackup(storage){
 const orders=new Set();
 // localStorage is origin-scoped. Enumerate only to find Sloy's dated order keys;
 // never read, copy or report the value of any other key on the origin.
 for(let i=0,length=storage.length;i<length;i++){
  const key=storage.key(i);
  if(isDatedOrder(key))orders.add(key);
 }
 return new Map([STORAGE_KEY,...browserPreferenceKeys,...[...orders].sort()].map(key=>[key,storage.getItem(key)]));
}

export function assertBackupUnchanged(storage,snapshot){
 const current=readBrowserBackup(storage);
 if(current.size!==snapshot.size||[...current].some(([key,value])=>snapshot.get(key)!==value))
  throw new Error('Хранилище изменилось. Закройте окна планировщика и подготовьте копию заново.');
}

export async function prepareBrowserBackup(storage,identity){
 const values=readBrowserBackup(storage),files=new Map(),entries=[];
 for(const [key,value] of values){
  if(value===null){entries.push({key,present:false});continue;}
  // Blob and TextEncoder replace unpaired surrogates. Refuse to call that an
  // exact export rather than silently changing a storage value.
  const bytes=new TextEncoder().encode(value);
  if(new TextDecoder('utf-8',{ignoreBOM:true}).decode(bytes)!==value)
   throw new Error('Значение не удалось сохранить без изменений в UTF-8.');
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  const file=key===STORAGE_KEY?'sloy-browser-v1.json':key.replace(':','--')+'.txt';
  files.set(file,bytes);
  entries.push({key,present:true,file,bytes:bytes.length,sha256});
 }
 assertBackupUnchanged(storage,values);
 return {values,files,manifest:{encoding:'UTF-8',origin:identity.origin,client:identity.client,source:identity.source,entries}};
}
