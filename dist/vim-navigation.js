import {journalBlockTarget} from './journal-navigation.js';
import {insideCollapsedCompletedTasks} from './task-rows.js';

export const VIM_HELP_BUTTON_KEY='sloy-vim-help-button';
const editable='input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
const interactive='button,a[href],summary,[role="button"],[role="link"],[role="checkbox"]';
const customControl='[role="combobox"],[role="listbox"],[role="slider"],[role="spinbutton"],[role="tab"],[role="grid"],[role="tree"],[data-vim-ignore]';
const layers='dialog[open],.idea-menu[open],#task-context-menu,#project-context-menu,#select-menu-popup,[data-weekly-menu][open],#task-filter-menu[open] .weekly-filter-label';
const rowsSelector='[data-task-menu-row]';
const listSelector='[data-vim-list]';
const journalBlockSelector='[data-journal-vim-block]';
const journalMoves=new Map([['KeyH','journal-prev'],['KeyL','journal-next'],['KeyJ','journal-finer'],['KeyK','journal-broader']]);
const journalBlocks=[
 ['KeyH','left','h','Блок слева'],['KeyJ','down','j','Блок ниже'],
 ['KeyK','up','k','Блок выше'],['KeyL','right','l','Блок справа'],
];
const journalBlockByCode=new Map(journalBlocks.map(([code,direction])=>[code,'journal-block-'+direction]));
const projectRowsSelector='[data-action="select-focus"][data-kind="project"]:not(:disabled)';
const focusLists=new Set(['planner-source','planner-overdue','planner-focus','quarter-source','quarter-focus','year-projects']);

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
 ['complete','x','Завершить задачу или группу; вернуть выполненные в работу','KeyX'],
 ['move','m','Переместить задачи','KeyM'],
 ['plan','p','Запланировать задачи','KeyP'],
 ['undo','Ctrl+Z','Отменить последнее изменение']
];
const destinations=[
 ['today','g t','Сегодня','KeyT'],
 ['day','g d','Текущий день в Journal','KeyD'],
 ['week','g w','Текущая неделя в Journal','KeyW'],
 ['quarter','g q','Текущий квартал в Journal','KeyQ'],
 ['year','g y','Текущий год в Journal','KeyY'],
 ['projects','g p','Проекты','KeyP'],
 ['habits','g h','Привычки','KeyH']
];
const byCode=new Map(listCommands.filter(command=>command[3]).map(([id,,,code])=>[code,id]));
const destinationByCode=new Map(destinations.map(([id,,,code])=>[code,id]));
const movement=new Set(['up','down','left','right','first','last']);
const groupCommands=new Set(['move','plan','complete']);
const visible=node=>!!node?.getClientRects().length&&!node.closest('[inert]')&&!insideCollapsedCompletedTasks(node);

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
  section('global','Везде',[...destinations,['search','/','Поиск проектов, зон и задач'],['explorer','Space e','Дерево проектов из Normal'],['help','?','Показать команды'],['escape','Esc','Закрыть верхний слой или вернуться в Normal'],['add','a','Создать задачу вне дерева и раздела идей'],['add-idea','i','Записать идею, не покидая экран']])+
  '<div class="vim-help-context">'+section('tree','Дерево проектов',[['move','j / k','Следующая или предыдущая строка'],['parent','h','Перейти к родителю'],['branch','z a','Свернуть или развернуть ветвь'],['edges','g g / G','Первая или последняя строка'],['open','l / Enter','Открыть проект или зону'],['add','a','Создать проект или подпроект']])+
  section('planner','Journal',[['date','Shift+h / Shift+l','Предыдущий или следующий период'],['scale','Shift+j / Shift+k','К меньшему или большему периоду'],['blocks-horizontal','Ctrl+w h / Ctrl+w l','Перейти к блоку слева или справа'],['blocks-vertical','Ctrl+w j / Ctrl+w k','Перейти к блоку ниже или выше'],['focus','Tab','Перейти к нужному списку'],['move','j / k','Перемещаться внутри списка'],['toggle-focus','f','Добавить в фокус или убрать; курсор следует за элементом']])+
  section('ideas','Идеи',[['move','j / k','Следующая или предыдущая видимая идея'],['open','Enter','Открыть идею'],['add','a','Создать идею']])+
  section('search','Результаты поиска',[['focus','Tab','Перейти к результатам'],['move','j / k','Выбрать результат'],['open','l / Enter','Открыть результат'],['edit','/','Вернуться к запросу'],['close','Esc','Закрыть поиск']])+'</div></div>'+
  '<p class="vim-help-note vim-help-example">В браузере <kbd>Ctrl+w</kbd> может закрыть вкладку. Для перехода между блоками используйте <kbd>Tab</kbd>.</p><p class="vim-help-note vim-help-example">В плане Journal откройте меню задачи через <kbd>Shift</kbd>+<kbd>F10</kbd> и выберите «Добавить в открытый план» с указанной датой. В квартале так подписана стрелка добавления проекта; <kbd>Enter</kbd> на ней добавляет проект. <kbd>p</kbd> по-прежнему открывает выбор плана.</p><p class="vim-help-note vim-help-example">Рамка отмечает активную строку, заливка — выделение. Отметьте задачи клавишей <kbd>Space</kbd>, затем нажмите <kbd>m</kbd> и выберите назначение. <kbd>Ctrl+Z</kbd> отменяет перенос.</p></div>';
}

