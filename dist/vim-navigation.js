export const VIM_HELP_BUTTON_KEY='sloy-vim-help-button';
const editable='input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
const interactive='button,a[href],summary,[role="button"],[role="link"],[role="checkbox"]';
const customControl='[role="combobox"],[role="listbox"],[role="slider"],[role="spinbutton"],[role="tab"],[role="grid"],[role="tree"],[data-vim-ignore]';
const layers='dialog[open],.idea-menu[open],#task-context-menu,#select-menu-popup,[data-weekly-menu][open],#task-filter-menu[open] .weekly-filter-label';
const rowsSelector='[data-task-menu-row]';

const listCommands=[
 ['down','j','Следующая видимая задача','KeyJ'],
 ['up','k','Предыдущая видимая задача','KeyK'],
 ['left','h','Перейти к родительской задаче','KeyH'],
 ['right','l','Перейти к первой видимой подзадаче','KeyL'],
 ['branch','z a','Свернуть или развернуть подзадачи'],
 ['first','g g','Первая видимая задача'],
 ['last','G','Последняя видимая задача'],
 ['open','Enter','Открыть активную задачу'],
 ['select','Space','Добавить или убрать активную задачу'],
 ['range','v','Начать или закончить выделение диапазона','KeyV'],
 ['add','a','Создать задачу','KeyA'],
 ['subtask','o','Создать подзадачу активной строки','KeyO'],
 ['complete','x','Изменить статус или завершить выбранные задачи','KeyX'],
 ['move','m','Переместить задачи','KeyM'],
 ['plan','p','Запланировать задачи','KeyP'],
 ['undo','Ctrl+Z','Отменить последнее изменение']
];
const destinations=[
 ['today','g t','Сегодня','KeyT'],
 ['week','g w','Текущая неделя в Journal','KeyW'],
 ['projects','g p','Проекты','KeyP'],
 ['habits','g h','Привычки','KeyH']
];
const byCode=new Map(listCommands.filter(command=>command[3]).map(([id,,,code])=>[code,id]));
const destinationByCode=new Map(destinations.map(([id,,,code])=>[code,id]));
const movement=new Set(['up','down','left','right','first','last']);
const groupCommands=new Set(['move','plan','complete']);
const visible=node=>!!node?.getClientRects().length&&!node.closest('[inert]');

export function readVimHelpButton(){
 try{return localStorage.getItem(VIM_HELP_BUTTON_KEY)!=='off';}catch{return true;}
}

export function saveVimHelpButton(enabled){
 try{localStorage.setItem(VIM_HELP_BUTTON_KEY,enabled?'on':'off');return true;}catch{return false;}
}

export function vimMenuKey(id){
 return listCommands.find(([command])=>command===(id==='toggle-done'?'complete':id))?.[1];
}

export function vimHelpHTML(){
 const keys=binding=>binding.split(' / ').map(sequence=>
  sequence.split(' ').map(key=>'<kbd>'+key+'</kbd>').join(' ')).join(' <span class="vim-key-separator">/</span> ');
 const section=(group,heading,commands)=>'<section class="vim-help-group vim-help-'+group+'"><h3>'+heading+'</h3><dl class="vim-commands">'+
  commands.map(([,key,label])=>'<dt>'+keys(key)+'</dt><dd>'+label+'</dd>').join('')+'</dl></section>';
 return '<div class="vim-help"><h2>Команды Vim</h2><p class="vim-help-note">Команды привязаны к физическим клавишам. На русской раскладке клавиша точки открывает поиск, а с <kbd>Shift</kbd> — справку. В полях ввода работает выбранная раскладка.</p>'+
  '<div class="vim-help-grid">'+section('tasks','Список задач',listCommands)+
  section('global','Везде',[...destinations,['search','/','Поиск проектов, зон и задач'],['explorer','Space e','Дерево проектов из Normal'],['help','?','Показать команды'],['escape','Esc','Закрыть верхний слой или вернуться в Normal'],['add','a','Создать задачу вне дерева и раздела идей']])+
  '<div class="vim-help-context">'+section('tree','Дерево проектов',[['move','j / k','Следующая или предыдущая строка'],['parent','h','Перейти к родителю'],['branch','z a','Свернуть или развернуть ветвь'],['edges','g g / G','Первая или последняя строка'],['open','l / Enter','Открыть проект или зону'],['add','a','Создать проект или подпроект']])+
  section('ideas','Идеи',[['move','j / k','Следующая или предыдущая видимая идея'],['open','Enter','Открыть идею'],['add','a','Создать идею']])+
  section('search','Результаты поиска',[['focus','Tab','Перейти к результатам'],['move','j / k','Выбрать результат'],['open','l / Enter','Открыть результат'],['edit','/','Вернуться к запросу'],['close','Esc','Закрыть поиск']])+'</div></div>'+
  '<p class="vim-help-note vim-help-example">Рамка отмечает активную строку, заливка — выделение. Отметьте задачи клавишей <kbd>Space</kbd>, затем нажмите <kbd>m</kbd> и выберите назначение. <kbd>Ctrl+Z</kbd> отменяет перенос.</p></div>';
}

