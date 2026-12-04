import {matchIdeaDestinations} from './idea-palette.js';
import {planHorizon,planWords} from './plan-words.js';
import {initEntityFormShortcuts} from './entity-form-shortcuts.js';
import {maskQuickLinks,resolveQuickLinks} from './task-materials.js';
import {addDays,today} from './model.js';
import {validDay} from './wellness.js';
import {MAX_ESTIMATE_HOURS,parseTaskEstimateHours} from './planning-preferences.js';

const dates=[['сегодня',0],['завтра',1],['послезавтра',2],['today',0],['2day',0],['tomorrow',1],['2morrow',1]];
const taskPlanOptions=[{name:'день',horizon:'day',label:'@d · В план дня'},{name:'неделя',horizon:'week',label:'@w · В план недели'}];
const fold=value=>value.toLocaleLowerCase('ru');
const tokenPattern=()=>/(^|\s)(@)(?:"([^"\n]+)"|([^\s"]+))(?=\s|$)/gu;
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

export function taskPlacementToken(value){
 const start=[...value.matchAll(/(?:^|\s)\+(?=\S|$)/gu)].at(-1);
 if(!start)return null;
 const at=start.index+start[0].length,tail=value.slice(at),nextAt=tail.search(/\s@(?=\S|$)/u);
 const raw=(nextAt<0?tail:tail.slice(0,nextAt)).trimEnd();
 const estimate=trailingEstimate.exec(raw);
 const query=(estimate?raw.slice(0,estimate.index):raw).trim();
 return {start:start.index,end:at+(estimate?estimate.index:raw.length),query:query.replace(/^"|"$/g,'')};
}