export function vimKey(event,prefix=''){
 if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.altKey||event.metaKey)return;
 const {code,shiftKey,ctrlKey}=event;
 if(ctrlKey){
  if(shiftKey)return;
  if(code==='KeyW')return 'journal-window-prefix';
  return prefix==='window'?journalBlockByCode.get(code):undefined;
 }
 if(prefix==='window'&&code!=='Escape')return !shiftKey?journalBlockByCode.get(code):undefined;
 if(code==='Escape')return 'escape';
 if(code==='Slash')return shiftKey?'help':'search';
 if(shiftKey)return code==='KeyG'?'last':!prefix?journalMoves.get(code):undefined;
 if(prefix==='space')return code==='KeyE'?'explorer':undefined;
 if(prefix==='z')return code==='KeyA'?'branch':undefined;
 if(prefix)return code==='KeyG'?'first':destinationByCode.get(code);
 if(code==='Enter'||code==='NumpadEnter')return 'open';
 if(code==='Space')return 'select';
 if(code==='KeyF')return 'toggle-focus';
 if(code==='KeyI')return 'add-idea';
 return code==='KeyG'?'prefix':code==='KeyZ'?'branch-prefix':byCode.get(code);
}

export function vimPrefixCommands(prefix,hasRows=false){
 if(prefix==='space')return [['Space e','Дерево проектов']];
 if(prefix==='window')return journalBlocks.map(([,,letter,label])=>['Ctrl+w '+letter,label]);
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

export function initVimNavigation({scope,selection,setSelection,run,navigate,help,search,hint,explorer,journalActive=()=>false,moveJournal=()=>false}){
 const cursors=new Map(),lastListByScope=new Map(),lastJournalBlockByScope=new Map(),lastJournalPaneByScope=new Map(),settingsDrafts=new WeakMap();
 let range=null,prefix='',timer;
 const shownList=node=>visible(node)&&!node.closest('details:not([open])');
 const lists=()=>[...document.querySelectorAll('main '+listSelector)].filter(shownList);
 const listName=container=>container.dataset.vimList;
 const listKey=container=>JSON.stringify([scope(),listName(container)]);
 const list=(target=document.activeElement)=>{
  const shown=lists(),closest=target?.closest(listSelector);
  return shown.includes(closest)?closest:shown.find(container=>listName(container)===lastListByScope.get(scope()))||
   shown.find(container=>listName(container)==='planner-source')||shown[0];
 };
 const projects=container=>['quarter-source','quarter-focus','year-projects'].includes(container?.dataset.vimList);
 const rowSelector=container=>projects(container)?projectRowsSelector:rowsSelector;
 const rowKey=row=>row?.matches(projectRowsSelector)?row.dataset.id:row?.closest('[data-task-list]')?.dataset.taskList+'|'+row?.dataset.taskId;
 const rows=container=>[...container?.querySelectorAll(rowSelector(container))||[]].filter(row=>visible(row)&&row.closest(listSelector)===container);
 const resetPrefix=()=>{
  prefix='';clearTimeout(timer);hint.hidden=true;
 };
 const status=()=>{
  const selected=selection();
  for(const container of lists()){
   if(projects(container))continue;
   const count=container.parentElement.querySelector('[data-vim-count]');
   if(count)count.textContent='Выбрано: '+selected.size;
   for(const row of container.querySelectorAll(rowsSelector))row.classList.toggle('is-task-selected',selected.has(row.dataset.taskId));
  }
 };
 function activate(container,row,{focus=false,scroll=false}={}){
  const key=listKey(container);
  if(row)cursors.set(key,rowKey(row));
  for(const item of container.querySelectorAll(rowSelector(container))){
   if(item.closest(listSelector)===container)item.classList.toggle('is-vim-active',item===row);
  }
  if(focus&&(row||container)!==document.activeElement)(row||container).focus({preventScroll:true});
  if(scroll)row?.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 const journalBlocksInView=()=>[...document.querySelectorAll('#planner-view '+journalBlockSelector)].filter(visible);
 const journalRegion=element=>element?.closest(journalBlockSelector);
 const journalBlock=element=>journalRegion(element)?.dataset.journalVimBlock;
 const listInBlock=block=>block?.matches(listSelector)?block:block?.querySelector(listSelector);
 function focusJournalBlock(id){
  const block=journalBlocksInView().find(item=>item.dataset.journalVimBlock===id);
  if(!block)return false;
  const pane=listInBlock(block);
  const last=shownList(pane)?cursors.get(listKey(pane)):null;
  const shown=shownList(pane)?rows(pane):[];
  const row=shown.find(item=>rowKey(item)===last)||shown[0];
  if(row)activate(pane,row,{focus:true,scroll:true});
  else{
   const target=block.querySelector(':scope > summary,button[aria-current="page"],button[aria-pressed="true"]')||(shownList(pane)?pane:block);
   target.focus({preventScroll:true});
   target.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  return true;
 }
 function shiftJournalBlock(direction){
  const blocks=journalBlocksInView().map(block=>{
   const {top,right,bottom,left}=block.getBoundingClientRect();
   return {id:block.dataset.journalVimBlock,top,right,bottom,left};
  });
  const key=scope(),active=journalBlock(document.activeElement)||lastJournalBlockByScope.get(key)||'calendar';
  const next=journalBlockTarget(blocks,active,direction,lastJournalPaneByScope.get(key));
  if(next)focusJournalBlock(next);
 }
 function moveJournalControl(region,target,command){
  if(!['left','right'].includes(command)||!['path','calendar'].includes(region?.dataset.journalVimBlock))return false;
  const buttons=[...region.querySelectorAll('button[data-action="period-type"],button[data-action="select-period"],button[data-action="well-day"]')].filter(visible);
  if(!buttons.length)return false;
  const index=buttons.indexOf(target.closest('button'));
  const next=index<0?buttons[0]:buttons[Math.max(0,Math.min(buttons.length-1,index+(command==='left'?-1:1)))];
  next.focus({preventScroll:true});next.scrollIntoView({block:'nearest',inline:'nearest'});
  return true;
 }
 function snapshot(){
  const containers=lists(),target=document.activeElement,owner=target?.closest(listSelector);
  if(!containers.length)return null;
  const region=journalActive()?journalRegion(target):null;
  const owned=containers.includes(owner)&&(!region||region.contains(owner));
  const row=owned?target.closest(rowSelector(owner)):null;
  return {scope:scope(),idsByList:new Map(containers.map(container=>[listName(container),rows(container).map(rowKey)])),
   owned,owner:owned?listName(owner):undefined,
   rowId:rowKey(row),
   control:row&&row!==target?[...row.querySelectorAll(interactive)].indexOf(target):-1,
   block:region?.dataset.journalVimBlock,focused:target};
 }
 function refresh(before,{restore=false}={}){
  const sameScope=before?.scope===scope();
  for(const container of lists()){
   const key=listKey(container),shown=rows(container),ids=shown.map(rowKey);
   const focused=document.activeElement,lostFocus=focused===document.body||focused===container||!visible(focused);
   const active=cursors.get(key),id=recoverActiveId(sameScope?before.idsByList.get(listName(container))||[]:[],ids,active);
   // The quarter transfer action restores keyboard focus itself when a button disappears.
   const detachedTransfer=projects(container)&&before?.focused?.matches(projectRowsSelector)&&!ids.includes(before.rowId);
   const takeFocus=sameScope&&before.owned&&before.owner===listName(container)&&!detachedTransfer&&(lostFocus||restore&&focused===before.focused);
   const row=shown.find(item=>rowKey(item)===id);
   if(range?.scope===key&&!ids.includes(range.anchor))range=null;
   activate(container,row,{focus:takeFocus,scroll:takeFocus});
   if(takeFocus&&!restore&&id===before.rowId&&before.control>=0){
    const control=row?.querySelectorAll(interactive)[before.control];
    if(visible(control)&&!control.disabled)control.focus({preventScroll:true});
   }
  }
  if(sameScope&&!before.owned&&before.block&&!before.focused.closest(editable)&&document.activeElement===document.body)focusJournalBlock(before.block);
  if(range&&!lists().some(container=>range.scope===listKey(container)))range=null;
  status();
 }
 function move(command,container,fromPane){
  const shown=rows(container),row=shown.find(item=>rowKey(item)===cursors.get(listKey(container)));
  const index=shown.indexOf(row);
  if(index<0)return false;
  let target;
  if(fromPane&&(command==='up'||command==='down'))target=row;
  else if(command==='left'||command==='right'){
   if(projects(container))return false;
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
  activate(container,target,{focus:true,scroll:true});
  if(range?.scope===listKey(container)&&['up','down'].includes(command)){
   const keys=rangeSelection(shown.map(rowKey),range.anchor,rowKey(target),[]);
   setSelection(new Set([...range.base,...shown.filter(item=>keys.has(rowKey(item))).map(item=>item.dataset.taskId)]));
   status();
  }
  return true;
 }
 function followJournalFocus(id,names){
  const shown=lists();
  const targets=names.map(name=>shown.find(container=>listName(container)===name)).filter(Boolean);
  for(const container of targets){
   const row=rows(container).find(item=>(projects(container)?item.dataset.id:item.dataset.taskId)===id);
   if(row){activate(container,row,{focus:true,scroll:true});return true;}
  }
  if(targets[0]){
   activate(targets[0],null,{focus:true});
   targets[0].scrollIntoView({block:'nearest',inline:'nearest'});
  }
  return false;
 }
 function focusList(id){
  const container=list();
  if(!container)return false;
  const shown=rows(container);
  activate(container,shown.find(row=>id?row.dataset.taskId===id:rowKey(row)===cursors.get(listKey(container)))||shown[0],{focus:true,scroll:true});
  return true;
 }
 document.addEventListener('focusin',event=>{
  resetPrefix();
  if(event.target.matches('#settings-view input[type=text],#settings-view input[type=password],#settings-view input:not([type]),#settings-view textarea'))settingsDrafts.set(event.target,event.target.value);
  const block=journalActive()&&journalBlock(event.target);
  if(block){
   lastJournalBlockByScope.set(scope(),block);
   if(block==='source'||block==='focus')lastJournalPaneByScope.set(scope(),block);
  }
  const container=event.target.closest(listSelector);
  if(!visible(container))return;
  lastListByScope.set(scope(),listName(container));
  if(event.target===container&&!listName(container)&&!container.contains(event.relatedTarget))focusList();
  else{
   const row=event.target.closest(rowSelector(container));
   if(visible(row))activate(container,row);
  }
 });
 window.addEventListener('blur',resetPrefix);
 document.addEventListener('compositionstart',resetPrefix);
 document.addEventListener('toggle',event=>{
  if(event.target.open&&event.target.matches('dialog,[data-weekly-menu],#task-filter-menu'))resetPrefix();
  if(event.target.matches('details')&&event.target.closest(listSelector))refresh(null);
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
  if(command==='add-idea'){
   if(!event.repeat&&run(command))event.preventDefault();
   return;
  }
  if(target.closest(customControl))return;
  const repeatPrefix=event.repeat&&['KeyG','KeyZ','Space'].includes(event.code);
  if(wasPrefixed&&!repeatPrefix&&!event.ctrlKey&&!event.altKey&&!event.metaKey)resetPrefix();
  if(!command||repeatPrefix){
   if(event.repeat&&event.code==='Space'&&(wasPrefixed==='space'||target.matches(rowsSelector)))event.preventDefault();
   return;
  }
  const region=journalActive()?journalRegion(target):null,owner=target.closest(listSelector);
  const container=region?(region.contains(owner)&&shownList(owner)?owner:null):list(target);
  const inList=container?.contains(target),projectList=projects(container);
  const row=rows(container).find(item=>rowKey(item)===cursors.get(listKey(container)));
  const onControl=target.closest(interactive),inTree=explorer.active(target),inJournal=journalActive()&&(target===document.body||!!target.closest('main'))&&!inTree;
  if(command==='journal-window-prefix'){
   if(!inJournal)return;
   if(event.repeat){event.preventDefault();return;}
  }
  if(event.repeat&&!movement.has(command)&&!['journal-prev','journal-next'].includes(command))return;
  if(command==='escape'){
   if(!wasPrefixed){
    if(range){setSelection(range.base);range=null;status();}
    else{clearSelection();normal();}
   }
  }else if(command==='journal-window-prefix'||command==='prefix'||command==='branch-prefix'||command==='select'&&!inList&&!inTree&&!onControl){
   if(command==='branch-prefix'&&!inTree&&(!inList||!row))return;
   prefix=command==='journal-window-prefix'?'window':command==='prefix'?'g':command==='branch-prefix'?'z':'space';
   hint.replaceChildren(...vimPrefixCommands(prefix,Boolean(container||inTree)).map(([keys,label])=>{
    const item=document.createElement('span');
    for(const key of keys.split(' ')){
     const cap=document.createElement('kbd');cap.textContent=key;item.append(cap);
    }
    item.append(' — '+label);
    return item;
   }));
   hint.hidden=false;timer=setTimeout(resetPrefix,1100);
  }else if(command.startsWith('journal-block-')){
   if(!inJournal)return;
   resetPrefix();
   shiftJournalBlock(command.slice('journal-block-'.length));
  }else if(command.startsWith('journal-')){
   if(!inJournal)return;
   const block=journalBlock(target);
   if(moveJournal(command)){
    if(block){if(!focusJournalBlock(block)&&!focusJournalBlock('calendar'))normal();}
    else normal();
   }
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
  }else if(command==='toggle-focus'){
   if(!inJournal||!inList||!row?.contains(target)||!focusLists.has(listName(container))||
    !run(command,row,{list:listName(container)}))return;
   range=null;
  }else if(moveJournalControl(region,target,command)){
   // The period path and calendar have their own horizontal controls.
  }else if(container&&movement.has(command)){
   if(projectList&&!inList||!move(command,container,target===container&&!!listName(container)))return;
  }else if(projectList){
   // Project transfer controls keep native Enter, Space and Tab behavior.
   return;
  }else if(inList&&command==='range'&&row){
   if(range)range=null;
   else{
    const id=row.dataset.taskId;
    range={scope:listKey(container),anchor:rowKey(row),base:new Set(selection())};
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
 return {snapshot,refresh,focusList,followJournalFocus,status,resetPrefix,clearSelection,focusNormal:normal,focusJournalBlock,endRange:()=>{range=null;}};
}
