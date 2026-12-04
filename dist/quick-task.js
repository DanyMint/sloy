import {maskQuickLinks,resolveQuickLinks} from './task-materials.js';
import {addDays,today} from './model.js';
import {validDay} from './wellness.js';
import {MAX_ESTIMATE_HOURS,parseTaskEstimateHours} from './planning-preferences.js';

const dates=[['сегодня',0],['завтра',1],['послезавтра',2],['today',0],['2day',0],['tomorrow',1],['2morrow',1]];
const weekNames=['неделя','week'];
const fold=value=>value.toLocaleLowerCase('ru');
const tokenPattern=()=>/(^|\s)([@#])(?:"([^"\n]+)"|([^\s"]+))(?=\s|$)/gu;
const duration=String.raw`(?:\d+\s*[hч]\s*\d+\s*(?:m|мин)|\d+(?:[,.]\d{1,2})?\s*[hч]|\d+\s*(?:m|мин))`;
const leadingEstimate=new RegExp(`^(${duration})(?=\\s|$)`,'iu');
const trailingEstimate=new RegExp(`(?:^|\\s)(${duration})$`,'iu');

function taskDate(value,day){
 const relative=dates.find(([name])=>name===fold(value));
 if(relative)return addDays(day,relative[1]);
 if(validDay(value))return value;
 const parts=value.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
 if(!parts)return '';
 const [,date,month,year=day.slice(0,4)]=parts;
 const result=year+'-'+month.padStart(2,'0')+'-'+date.padStart(2,'0');
 return validDay(result)?result:'';
}

export function parseQuickTask(value,projects,day=today(),{inlineEstimate=true}={}){
 let due='',projectId,week=false;
 let title=value.replace(tokenPattern(),(token,_space,symbol,quoted,plain)=>{
  const query=quoted??plain;
  if(symbol==='@'){
   if(weekNames.includes(fold(query))){week=true;return '';}
   const date=taskDate(query,day);
   if(!date)return token;
   due=date;
  }else{
   const matches=projects.filter(project=>fold(project.name)===fold(query));
   if(matches.length>1)throw new Error('Выберите нужный проект из подсказок.');
   if(!matches.length)return token;
   projectId=matches[0].id;
  }
  return '';
 }).trim();
 let estimate;
 if(inlineEstimate){
  const leading=leadingEstimate.exec(title),trailing=trailingEstimate.exec(title);
  if(leading&&trailing&&leading[0].length<=trailing.index)throw new Error('Укажите одну оценку: в начале или в конце названия.');
  const match=leading||trailing;
  if(match){
   estimate=parseTaskEstimateHours(match[1]);
   if(estimate===null)throw new Error(`Оценка не должна превышать ${MAX_ESTIMATE_HOURS} ч.`);
   title=(leading?title.slice(leading[0].length):title.slice(0,trailing.index)).trim();
  }
 }
 return {title,due,projectId,...(week?{week}:{}),...(estimate===undefined?{}:{estimate})};
}

export function quickTaskHTML(){
 return `<form id="quick-task-form" aria-label="Новая задача">
 <div class="quick-task-bar">
  <span aria-hidden="true">＋</span>
  <input id="quick-task-input" aria-keyshortcuts="Alt+1" aria-label="Название задачи" title="Оценка: 1h или 15m в начале или конце названия" placeholder="Новая задача…" autocomplete="off" maxlength="1000">
  <button type="button" data-quick-token="@" aria-label="Выбрать срок" title="Срок">@</button>
  <button type="button" data-quick-token="#" aria-label="Выбрать проект" title="Проект">#</button>
  <button type="submit" class="primary-button" aria-label="Добавить задачу" title="Добавить задачу · Enter">↵</button>
 </div>
 <textarea id="quick-task-description" class="field quick-task-description" aria-label="Описание задачи" aria-keyshortcuts="Alt+2" placeholder="Описание задачи…" maxlength="3000" rows="3" hidden></textarea>
 <div class="quick-task-meta">
  <span data-quick-context></span>
  <button type="button" class="text-button" data-quick-description aria-controls="quick-task-description" aria-expanded="false" title="Описание · Alt+2">Описание</button>
  <button type="button" class="text-button" data-quick-details>Все поля</button>
  <button type="button" class="text-button" data-action="close-modal">Отмена</button>
 </div>
 <div class="quick-task-options" role="group" aria-label="Подсказки" hidden></div>
 <div class="error-text" role="alert"></div>
 </form>`;
}

export function initQuickTask(form,{projects,context,submit,details}){
 const input=form.querySelector('#quick-task-input'),description=form.querySelector('#quick-task-description'),menu=form.querySelector('.quick-task-options');
 const error=form.querySelector('[role="alert"]'),label=form.querySelector('[data-quick-context]');
 const descriptionButton=form.querySelector('[data-quick-description]');
 const selected=new Map();
 function showDescription(){
  menu.hidden=true;
  description.hidden=false;
  descriptionButton.setAttribute('aria-expanded','true');
  description.focus();
 }
 descriptionButton.onclick=showDescription;
 form.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing||!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  if(event.code==='Digit1'||event.key==='1'){
   event.preventDefault();
   input.focus();
  }else if(event.code==='Digit2'||event.key==='2'){
   event.preventDefault();
   showDescription();
  }
 });
 let options=[],active=0;
 const command=()=>input.value.match(/(?:^|\s)([@#])(?:"([^"]*)|([^\s@#"]*))$/u);
 function read(value){
  const parsed=parseQuickTask(value,projects);
  return {...parsed,due:parsed.due||selected.get('@')?.id||'',projectId:parsed.projectId??selected.get('#')?.id,
   week:!!(parsed.week||selected.has('week'))};
 }
 function renderContext(){
  label.replaceChildren();
  if(!selected.has('#'))label.append(context);
  for(const [symbol,option] of selected){
   const chip=document.createElement('button');
   chip.type='button';
   chip.textContent=(symbol==='week'?'@':symbol)+' '+option.name+' ×';
   chip.setAttribute('aria-label','Убрать: '+option.name);
   chip.onclick=()=>{selected.delete(symbol);renderContext();input.focus();};
   label.append(chip);
  }
 }
 function choose(option){
  const match=command();
  if(!match)return;
  selected.set(option.week?'week':match[1],option);
  input.value=input.value.slice(0,match.index).trimEnd();
  renderContext();
  renderOptions();
  input.focus();
 }
 function renderOptions(){
  const match=command();
  menu.replaceChildren();
  menu.hidden=!match;
  options=[];
  if(!match)return;
  const [,symbol,quoted,plain]=match,query=fold(quoted??plain??'');
  const day=today();
  const date=taskDate(query,day);
  const choices=symbol==='#'?projects:[
   ...dates.map(([name,offset])=>({name,id:addDays(day,offset)})),
   ...weekNames.map(name=>({name,week:true}))
  ];
  options=choices.filter(option=>fold(option.name).includes(query));
  if(symbol==='@'&&date&&!options.length)options.push({name:query,id:date});
  active=Math.min(active,Math.max(0,options.length-1));
  if(!options.length)menu.textContent='Совпадений нет';
  for(const [index,option] of options.entries()){
   const button=document.createElement('button');
   button.type='button';
   button.textContent=option.path?option.name+' · '+option.path:option.name;
   button.setAttribute('aria-current',String(index===active));
   button.onclick=()=>choose(option);
   menu.append(button);
  }
 }
 input.oninput=()=>{active=0;error.textContent='';renderOptions();};
 input.onkeydown=event=>{
  if(menu.hidden||event.isComposing)return;
  if(event.key==='Escape'){
   event.preventDefault();
   menu.hidden=true;
  }else if(options.length&&['ArrowDown','ArrowUp'].includes(event.key)){
   event.preventDefault();
   active=(active+options.length+(event.key==='ArrowDown'?1:-1))%options.length;
   renderOptions();
   menu.children[active].scrollIntoView({block:'nearest'});
  }
 };
 for(const button of form.querySelectorAll('[data-quick-token]')){
  button.onclick=()=>{
   const match=command();
   const title=(match?input.value.slice(0,match.index):input.value).trimEnd();
   input.value=(title?title+' ':'')+button.dataset.quickToken;
   active=0;
   renderOptions();
   input.focus();
  };
 }
 let pending=false,revision=0;
 form.addEventListener('input',()=>revision++);
 async function apply(action,requireTitle=false){
  if(pending)return;
  const initial=input.value,startRevision=revision;
  try{
   const {title,links,marker}=maskQuickLinks(initial);
   const data={...read(title),description:description.value};
   if(requireTitle&&!data.title)throw new Error('Введите название.');
   if(!links.length){action(data);return;}
   pending=true;
   error.textContent='Получаем заголовок страницы…';
   const result=await resolveQuickLinks(data,links,marker);
   if(!form.isConnected||!form.closest('dialog').open||input.value!==initial||startRevision!==revision)return;
   error.textContent='';
   action(result);
  }catch(errorValue){error.textContent=errorValue.message;}
  finally{
   pending=false;
   if(error.textContent==='Получаем заголовок страницы…')error.textContent='';
  }
 }
 form.querySelector('[data-quick-details]').onclick=()=>apply(details);
 form.onsubmit=event=>{
  event.preventDefault();
  if(!menu.hidden&&options.length){
   const match=command(),option=options[active];
   const exactWeek=option.week&&match&&option.name===fold(match[2]??match[3]??'')&&input.value.slice(0,match.index).trim();
   if(!exactWeek){choose(option);return;}
  }
  apply(submit,true);
 };
 renderContext();
 input.focus();
}