export function parseQuickTask(value,_destinations,day=today(),{inlineEstimate=true}={}){
 let suggestOn='';const horizons=new Set();
 let title=value.replace(tokenPattern(),(token,_space,_symbol,quoted,plain)=>{
  const query=quoted??plain,plan=planHorizon(query);
  if(plan==='quarter'||plan==='year')throw new Error('Квартал и год планируются для проектов. Для задачи используйте @d или @w.');
  if(plan){horizons.add(plan);return '';}
  const date=taskDate(query,day);
  if(!date){
   if(/^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\.\d{1,2}(?:\.\d{4})?)$/u.test(query))throw new Error('Укажите действительную дату показа.');
   return token;
  }
  if(suggestOn&&suggestOn!==date)throw new Error('Укажите одну дату показа.');
  suggestOn=date;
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
 return {title,suggestOn,projectId:undefined,...(horizons.has('day')?{day:true}:{}),...(horizons.has('week')?{week:true}:{}),...(estimate===undefined?{}:{estimate})};
}

export function quickTaskHTML(){
 return `<form id="quick-task-form" aria-label="Новая задача">
 <div class="quick-task-bar">
  <span aria-hidden="true">＋</span>
  <input id="quick-task-input" aria-keyshortcuts="Alt+1" aria-label="Название задачи" title="Место: +название · План: @d или @w · Показать с даты: @завтра · Оценка: 15m или 1h" placeholder="Новая задача…" autocomplete="off" maxlength="1000">
  <button type="button" data-quick-token="@" aria-label="Выбрать дату показа или план" title="Дата показа или план">@</button>
  <button type="button" data-quick-token="+" aria-label="Выбрать зону или проект" title="Зона или проект">+</button>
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

 const destinations=projects.map(option=>({...option,kind:option.kind||'project',path:option.path||option.name}));
 let options=[],active=0,ignoredPlacement=null;
 const placementMatches=value=>{
  const token=taskPlacementToken(value);
  return token?matchIdeaDestinations(destinations,token.query):[];
 };
 function command(){
  const value=input.value;
  const location=taskPlacementToken(value),at=/(?:^|\s)@(?:"([^"]*)|([^\s@+"]*))$/u.exec(value);
  if(value!==ignoredPlacement&&location&&(!at||location.start>at.index||placementMatches(value).length))return {...location,kind:'placement'};
  return at?{kind:'time',start:at.index,end:value.length,query:at[1]??at[2]??''}:null;
 }
 function read(value){
  if(input.value!==ignoredPlacement&&placementMatches(value).length)throw new Error('Выберите зону или проект через Enter или закройте подсказки через Esc.');
  const parsed=parseQuickTask(value,projects);
  const placement=selected.get('placement');
  const result={...parsed,suggestOn:parsed.suggestOn||selected.get('suggestOn')?.id||'',projectId:placement?.kind==='project'?placement.id:undefined};
  if(placement?.kind==='area')result.areaId=placement.id;
  if(parsed.day||selected.has('plan:day'))result.day=true;
  if(parsed.week||selected.has('plan:week'))result.week=true;
  return result;
 }
 function renderContext(){
  label.replaceChildren();
  if(!selected.has('placement'))label.append(context);
  for(const [kind,option] of selected){
   const chip=document.createElement('button');
   chip.type='button';
   chip.textContent=(kind==='placement'?'+ '+option.path:kind.startsWith('plan:')?option.label:'Показать: '+option.name)+' ×';
   chip.setAttribute('aria-label','Убрать: '+option.name);
   chip.onclick=()=>{selected.delete(kind);renderContext();input.focus();};
   label.append(chip);
  }
 }
 function choose(option){
  const match=command();
  if(!match)return;
  const kind=match.kind==='placement'?'placement':option.horizon?'plan:'+option.horizon:'suggestOn';
  selected.set(kind,option);
  input.value=(input.value.slice(0,match.start).trimEnd()+' '+input.value.slice(match.end).trimStart()).trim();
  ignoredPlacement=null;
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
  const query=fold(match.query),day=today();
  if(match.kind==='placement')options=matchIdeaDestinations(destinations,match.query).slice(0,24);
  else{
   const date=taskDate(query,day);
   options=[
    ...taskPlanOptions.filter(option=>planWords[option.horizon].some(word=>word.includes(query))),
    ...dates.filter(([name])=>name.includes(query)).map(([name,offset])=>({name,id:addDays(day,offset)}))
   ];
   if(date&&!options.length)options.push({name:query,id:date});
  }
  active=Math.min(active,Math.max(0,options.length-1));
  if(!options.length)menu.textContent='Совпадений нет';
  for(const [index,option] of options.entries()){
   const button=document.createElement('button');
   button.type='button';
   button.textContent=match.kind==='placement'?(option.kind==='area'?'Зона':'Проект')+' · '+option.path:option.label||'Показать · '+option.name;
   button.setAttribute('aria-current',String(index===active));
   button.onclick=()=>choose(option);
   menu.append(button);
  }
 }
 function update(){active=0;ignoredPlacement=null;error.textContent='';renderOptions();}
 input.oninput=event=>{if(!event.isComposing)update();};
 input.addEventListener('compositionend',update);
 input.onkeydown=event=>{
  if(menu.hidden||event.isComposing||event.keyCode===229||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  if(event.key==='Escape'){
   event.preventDefault();
   if(command()?.kind==='placement')ignoredPlacement=input.value;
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
   const match=command(),symbol=button.dataset.quickToken;
   const remove=match?.kind===(symbol==='+'?'placement':'time');
   const title=remove?(input.value.slice(0,match.start)+' '+input.value.slice(match.end)).trim():input.value.trim();
   input.value=(title?title+' ':'')+symbol;
   update();input.focus();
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
 initEntityFormShortcuts(form,{title:input,description,revealDescription:showDescription,submit:()=>apply(submit,true)});
 form.querySelector('[data-quick-details]').onclick=()=>apply(details);
 form.onsubmit=event=>{
  event.preventDefault();
  if(!menu.hidden&&options.length){
   const match=command(),option=options[active];
   const exactPlan=option.horizon&&match?.kind==='time'&&planHorizon(match.query)===option.horizon&&input.value.slice(0,match.start).trim();
   if(!exactPlan){choose(option);return;}
  }
  apply(submit,true);
 };
 renderContext();
 input.focus();
}
