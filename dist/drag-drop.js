import {installTaskHold} from './task-hold.js';

// The + buttons and column selects remain keyboard/touch alternatives.
export function enableTaskDragging({canDrop,onPlanDrop,onColumnDrop,onParentDrop,canDropScope,onScopeDrop,canDropStatus,onStatusDrop,canDropEntity,onEntityDrop,onOrderDrop,orderableSiblings,describeParentDrop,canStartTouch=()=>true,scopeSelection,onScopeSelect,onError}){
 let drag=null,highlight=null,highlightPosition=null,nativeStart=null;
 const excluded='input,select,textarea,label,a,summary,[contenteditable],[role="button"]';
 const blocked=(element,allowed)=>element.closest(excluded)||
  !!element.closest('button')&&!element.closest('button:is('+allowed+')');
 const sidebarRow=element=>element.closest('#sidebar-tree .space-tree-row,#zones-tree .space-tree-row');
 const treeEntity=row=>row.querySelector('[data-tree-open]').dataset;
 const entityFrom=row=>row.hasAttribute('data-project-drag-target')?
  {treeOpen:'project',id:row.dataset.id}:treeEntity(row);
 const verticalFraction=(event,target)=>{
  const bounds=target.getBoundingClientRect();
  return (event.clientY-bounds.top)/bounds.height;
 };
 const findTarget=element=>{
  const zone=element.closest('[data-task-drop-zone]');
  return zone?zone.previousElementSibling:element.closest('[data-drop-plan],[data-drop-column],[data-drop-parent]');
 };
 const setHighlight=(target,position=null)=>{
  if(highlight===target&&highlightPosition===position)return;
  const keepZone=highlight===target&&position==='after'&&target.classList.contains('is-parent-drop-target');
  highlight?.classList.remove('is-drop-target','is-parent-drop-target','is-drop-before','is-drop-after','keep-drop-zone');
  highlight=target;
  highlightPosition=position;
  if(!target)return;
  if(position){
   target.classList.add(position==='before'?'is-drop-before':'is-drop-after');
   if(keepZone)target.classList.add('keep-drop-zone');
  }
  else if(target.hasAttribute('data-drop-parent')){
   target.classList.add('is-parent-drop-target');
   target.nextElementSibling.textContent='Отпустите, чтобы добавить подзадачи';
  }else target.classList.add('is-drop-target');
 };
 const clearNativeDrag=()=>{
  if(!drag)return;
  drag.row.classList.remove('is-dragging');
  drag=null;
  setHighlight(null);
 };
 // Pointer gestures keep task transfers inside the WebView.
 let gesture=null,skipClick=false,anchor=null,scrollFrame=0;
 const visibleRows=scope=>[...scope.querySelectorAll('[data-drop-parent]')].filter(row=>row.getClientRects().length);
 const rowId=row=>row.dataset.dropParent;
 const identifyRow=row=>[row.closest('[data-task-list]')?.dataset.taskList,rowId(row)].join('|');
 const select=(scope,ids)=>{
  onScopeSelect(ids);
  for(const row of visibleRows(scope))row.classList.toggle('is-task-selected',ids.has(rowId(row)));
 };
 const scopeTarget=event=>{
  const element=document.elementFromPoint(event.clientX,event.clientY);
  if(!element||element.closest('[data-vault-readonly]'))return null;
  if(gesture.source==='kanban'){
   const column=element.closest('[data-drop-column]');
   const card=element.closest('[data-card-id]');
   return column&&canDrop(gesture,column)&&card!==gesture.row?{target:column,column:column.dataset.dropColumn,before:card?.dataset.cardId}:null;
  }
  const sidebar=sidebarRow(element);
  if(sidebar){
   const {treeOpen:kind,id}=treeEntity(sidebar);
   if(gesture.entity){
    const position=gesture.entity.treeOpen==='area'&&kind==='area'?(verticalFraction(event,sidebar)<.5?'before':'after'):null;
    return canDropEntity(gesture.entity,kind,id,position)?{target:sidebar,destination:{kind,id},position}:null;
   }
   return canDropScope(kind,id,gesture.ids,true)?{target:sidebar,destination:{kind,id}}:null;
  }
  if(gesture.entity){
   const project=element.closest('[data-project-drag-target]');
   const id=project?.dataset.id;
   return project&&canDropEntity(gesture.entity,'project',id,null)?{target:project,destination:{kind:'project',id}}:null;
  }
  const collection=gesture.scope.closest('#collection-view');
  const subproject=element.closest('[data-drop-task-project]');
  if(subproject&&subproject.closest('#collection-view')===collection){
   const id=subproject.dataset.id;
   const source=gesture.row.closest('[data-drop-task-status]');
   return source&&canDropScope('project',id,gesture.ids,true)?{target:subproject,destination:{kind:'project',id}}:null;
  }
  const plan=element.closest('[data-drop-plan]');
  if(plan&&!plan.contains(gesture.row)&&canDrop(gesture,plan))return {target:plan};
  const section=element.closest('[data-drop-task-status]');
  const status=section?.dataset.dropTaskStatus;
  const target=findTarget(element);
  const onTask=target?.hasAttribute('data-drop-parent');
  const onNestingZone=element.closest('[data-task-drop-zone]');
  const fraction=onTask&&!onNestingZone?verticalFraction(event,target):.5;
  const edge=fraction<.25||fraction>.75;
  if(section?.closest('[data-task-selection]')===gesture.scope&&
   (status==='someday'||!onTask||edge)&&canDropStatus(gesture.ids,section,status))return {target:section,status};
  if(!target){
   if(!collection||status==='someday')return null;
   const background=element===collection?.parentElement||element.closest('#collection-view')===collection&&!element.closest('.flow-task,button,summary,a,input,textarea,select');
   return background&&canDropScope('background',null,gesture.ids)?{target:gesture.scope,destination:{kind:'background'}}:null;
  }
  if(!onTask||target.closest('[data-task-selection]')!==gesture.scope)return null;
  if(edge){
   const rows=[...target.parentElement.parentElement.children]
    .map(branch=>branch.querySelector(':scope > [data-task-id]'))
    .filter(row=>row?.hasAttribute('data-drop-parent')&&row.dataset.taskParent===target.dataset.taskParent);
   const siblings=orderableSiblings(target,rows.map(rowId));
   if(siblings.includes(rowId(target))&&!gesture.ids.includes(rowId(target))&&gesture.ids.every(id=>siblings.includes(id))){
    return {target,position:fraction<.25?'before':'after',siblings};
   }
  }
  return canDrop(gesture,target)?{target}:null;
 };
 function highlightGesture(event){
  const drop=scopeTarget(event);
  gesture.row.classList.toggle('is-status-drag-source',!!drop?.status);
  setHighlight(drop?.target??null,drop?.position);
 }
 function scrollTouchDrag(){
  scrollFrame=0;
  if(!gesture?.touch||!gesture.point||!gesture.row.isConnected)return;
  const {point,scope}=gesture;
  const {clientX:x,clientY:y}=point;
  const edge=(value,low,high)=>value<low+32?-Math.ceil((low+32-value)/3):value>high-32?Math.ceil((value-high+32)/3):0;
  const board=gesture.source==='kanban'&&scope.querySelector('.kanban-board');
  if(board){
   const rect=board.getBoundingClientRect();
   if(y>=rect.top&&y<=rect.bottom)board.scrollLeft+=edge(x,rect.left,rect.right);
  }
  const topmost=document.elementFromPoint(x,y);
  const list=topmost?.closest('#task-list,.plan-task-list');
  const viewportBottom=document.querySelector('#mobile-nav')?.getBoundingClientRect().top||window.innerHeight;
  if(list&&list.scrollHeight>list.clientHeight){
   const rect=list.getBoundingClientRect();
   list.scrollTop+=edge(y,Math.max(rect.top,0),Math.min(rect.bottom,viewportBottom));
  }else window.scrollBy(0,edge(y,0,viewportBottom));
  highlightGesture(point);
  scrollFrame=window.requestAnimationFrame(scrollTouchDrag);
 }
 function finishScope(event,drop=false){
  if(!gesture||event&&gesture.pointerId!==event.pointerId)return;
  const completed=gesture;
  const target=drop&&completed.row?.isConnected&&completed.started&&scopeTarget(event);
  gesture=null;
  if(scrollFrame){window.cancelAnimationFrame(scrollFrame);scrollFrame=0;}
  completed.scope.classList.remove('is-moving-tasks');
  completed.row?.classList.remove('is-status-drag-source','is-dragging','is-touch-held');
  completed.preview?.remove();
  setHighlight(null);
  if(!completed.touch&&completed.scope.hasPointerCapture(completed.pointerId))completed.scope.releasePointerCapture(completed.pointerId);
  if(!completed.row&&!drop&&completed.scope.isConnected)select(completed.scope,completed.previous);
  if(target)try{
   const id=rowId(target.target);
   if(completed.entity)onEntityDrop(completed.entity,target.destination.kind,target.destination.id,target.position);
   else if(target.column)onColumnDrop(completed.id,target.column,target.before);
   else if(target.status)onStatusDrop(completed.ids,target.target,target.status);
   else if(target.destination)onScopeDrop(target.destination.kind,target.destination.id,completed.ids,target.destination.kind!=='background');
   else if(target.target.hasAttribute('data-drop-plan'))onPlanDrop(completed.ids);
   else if(target.position)onOrderDrop(id,completed.ids,target.siblings,target.position==='after',target.target);
   else onParentDrop(id,completed.ids,target.target);
  }catch(error){onError(error.message);}
 }
 document.addEventListener('pointerdown',event=>{
  if(event.button!==0||!event.isPrimary)return;
  skipClick=false;
  nativeStart=null;
  if(gesture||event.target.closest('[data-vault-readonly]'))return;
  if(event.pointerType!=='mouse')return;
  const nativeRow=event.target.closest('[data-drag-task][draggable="true"]');
  if(nativeRow){
   if(!blocked(event.target,'.task-title')&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey)nativeStart=nativeRow;
   return;
  }
  const tree=event.target.closest('[data-drag-entity]');
  if(tree){
   if(blocked(event.target,'.space-tree-title,.scope-project')||event.ctrlKey||event.metaKey||event.shiftKey)return;
   gesture={scope:tree.closest('#sidebar-tree,#zones-tree,#collection-view'),row:tree,entity:entityFrom(tree),pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:false};
   return;
  }
  const scope=event.target.closest('[data-task-selection]');
  if(!scope||blocked(event.target,'.task-title'))return;
  const row=event.target.closest('[data-drop-parent]');
  if(!row&&(event.target.closest('.flow-task')||!scope.closest('#collection-view')&&!event.target.closest('[data-task-list]')))return;
  const previous=new Set(scopeSelection());
  const toggle=event.ctrlKey||event.metaKey;
  const id=row&&rowId(row);
  const positions=visibleRows(scope);
  const rows=[...new Set(positions.map(rowId))];
  if(row&&(toggle||event.shiftKey)){
   event.preventDefault();
   skipClick=true;
   let ids=new Set(previous);
   if(event.shiftKey){
    const start=anchor?.scope===scope?positions.findIndex(item=>identifyRow(item)===anchor.key):-1;
    const end=positions.indexOf(row);
    const range=start<0?[id]:positions.slice(Math.min(start,end),Math.max(start,end)+1).map(rowId);
    ids=new Set(toggle?[...previous,...range]:range);
    if(start<0)anchor={scope,key:identifyRow(row)};
   }else{
    if(ids.has(id))ids.delete(id);else ids.add(id);
    anchor={scope,key:identifyRow(row)};
   }
   select(scope,ids);
   return;
  }
  const ids=row?(previous.has(id)?rows.filter(item=>previous.has(item)):[id]):[];
  gesture={scope,row,ids,source:'scope',previous,toggle,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:false};
  if(row)anchor={scope,key:identifyRow(row)};
  else event.preventDefault();
 },true);
 function startScope(){
  const {row,scope,ids}=gesture;
   gesture.started=true;
   skipClick=true;
   if(!gesture.touch)scope.setPointerCapture(gesture.pointerId);
   const preview=document.createElement('div');
   preview.className=row?'scope-drag-preview':'scope-marquee';
   preview.setAttribute('aria-hidden','true');
   if(row){
    scope.classList.add('is-moving-tasks');
    row.classList.add('is-dragging');
    preview.append(document.createElement('i'),gesture.entity?(row.querySelector('.space-tree-name')||row.firstElementChild).textContent:describeParentDrop(ids.length));
   }
   document.body.append(preview);
   gesture.preview=preview;
 }
 function moveRow(event){
  const {clientX,clientY}=event;
  gesture.preview.style.left=Math.min(clientX+14,window.innerWidth-gesture.preview.offsetWidth-6)+'px';
  gesture.preview.style.top=Math.min(clientY+18,window.innerHeight-gesture.preview.offsetHeight-6)+'px';
  highlightGesture(event);
  if(gesture.touch&&window.requestAnimationFrame){
   gesture.point={clientX,clientY};
   if(!scrollFrame)scrollFrame=window.requestAnimationFrame(scrollTouchDrag);
  }
 }
 document.addEventListener('pointermove',event=>{
  if(!gesture||gesture.touch||gesture.pointerId!==event.pointerId)return;
  const {scope,row,x,y}=gesture;
  if(!scope.isConnected||row&&!row.isConnected||!(event.buttons&1)){finishScope(event);return;}
  if(!gesture.started){
   if(Math.hypot(event.clientX-x,event.clientY-y)<5)return;
   startScope();
  }
  const {clientX,clientY}=event;
  if(row){moveRow(event);return;}
  const left=Math.min(x,clientX),right=Math.max(x,clientX),top=Math.min(y,clientY),bottom=Math.max(y,clientY);
  Object.assign(gesture.preview.style,{left:left+'px',top:top+'px',width:right-left+'px',height:bottom-top+'px'});
  const selected=new Set(gesture.toggle?gesture.previous:[]);
  for(const item of visibleRows(scope)){
   const bounds=item.getBoundingClientRect();
   if(bounds.left<=right&&bounds.right>=left&&bounds.top<=bottom&&bounds.bottom>=top)selected.add(rowId(item));
  }
  select(scope,selected);
  const first=visibleRows(scope).find(item=>selected.has(rowId(item)));
  if(first)anchor={scope,key:identifyRow(first)};
 });
 document.addEventListener('pointerup',event=>{
  if(!gesture||gesture.touch||gesture.pointerId!==event.pointerId)return;
  if(!gesture.started&&!gesture.toggle&&!gesture.entity)select(gesture.scope,new Set());
  finishScope(event,true);
 });
 document.addEventListener('pointercancel',event=>{if(!gesture?.touch)finishScope(event);});
 document.addEventListener('lostpointercapture',event=>{
  if(gesture&&!gesture.touch&&event.target===gesture.scope)finishScope(event);
 });
 const cancelHold=installTaskHold({
  source:target=>{
   if(gesture||!canStartTouch()||target.closest('[data-vault-readonly]')||blocked(target,'.task-title'))return null;
   const row=target.closest('[data-drop-parent],[data-drag-task][draggable="true"]');
   const kanban=row?.dataset.dragSource==='kanban';
   const scope=row?.closest(kanban?'#collection-view':'[data-task-selection]');
   if(!scope)return null;
   const id=kanban?row.dataset.dragTask:rowId(row);
   return {scope,row,id,ids:[id],source:kanban?'kanban':'scope',touch:true,started:false};
  },
  onHold:(source,point)=>{
   if(gesture||!source.row.isConnected||!canStartTouch())return false;
   gesture=source;
   gesture.row.classList.add('is-touch-held');
   document.dispatchEvent(new Event('sloy-task-hold'));
   startScope();
   const {clientX,clientY}=point;
   gesture.preview.style.left=Math.min(clientX+14,window.innerWidth-gesture.preview.offsetWidth-6)+'px';
   gesture.preview.style.top=Math.min(clientY+18,window.innerHeight-gesture.preview.offsetHeight-6)+'px';
   return true;
  },
  onMove:point=>{if(gesture?.touch&&gesture.row.isConnected)moveRow(point);},
  onEnd:(point,moved)=>{if(gesture?.touch)finishScope(point,moved&&canStartTouch());}
 });
 document.addEventListener('keydown',event=>{if(event.key==='Escape'){cancelHold();finishScope();}});
 window.addEventListener('blur',()=>{cancelHold();finishScope();});
 document.addEventListener('click',event=>{
  if(skipClick&&event.detail!==0){
   skipClick=false;
   event.preventDefault();
   event.stopImmediatePropagation();
  }else if(event.detail!==0){
   const row=event.target.closest('[data-drop-parent],[data-drag-task][draggable="true"]');
   if(row&&!event.target.closest('button,'+excluded))row.querySelector('.task-title')?.click();
   const tree=sidebarRow(event.target);
   if(tree&&!event.target.closest('button,'+excluded))tree.querySelector('.space-tree-title')?.click();
  }
 },true);
 const nativeTarget=element=>{
  const sidebar=drag.source==='kanban'&&sidebarRow(element);
  if(sidebar){
   const {treeOpen:kind,id}=treeEntity(sidebar);
   return canDropScope(kind,id,[drag.id],true)?{target:sidebar,destination:{kind,id}}:null;
  }
  const target=findTarget(element);
  return target&&canDrop(drag,target)?{target}:null;
 };
 document.addEventListener('dragstart',event=>{
  const row=event.target.closest('[data-drag-task][draggable="true"]');
  if(!row)return;
  if(nativeStart!==row||row.closest('[data-vault-readonly]')){event.preventDefault();return;}
  nativeStart=null;
  drag={row,id:row.dataset.dragTask,source:row.dataset.dragSource};
  row.classList.add('is-dragging');
  event.dataTransfer.effectAllowed='move';
  event.dataTransfer.setData('text/plain',drag.id);
  event.dataTransfer.setDragImage(row,10,row.offsetHeight/2);
 });
 document.addEventListener('dragover',event=>{
  if(!drag)return;const drop=nativeTarget(event.target);if(!drop){setHighlight(null);return;}
  event.preventDefault();event.dataTransfer.dropEffect='move';setHighlight(drop.target);
 });
 document.addEventListener('dragleave',event=>{if(highlight&&!event.relatedTarget)setHighlight(null);});
 document.addEventListener('drop',event=>{
  if(!drag)return;const drop=nativeTarget(event.target);if(!drop){setHighlight(null);return;}
  event.preventDefault();const current=drag;clearNativeDrag();
  try{
   if(drop.destination)onScopeDrop(drop.destination.kind,drop.destination.id,[current.id],true);
   else onColumnDrop(current.id,drop.target.dataset.dropColumn,event.target.closest('[data-card-id]')?.dataset.cardId);
  }catch(e){onError(e.message);}
 });
 document.addEventListener('dragend',clearNativeDrag);
}