export function vimKey(event,prefix=''){
 if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey)return;
 const {code,shiftKey}=event;
 if(code==='Escape')return 'escape';
 if(code==='Slash')return shiftKey?'help':'search';
 if(shiftKey)return code==='KeyG'?'last':undefined;
 if(prefix==='space')return code==='KeyE'?'explorer':undefined;
 if(prefix==='z')return code==='KeyA'?'branch':undefined;
 if(prefix)return code==='KeyG'?'first':destinationByCode.get(code);
 if(code==='Enter'||code==='NumpadEnter')return 'open';
 if(code==='Space')return 'select';
 return code==='KeyG'?'prefix':code==='KeyZ'?'branch-prefix':byCode.get(code);
}

export function vimPrefixCommands(prefix,hasRows=false){
 if(prefix==='space')return [['Space e','Дерево проектов']];
 if(prefix==='z')return [['z a','Свернуть или развернуть ветвь']];
 return [...destinations.map(([,keys,label])=>[keys,label]),...(hasRows?[['g g','Первая строка']]:[])];
}

function runIdeas(command,target){
 if(command!=='add'&&command!=='up'&&command!=='down')return false;
 const view=document.getElementById('ideas-view');
 if(!visible(view))return false;
 if(command==='add'){
  const button=view.querySelector('[data-action="idea-new"]');
  if(!button||button.disabled)return false;
  button.click();return true;
 }
 const rows=[...view.querySelectorAll('.idea-row .idea-title')].filter(button=>!button.closest('.ideas-started:not([open])')&&visible(button));
 if(!rows.length)return false;
 const index=rows.findIndex(button=>button.closest('.idea-row')===target.closest('.idea-row'));
 const next=index<0?(command==='down'?rows[0]:rows.at(-1)):
  rows[Math.max(0,Math.min(rows.length-1,index+(command==='down'?1:-1)))];
 next.focus({preventScroll:true});
 next.scrollIntoView({block:'nearest'});
 return true;
}

export function vimTaskTargets(command,active,selection){
 const usesSelection=groupCommands.has(command)&&selection.size>0;
 return {ids:usesSelection?[...selection]:active?[active]:[],usesSelection};
}

export function recoverActiveId(oldIds,ids,active){
 if(ids.includes(active))return active;
 const index=oldIds.indexOf(active),available=new Set(ids);
 if(index>=0){
  const next=oldIds.slice(index+1).find(id=>available.has(id));
  const previous=oldIds.slice(0,index).reverse().find(id=>available.has(id));
  return next??previous??ids[Math.min(index,ids.length-1)];
 }
 return ids[0];
}

export function rangeSelection(ids,anchor,end,base){
 const first=ids.indexOf(anchor),last=ids.indexOf(end);
 if(first<0||last<0)return new Set(base);
 return new Set([...base,...ids.slice(Math.min(first,last),Math.max(first,last)+1)]);
}

