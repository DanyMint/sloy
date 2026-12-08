import {isProjectArchived,isProjectCompleted} from './domain.js';
import {vimKey} from './vim-navigation.js';

const selector='#sidebar-tree [data-project-menu-row]';
const triggerSelector='[data-project-menu-trigger]';
const titleSelector='[data-tree-open="project"]';
const editable='input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';

export function projectMenuActions(state,id){
 const project=state.projects.find(item=>item.id===id);
 if(!project||isProjectArchived(state,project))return [];
 const completed=isProjectCompleted(state,project);
 const parent=state.projects.find(item=>item.id===project.parentId);
 const actions=completed?
  (isProjectCompleted(state,parent)?[]:[{action:'reopen-project',label:'Открыть снова'}]):
  [{action:'edit-project',label:'Изменить проект'},{action:'sidebar-project-add-task',label:'Добавить задачу'},
   {action:'complete-project',label:'Завершить проект'}];
 return [...actions,{action:'archive-project',label:'В архив'},{action:'delete-project',label:'Удалить проект'}];
}

export function initProjectContextMenu({actions,onOpen},doc=document,win=window){
 let active=null;
 const close=(restore=false)=>{
  if(!active)return;
  const {popup,trigger,origin}=active;
  active=null;
  popup.remove();
  trigger?.setAttribute('aria-expanded','false');
  if(restore&&origin.isConnected)origin.focus({preventScroll:true});
 };
 function open(event,row,triggerOrigin=false){
  const title=row.querySelector(titleSelector),trigger=row.querySelector(triggerSelector);
  const id=title?.dataset.id,commands=id&&actions(id);
  if(!commands?.length||row.closest('[inert],[data-vault-readonly]'))return;
  close();
  const origin=triggerOrigin?trigger:title;
  const popup=doc.createElement('div');
  popup.id='project-context-menu';
  popup.className='task-context-menu project-context-menu';
  popup.setAttribute('role','menu');
  popup.setAttribute('aria-label','Действия проекта');
  active={popup,trigger,origin};
  trigger?.setAttribute('aria-expanded','true');
  for(const {action,label} of commands){
   const button=doc.createElement('button');
   button.type='button';button.tabIndex=-1;button.dataset.action=action;button.dataset.id=id;
   button.setAttribute('role','menuitem');
   button.textContent=label;
   button.addEventListener('click',event=>{
    if(!actions(id).some(item=>item.action===action)){event.stopPropagation();close(true);return;}
    // Restore before bubbling to the existing app dispatcher so its dialogs return here.
    close(true);
   });
   popup.append(button);
  }
  event.preventDefault();
  onOpen?.();
  doc.body.append(popup);
  const viewport=win.visualViewport,left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
  const width=viewport?.width??win.innerWidth,height=viewport?.height??win.innerHeight;
  popup.style.maxWidth=Math.max(0,width-16)+'px';
  popup.style.maxHeight=Math.max(0,height-16)+'px';
  const rect=origin.getBoundingClientRect(),pointer=event.type==='contextmenu'&&event.button===2;
  const x=pointer?event.clientX:rect.left,y=pointer?event.clientY:rect.bottom;
  popup.style.left=Math.max(left+8,Math.min(x,left+width-popup.offsetWidth-8))+'px';
  popup.style.top=Math.max(top+8,Math.min(y,top+height-popup.offsetHeight-8))+'px';
  popup.querySelector('button')?.focus();
 }
 function openForTarget(event){
  const target=event.target,row=target.closest(selector);
  if(!row||target.closest(editable)||target.isContentEditable)return;
  open(event,row,!!target.closest(triggerSelector));
 }
 doc.addEventListener('contextmenu',event=>{if(!event.defaultPrevented)openForTarget(event);});
 doc.addEventListener('click',event=>{
  const trigger=event.target.closest(triggerSelector),row=trigger?.closest(selector);
  if(!row)return;
  if(active?.trigger===trigger)close(true);else open(event,row,true);
 },true);
 doc.addEventListener('pointerdown',event=>{
  if(active&&!active.popup.contains(event.target)&&!active.trigger?.contains(event.target))close();
 },true);
 doc.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing)return;
  if(active&&active.popup.contains(event.target)){
   if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close(true);return;}
   if(event.key==='Tab'){close(true);return;}
   const command=vimKey(event),key=command==='down'?'ArrowDown':command==='up'?'ArrowUp':event.key;
   if(!['ArrowDown','ArrowUp','Home','End'].includes(key))return;
   event.preventDefault();
   const items=[...active.popup.querySelectorAll('button')],index=items.indexOf(doc.activeElement);
   const next=key==='Home'?0:key==='End'?items.length-1:(index+(key==='ArrowDown'?1:-1)+items.length)%items.length;
   items[next]?.focus();
   return;
  }
  if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')openForTarget(event);
 },true);
 doc.addEventListener('focusin',event=>{if(active&&!active.popup.contains(event.target))close();});
 doc.addEventListener('scroll',event=>{if(active&&!active.popup.contains(event.target))close(true);},true);
 win.addEventListener('resize',()=>close(true));
 win.addEventListener('blur',()=>close());
 return close;
}
