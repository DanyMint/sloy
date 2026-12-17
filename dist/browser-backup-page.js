import {assertBackupUnchanged,prepareBrowserBackup} from './browser-backup.js';
import {STORAGE_KEY} from './model.js';

const prepare=document.querySelector('#prepare'),status=document.querySelector('#status'),files=document.querySelector('#files');
const quiescent=document.querySelector('#quiescent'),source=document.querySelector('#source'),client=document.querySelector('#client');
let prepared=null;
function invalidate(){
 prepared=null;
 files.replaceChildren();
}
function exportFile(name,bytes){
 const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
 const link=document.createElement('a');
 link.href=url;
 link.download=name;
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function addFile(name,bytes){
 const li=document.createElement('li'),button=document.createElement('button');
 button.type='button';
 button.textContent='Скачать '+name;
 button.addEventListener('click',()=>{
  try{
   if(!prepared||!quiescent.checked)throw new Error('Подготовьте копию заново.');
   assertBackupUnchanged(localStorage,prepared.values);
   exportFile(name,bytes);
   status.textContent='Проверьте, что браузер сохранил файл: '+name;
  }catch(error){invalidate();status.textContent=error.message;}
 });
 li.append(button);
 files.append(li);
}
window.addEventListener('storage',()=>{
 if(!prepared)return;
 try{assertBackupUnchanged(localStorage,prepared.values);}
 catch(error){invalidate();status.textContent=error.message;}
});
for(const input of [quiescent,source,client])input.addEventListener('input',invalidate);
prepare.addEventListener('click',async()=>{
 invalidate();
 if(!quiescent.checked||!source.value.trim()||!client.value.trim()){
  status.textContent='Заполните источник и версию, убедитесь, что изменения сохранены, и закройте окна планировщика.';
  return;
 }
 prepare.disabled=true;
 try{
  if(!crypto.subtle)throw new Error('Для проверки SHA-256 откройте страницу по HTTPS на том же сайте.');
  const identity={origin:location.origin,client:client.value.trim(),source:source.value.trim()};
  const snapshot=await prepareBrowserBackup(localStorage,identity);
  if(!quiescent.checked||identity.client!==client.value.trim()||identity.source!==source.value.trim())return;
  prepared=snapshot;
  for(const [name,bytes] of snapshot.files)addFile(name,bytes);
  addFile('sloy-browser-checksums.json',new TextEncoder().encode(JSON.stringify(snapshot.manifest,null,2)));
  const planner=snapshot.values.get(STORAGE_KEY);
  status.textContent=planner===null?'Ключ планировщика не найден в этом профиле и на этом сайте. Это не подтверждает отсутствие данных в других профилях.':
   planner===''?'В ключе планировщика сохранена пустая строка. Её можно скачать, но она не подтверждает пригодность копии.':
   'Файлы готовы к скачиванию. Эта страница не проверяет, пригодны ли данные для переноса.';
 }catch(error){status.textContent=error.message;}
 finally{prepare.disabled=false;}
});