export function initVimNavigation({scope,selection,setSelection,run,navigate,help,search,hint,explorer}){
 const activeByScope=new Map(),settingsDrafts=new WeakMap();
 let range=null,prefix='',timer;
 const list=()=>[...document.querySelectorAll('main [data-vim-list]')].find(visible);
 const rowKey=row=>row?.closest('[data-task-list]')?.dataset.taskList+'|'+row?.dataset.taskId;
 const rows=()=>[...list()?.querySelectorAll(rowsSelector)||[]].filter(visible);
 const resetPrefix=()=>{
  prefix='';clearTimeout(timer);hint.hidden=true;
 };
 const status=()=>{
  const container=list();
  if(!container)return;
  const selected=selection(),count=container.parentElement.querySelector('[data-vim-count]');
  if(count)count.textContent='Выбрано: '+selected.size;
  for(const row of container.querySelectorAll(rowsSelector))row.classList.toggle('is-task-selected',selected.has(row.dataset.taskId));
 };
 function activate(row,{focus=false,scroll=false}={}){
  const container=list();
  if(!container)return;
  if(row)activeByScope.set(scope(),rowKey(row));
  for(const item of container.querySelectorAll(rowsSelector))item.classList.toggle('is-vim-active',item===row);
  if(focus&&(row||container)!==document.activeElement)(row||container).focus({preventScroll:true});
  if(scroll)row?.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 function snapshot(){
  const container=list(),target=document.activeElement;
  if(!container)return null;
  const row=target?.closest(rowsSelector);
  return {scope:scope(),active:activeByScope.get(scope()),ids:rows().map(rowKey),owned:container.contains(target),
   rowId:rowKey(row),
   control:row&&row!==target?[...row.querySelectorAll(interactive)].indexOf(target):-1,
   focused:target};
 }
 function refresh(before,{restore=false}={}){
  const container=list();
  if(!container){range=null;return;}
  const shown=rows(),ids=shown.map(rowKey),sameScope=before?.scope===scope();
  if(range&&(range.scope!==scope()||!ids.includes(range.anchor)))range=null;
  const id=recoverActiveId(sameScope?before.ids:[],ids,sameScope?before.active??activeByScope.get(scope()):activeByScope.get(scope()));
  const row=shown.find(item=>rowKey(item)===id);
  const focused=document.activeElement;
  const lostFocus=focused===document.body||focused===container||!visible(focused);
  const takeFocus=sameScope&&before.owned&&(lostFocus||restore&&focused===before.focused);
  activate(row,{focus:takeFocus,scroll:takeFocus});
  if(takeFocus&&!restore&&id===before.rowId&&before.control>=0){
   const control=row?.querySelectorAll(interactive)[before.control];
   if(visible(control)&&!control.disabled)control.focus({preventScroll:true});
  }
  status();
 }
 function move(command){
  const shown=rows(),row=shown.find(item=>rowKey(item)===activeByScope.get(scope()));
  const index=shown.indexOf(row);
  if(index<0)return false;
  let target;
  if(command==='left'||command==='right'){
   const branch=row.parentElement,children=branch.querySelector(':scope > .scope-branch-children');
   if(command==='left'){
    for(let parent=branch.parentElement.closest('.scope-branch');parent;parent=parent.parentElement.closest('.scope-branch')){
     const candidate=parent.querySelector(':scope > '+rowsSelector);
     if(shown.includes(candidate)){target=candidate;break;}
    }
   }else if(children)target=shown.find(item=>children.contains(item));
  }else{
   const next=command==='first'?0:command==='last'?shown.length-1:Math.max(0,Math.min(shown.length-1,index+(command==='up'?-1:1)));
   target=shown[next];
  }
  if(!target)return false;
  activate(target,{focus:true,scroll:true});
  if(range&&['up','down'].includes(command)){
   const keys=rangeSelection(shown.map(rowKey),range.anchor,rowKey(target),[]);
   setSelection(new Set([...range.base,...shown.filter(item=>keys.has(rowKey(item))).map(item=>item.dataset.taskId)]));
   status();
  }
  return true;
 }
 function focusList(id){
  if(!list())return false;
  const shown=rows();
  activate(shown.find(row=>id?row.dataset.taskId===id:rowKey(row)===activeByScope.get(scope()))||shown[0],{focus:true,scroll:true});
  return true;
 }
 document.addEventListener('focusin',event=>{
  resetPrefix();
  if(event.target.matches('#settings-view input[type=text],#settings-view input[type=password],#settings-view input:not([type]),#settings-view textarea'))settingsDrafts.set(event.target,event.target.value);
  const container=list();
  if(!container?.contains(event.target))return;
  if(event.target===container&&!container.contains(event.relatedTarget))focusList();
  else{
   const row=event.target.closest(rowsSelector);
   if(visible(row))activate(row);
  }
 });
 window.addEventListener('blur',resetPrefix);
 document.addEventListener('compositionstart',resetPrefix);
 document.addEventListener('toggle',event=>{
  if(event.target.open&&event.target.matches('dialog,[data-weekly-menu],#task-filter-menu'))resetPrefix();
  if(event.target.matches('details')&&list()?.contains(event.target))refresh(null);
 },true);
 const normal=()=>{
  const main=document.querySelector('main');
  main.tabIndex=-1;main.focus({preventScroll:true});
 };
 function clearSelection(){
  range=null;
  setSelection(new Set());
  status();
  for(const row of document.querySelectorAll('main [data-task-menu-row].is-task-selected'))row.classList.remove('is-task-selected');
 }
 document.addEventListener('keydown',event=>{
  const {target}=event,command=vimKey(event,prefix),wasPrefixed=prefix;
  if([...document.querySelectorAll(layers)].some(visible)){
   if(command==='escape'&&target.matches('.task-destination-picker input[type="search"]')){
    const picker=target.closest('.task-destination-picker');
    (picker.querySelector('.task-destination-list button')||picker.querySelector('[data-action="close-modal"]')).focus();
    event.preventDefault();
   }
   return;
  }
  if(target.closest(editable)||target.isContentEditable){
   resetPrefix();
   if(command!=='escape')return;
   if(settingsDrafts.has(target))target.value=settingsDrafts.get(target);
   normal();
   event.preventDefault();
   return;
  }
  if(target.closest(customControl))return;
  const repeatPrefix=event.repeat&&['KeyG','KeyZ','Space'].includes(event.code);
  if(wasPrefixed&&!repeatPrefix&&!event.ctrlKey&&!event.altKey&&!event.metaKey)resetPrefix();
  if(!command||repeatPrefix){
   if(event.repeat&&event.code==='Space'&&(wasPrefixed==='space'||target.matches(rowsSelector)))event.preventDefault();
   return;
  }
  const container=list(),inList=container?.contains(target),row=rows().find(item=>rowKey(item)===activeByScope.get(scope()));
  const onControl=target.closest(interactive),inTree=explorer.active(target);
  if(event.repeat&&!movement.has(command))return;
  if(command==='escape'){
   if(!wasPrefixed){
    if(range){setSelection(range.base);range=null;status();}
    else{clearSelection();normal();}
   }
  }else if(command==='prefix'||command==='branch-prefix'||command==='select'&&!inList&&!inTree&&!onControl){
   if(command==='branch-prefix'&&!inTree&&(!inList||!row))return;
   prefix=command==='prefix'?'g':command==='branch-prefix'?'z':'space';
   hint.replaceChildren(...vimPrefixCommands(prefix,Boolean(container||inTree)).map(([keys,label])=>{
    const item=document.createElement('span');
    for(const key of keys.split(' ')){
     const cap=document.createElement('kbd');cap.textContent=key;item.append(cap);
    }
    item.append(' — '+label);
    return item;
   }));
   hint.hidden=false;timer=setTimeout(resetPrefix,1100);
  }else if(command==='explorer'){
   if(!explorer.enter())return;
  }else if(wasPrefixed==='g'&&destinationByCode.get(event.code)===command){
   range=null;navigate(command);
  }else if(command==='help'){
   help();
  }else if(command==='search'){
   if(!search())return;
  }else if(inTree){
   if(!explorer.run(command,target))return;
  }else if(command==='branch'){
   const toggle=inList&&row?.querySelector('[data-action="cycle-scope-subtasks"]');
   if(!toggle||!run(command,row,{expanded:toggle.getAttribute('aria-expanded')!=='true'}))return;
  }else if(runIdeas(command,target)){
   // Use the native Enter action on the focused title button.
  }else if(command==='add'){
   if(!run(command,row))return;
  }else if(container&&movement.has(command)){
   if(!move(command))return;
  }else if(inList&&command==='range'&&row){
   if(range)range=null;
   else{
    const id=row.dataset.taskId;
    range={scope:scope(),anchor:rowKey(row),base:new Set(selection())};
    setSelection(rangeSelection([id],id,id,range.base));
    status();
   }
  }else if(inList&&command==='select'&&row&&!onControl){
   const id=row.dataset.taskId,next=new Set(selection());
   if(next.has(id))next.delete(id);else next.add(id);
   range=null;setSelection(next);status();
  }else if(container&&(groupCommands.has(command)||row&&command==='open'&&!onControl||row&&command==='subtask')){
   if(!run(command,row))return;
  }else return;
  event.preventDefault();
 });
 return {snapshot,refresh,focusList,status,resetPrefix,clearSelection,focusNormal:normal,endRange:()=>{range=null;}};
}
