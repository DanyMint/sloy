import {isProjectArchived,isTaskActive,projectAncestors} from './domain.js';

export function workspaceSearchResults(state,query){
 const terms=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 const areas=new Map(state.areas.map(area=>[area.id,area.name]));
 const projects=new Map(state.projects.map(project=>[project.id,project]));
 const projectPath=id=>{
  const project=projects.get(id);
  if(!project)return '';
  return [areas.get(project.areaId),...projectAncestors(state,project,projects).reverse().map(item=>item.name),project.name].filter(Boolean).join(' / ');
 };
 const entries=[
  ...state.projects.filter(project=>!isProjectArchived(state,project)).map(project=>({kind:'project',id:project.id,label:project.name,path:projectPath(project.id),type:'Проект'})),
  ...state.areas.map(area=>({kind:'area',id:area.id,label:area.name,path:'',type:'Зона'})),
  ...state.tasks.filter(task=>isTaskActive(state,task)).map(task=>({kind:'task',id:task.id,label:task.title,path:projectPath(task.projectId)||areas.get(task.areaId)||'Inbox',type:'Задача'}))
 ];
 const normalized=query.trim().toLocaleLowerCase();
 return entries.filter(entry=>terms.every(term=>[entry.label,entry.path,entry.type].join(' ').toLocaleLowerCase().includes(term)))
  .sort((a,b)=>Number(b.label.toLocaleLowerCase().startsWith(normalized))-Number(a.label.toLocaleLowerCase().startsWith(normalized))).slice(0,40);
}

export function workspaceSearchKey(event,inResults){
 if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
 const {code}=event;
 if(code==='Escape')return 'close';
 if(code==='ArrowDown'||inResults&&code==='KeyJ')return 'down';
 if(code==='ArrowUp'||inResults&&code==='KeyK')return 'up';
 if(code==='Enter'||code==='NumpadEnter'||inResults&&code==='KeyL')return 'open';
 if(inResults&&code==='Slash')return 'edit';
}

export function showWorkspaceSearch(openModal,closeModal,find,open){
 openModal('<div class="workspace-search"><h2 id="workspace-search-title">Поиск</h2><input type="search" class="field" role="combobox" aria-label="Поиск проектов, зон и задач" aria-controls="workspace-search-results" aria-expanded="true" aria-autocomplete="list" placeholder="Проект, зона или задача" autocomplete="off"><div id="workspace-search-results" role="listbox" aria-label="Результаты поиска"></div><p class="form-note workspace-search-empty" role="status" hidden>Ничего не найдено</p><div class="workspace-search-keys"><span><kbd>Tab</kbd> К результатам</span><span><kbd>j</kbd> <kbd>k</kbd> Выбор</span><span><kbd>l</kbd> <kbd>Enter</kbd> Открыть</span><span><kbd>/</kbd> К запросу</span><span><kbd>Esc</kbd> Закрыть</span></div></div>');
 const panel=document.querySelector('.workspace-search'),input=panel.querySelector('input'),list=panel.querySelector('[role=listbox]');
 let results=[],index=0;
 function highlight(next){
  index=next;
  const option=list.children[index];
  for(const [i,row] of [...list.children].entries()){
   const active=i===index;
   row.tabIndex=active?0:-1;
   row.setAttribute('aria-selected',String(active));
  }
  if(option){
   input.setAttribute('aria-activedescendant',option.id);
   option.scrollIntoView({block:'nearest'});
  }else{
   input.removeAttribute('aria-activedescendant');
  }
 }
 function render(){
  results=find(input.value);
  list.replaceChildren(...results.map((result,i)=>{
   const row=document.createElement('div'),name=document.createElement('strong'),type=document.createElement('span'),path=document.createElement('small');
   row.id='workspace-search-result-'+i;row.setAttribute('role','option');
   name.textContent=result.label;type.textContent=result.type;path.textContent=result.path;
   row.append(name,type,path);
   row.addEventListener('click',()=>open(result));
   return row;
  }));
  panel.querySelector('.workspace-search-empty').hidden=results.length>0;
  highlight(0);
 }
 input.addEventListener('input',render);
 input.addEventListener('focus',()=>highlight(0));
 panel.addEventListener('keydown',event=>{
  const inResults=event.target.parentElement===list;
  if(!inResults&&event.target!==input)return;
  const command=workspaceSearchKey(event,inResults);
  if(!command||!results.length&&!['close','edit'].includes(command))return;
  event.preventDefault();
  if(command==='close')closeModal();
  else if(command==='edit')input.focus();
  else if(command==='open'){if(!event.repeat)open(results[index]);}
  else{
   const next=inResults?Math.min(results.length-1,Math.max(0,index+(command==='down'?1:-1))):0;
   highlight(next);list.children[next].focus({preventScroll:true});
  }
 });
 render();input.focus();
}
