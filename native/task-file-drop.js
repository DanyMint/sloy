const hex=value=>Array.from(new TextEncoder().encode(value),byte=>byte.toString(16).padStart(2,'0')).join('');
const isFileDrag=event=>Array.from(event.dataTransfer?.types||[]).includes('Files');

export function installTaskFileDrop({getVault,canWrite,canAttach,attach,invoke,toast}){
 let highlighted=null;
 function highlight(target){
  if(target===highlighted)return;
  highlighted?.classList.remove('task-file-drop-target');
  target?.classList.add('task-file-drop-target');
  highlighted=target;
 }
 function targetAt(element){
  if(!canWrite()||element.closest('[data-vault-readonly]'))return null;
  const form=element.closest('#task-form [data-task-panel="main"]')?.closest('form');
  if(form)return form.dataset.copyingAttachment?null:{element:form.querySelector('.task-editor-materials'),form};
  if(document.querySelector('#modal[open]'))return null;
  const row=element.closest('[data-task-file-target]');
  if(row&&canAttach(row.dataset.taskFileTarget))return {element:row,id:row.dataset.taskFileTarget};
  return null;
 }
 document.addEventListener('dragover',event=>{
  if(!isFileDrag(event))return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const target=targetAt(event.target);
  event.dataTransfer.dropEffect=target?'copy':'none';
  highlight(target?.element||null);
 },true);
 document.addEventListener('dragleave',event=>{
  if(highlighted&&!highlighted.contains(event.relatedTarget))highlight(null);
 },true);
 window.addEventListener('blur',()=>highlight(null));
 document.addEventListener('drop',async event=>{
  if(!isFileDrag(event))return;
  event.preventDefault();
  event.stopImmediatePropagation();
  highlight(null);
  const target=targetAt(event.target),files=Array.from(event.dataTransfer.files);
  if(!target||!files.length)return;
  const vault=getVault();
  const valid=()=>getVault()===vault&&canWrite()&&
    (target.form?target.form.isConnected&&target.form.closest('dialog').open:canAttach(target.id));
  const paths=[],errors=[];
  const save=target.form?.querySelector('button[type="submit"]');
  if(save){target.form.dataset.copyingAttachment='true';save.disabled=true;}
  try{
   for(const file of files){
    if(!valid())break;
    try{
     const bytes=new Uint8Array(await file.arrayBuffer());
     if(!valid())break;
     paths.push(await invoke('attach_dropped_file',bytes,{headers:{'x-sloy-filename':hex(file.name),'x-sloy-vault':hex(vault)}}));
    }catch(error){errors.push(file.name+': '+String(error));}
   }
   if(!valid()){toast('Задача или хранилище изменились. Вложения не добавлены.');return;}
   if(paths.length)attach(target,paths.map(path=>'[['+path+']]'));
   if(errors.length)toast(errors.join('\n'));
   else if(paths.length)toast('Файлы прикреплены');
  }finally{
   if(save){delete target.form.dataset.copyingAttachment;save.disabled=false;}
  }
 },true);
}
