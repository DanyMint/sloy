import {IDEA_TITLE_LIMIT,IDEA_TEXT_LIMIT} from './ideas.js';
import {isProjectAvailable,projectArea,projectLabel} from './domain.js';

const fold=value=>value.trim().toLocaleLowerCase().replaceAll('ё','е');
const labelFor=choice=>choice.kind==='area'?'Зона':'Проект';
export function ideaDestinations(state){
 const names=new Map(state.areas.map(area=>[area.id,area.name]));
 return [
  ...state.projects.filter(project=>isProjectAvailable(state,project)).map(project=>({
   kind:'project',id:project.id,name:project.name,
   path:[names.get(projectArea(state,project)),projectLabel(state,project.id)].filter(Boolean).join(' › ')
  })),
  ...state.areas.filter(area=>!area.archived).map(area=>({kind:'area',id:area.id,name:area.name,path:area.name}))
 ];
}
export const ideaDestinationValue=choice=>choice?choice.kind+':'+choice.id:'';
export function ideaDestinationFields(value){
 return {projectId:value?.startsWith('project:')?value.slice(8):null,areaId:value?.startsWith('area:')?value.slice(5):null};
}
export function ideaDestinationToken(value){
 const match=/(^|\s)\+((?!\s)[^+\n\r]*)$/u.exec(value);
 return match?{index:match.index,query:match[2].trim()}:null;
}
export function matchIdeaDestinations(options,query){
 const q=fold(query);
 const scored=option=>{
  const name=fold(option.name),path=fold(option.path);
  return !q?0:name===q?3:name.startsWith(q)?2:path.includes(q)?1:-1;
 };
 return options.map(option=>({option,score:scored(option)})).filter(({score})=>score>=0)
  .sort((a,b)=>b.score-a.score||a.option.path.localeCompare(b.option.path,'ru')||a.option.kind.localeCompare(b.option.kind))
  .map(({option})=>option);
}
export function ideaPaletteHTML(){
 return `<form id="idea-form" data-idea-palette aria-label="Новая идея">
  <div class="quick-task-bar">
   <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M9 18h6m-5 3h4m-5-6a6 6 0 1 1 6 0v1H9z"/></svg>
   <input id="idea-title" name="title" role="combobox" aria-label="Название идеи" aria-keyshortcuts="Alt+1" aria-controls="idea-destinations" aria-expanded="false" aria-autocomplete="list" placeholder="Новая идея…" autocomplete="off" maxlength="${IDEA_TITLE_LIMIT+256}" required autofocus>
   <button type="submit" class="primary-button" aria-keyshortcuts="Control+Enter" title="Добавить идею · Ctrl+Enter">Добавить <kbd aria-hidden="true">Ctrl+Enter</kbd></button>
  </div>
  <textarea id="idea-description" class="field quick-task-description" name="description" aria-label="Описание идеи" aria-keyshortcuts="Alt+2" placeholder="Описание идеи…" maxlength="${IDEA_TEXT_LIMIT}" rows="3" hidden></textarea>
  <div class="quick-task-meta">
   <span data-quick-context><button type="button" class="idea-destination-chip" data-idea-picker aria-controls="idea-destinations" aria-expanded="false" title="Выбрать зону или проект: +название">+ Зона или проект</button></span>
   <button type="button" class="text-button" data-idea-description aria-controls="idea-description" aria-expanded="false" title="Описание · Alt+2">Описание <kbd>Alt+2</kbd></button>
   <button type="button" class="text-button" data-action="close-modal">Отмена <kbd aria-hidden="true">Esc</kbd></button>
  </div>
  <div id="idea-destinations" class="quick-task-options" role="listbox" aria-label="Зоны и проекты" hidden></div>
  <div id="idea-destination-status" class="form-note" role="status"></div>
  <input type="hidden" name="destination">
  <div id="idea-error" class="error-text" role="alert"></div>
 </form>`;
}
export function initIdeaPalette(form,options){
 const title=form.querySelector('#idea-title'),description=form.querySelector('#idea-description'),toggle=form.querySelector('[data-idea-description]');
 const picker=form.querySelector('[data-idea-picker]'),list=form.querySelector('#idea-destinations'),announcement=form.querySelector('#idea-destination-status');
 const dest=form.elements.namedItem('destination'),error=form.querySelector('#idea-error');
 let selected=null,trigger=null,choices=[],active=0;
 function closePicker(){
  trigger=null;
  list.hidden=true;
  announcement.textContent='';
  title.setAttribute('aria-expanded','false');
  title.removeAttribute('aria-activedescendant');
  picker.setAttribute('aria-expanded','false');
 }
 function choose(choice){
  if(trigger==='text'){
   const token=ideaDestinationToken(title.value);
   if(token)title.value=title.value.slice(0,token.index).trimEnd();
  }
  selected=choice;
  dest.value=ideaDestinationValue(choice);
  picker.textContent=choice?'+ '+choice.path:'+ Зона или проект';
  picker.title=choice?labelFor(choice)+': '+choice.path:'Выбрать зону или проект: +название';
  closePicker();
  title.focus();
 }
 function render(){
  const token=trigger==='text'?ideaDestinationToken(title.value):null;
  choices=matchIdeaDestinations(options,token?.query||'').slice(0,24);
  if(trigger==='button'&&selected)choices.unshift(null);
  if(!choices.length){
   list.hidden=true;
   title.setAttribute('aria-expanded','false');
   title.removeAttribute('aria-activedescendant');
   picker.setAttribute('aria-expanded','false');
   announcement.textContent='Подходящих зон и проектов нет.';
   return;
  }
  active=Math.min(active,choices.length-1);
  list.replaceChildren(...choices.map((choice,index)=>{
   const item=document.createElement('button');
   item.type='button';item.setAttribute('role','option');item.setAttribute('aria-selected',String(index===active));
   item.id='idea-destination-'+index;item.tabIndex=-1;
   item.textContent=choice?labelFor(choice)+' · '+choice.path:'Без привязки';
   item.onclick=()=>choose(choice);
   return item;
  }));
  list.hidden=false;
  announcement.textContent='';
  title.setAttribute('aria-expanded','true');
  title.setAttribute('aria-activedescendant',list.children[active].id);
  picker.setAttribute('aria-expanded','true');
 }
 const revealDescription=()=>{
  closePicker();
  description.hidden=false;
  toggle.setAttribute('aria-expanded','true');
 };
 const submit=()=>{
  if(!list.hidden){
   error.textContent='Выберите зону или проект через Enter, либо закройте подсказки через Esc.';
   return;
  }
  form.requestSubmit();
 };
 toggle.onclick=()=>{revealDescription();description.focus();};
 picker.onclick=()=>{
  if(trigger==='button'){closePicker();return;}
  trigger='button';active=0;render();title.focus();
 };
 const update=()=>{
  error.textContent='';
  if(ideaDestinationToken(title.value)){trigger='text';active=0;render();}
  else closePicker();
 };
 title.addEventListener('input',event=>{if(!event.isComposing)update();});
 title.addEventListener('compositionend',update);
 title.addEventListener('keydown',event=>{
  if(!trigger||event.isComposing||event.keyCode===229||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  if(event.key==='Escape'){
   event.preventDefault();
   closePicker();
  }else if(!list.hidden&&event.key==='Enter'){
   event.preventDefault();choose(choices[active]);
  }else if(!list.hidden&&['ArrowDown','ArrowUp'].includes(event.key)){
   event.preventDefault();
   active=(active+choices.length+(event.key==='ArrowDown'?1:-1))%choices.length;
   render();list.children[active]?.scrollIntoView({block:'nearest'});
  }
 });
 form.addEventListener('submit',event=>{
  if(!list.hidden){
   event.preventDefault();event.stopPropagation();
   submit();
  }
 });
 return {title,description,revealDescription,submit};
}
