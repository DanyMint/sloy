import {dateFormats,formatDate,parseDate,readDateFormat} from './date-format.js';

const controls=new WeakMap();
let serial=0;
const button=(title,text)=>{
 const node=document.createElement('button');node.type='button';node.textContent=text;node.setAttribute('aria-label',title);return node;
};
const iso=date=>date.toISOString().slice(0,10);
const plus=(date,days)=>{const next=new Date(+date);next.setUTCDate(next.getUTCDate()+days);return next;};
function monthOf(value){return new Date(value.slice(0,7)+'-01T12:00:00Z');}
const monthFormat=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});

export function syncDateField(input){controls.get(input)?.sync();}
export function reportDateField(input){return (controls.get(input)?.text||input).reportValidity();}

function enhance(input){
 if(controls.has(input))return;
 const id=input.id||'sloy-date-'+(++serial);
 const wrap=document.createElement('div');wrap.className='sloy-date-field';
 input.before(wrap);wrap.append(input);
 input.classList.add('sloy-date-value');input.tabIndex=-1;input.setAttribute('aria-hidden','true');
 const text=document.createElement('input');text.type='text';text.id=id+'-display';text.className=input.className.replace('sloy-date-value','').trim();
 text.autocomplete='off';text.spellcheck=false;
 const label=input.labels?.[0];if(label)label.htmlFor=text.id;
 text.setAttribute('aria-label',input.getAttribute('aria-label')||label?.textContent.trim()||'Дата');
 const trigger=button('Открыть календарь','');
 trigger.className='sloy-date-trigger';trigger.innerHTML='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/></svg>';
 trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',id+'-calendar');
 const popup=document.createElement('div');popup.id=id+'-calendar';popup.className='sloy-date-calendar';popup.hidden=true;popup.setAttribute('role','group');popup.setAttribute('aria-label','Календарь');
 wrap.append(text,trigger,popup);
 let month,activeDay,updating=false;
 const required=input.required;
 input.required=false;
 const header=()=>dateFormats[readDateFormat()];
 function sync(){
  text.value=formatDate(input.value);text.placeholder=header();
  text.setCustomValidity('');text.removeAttribute('aria-invalid');
 }
 function close(focus=false){popup.hidden=true;trigger.setAttribute('aria-expanded','false');if(focus)trigger.focus();}
 function permitted(value){return !!formatDate(value)&&(!input.min||value>=input.min)&&(!input.max||value<=input.max);}
 function validation(value){
  if(value===null)return 'Введите дату в формате '+header()+'.';
  if(!value&&required)return 'Укажите дату.';
  if(value&&!permitted(value))return 'Дата вне допустимого диапазона.';
  return '';
 }
 function set(value){
  updating=true;input.value=value;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));updating=false;
 }
 text.addEventListener('input',()=>{
  const value=parseDate(text.value),error=validation(value);
  text.setCustomValidity(error);if(error)text.setAttribute('aria-invalid','true');else text.removeAttribute('aria-invalid');
  if(!error)set(value);
 });
 input.addEventListener('input',()=>{if(!updating)sync();});
 input.addEventListener('change',()=>{if(!updating)sync();});
 function draw(focus){
  const head=document.createElement('div');head.className='sloy-date-cal-header';
  const prev=button('Предыдущий месяц','‹'),next=button('Следующий месяц','›');
  prev.disabled=month.getUTCFullYear()===1&&month.getUTCMonth()===0;
  next.disabled=month.getUTCFullYear()===9999&&month.getUTCMonth()===11;
  const title=document.createElement('span');title.textContent=monthFormat.format(month);title.setAttribute('aria-live','polite');
  head.append(prev,title,next);
  function move(delta){
   activeDay=null;month.setUTCMonth(month.getUTCMonth()+delta);
   draw(delta<0?'prev':'next');
  }
  prev.onclick=()=>move(-1);next.onclick=()=>move(1);
  const grid=document.createElement('div');grid.className='sloy-date-cal-grid';
  for(const day of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']){const label=document.createElement('span');label.textContent=day;grid.append(label);}
  const start=plus(month,-((month.getUTCDay()+6)%7));
  for(let i=0;i<42;i++){
   const day=plus(start,i),value=iso(day),inMonth=day.getUTCMonth()===month.getUTCMonth();
   const cell=button(formatDate(value),String(day.getUTCDate()));
   cell.disabled=!permitted(value);cell.dataset.calendarDay=value;cell.tabIndex=-1;
   cell.classList.toggle('is-adjacent',!inMonth);
   cell.setAttribute('aria-pressed',String(value===input.value));
   cell.onclick=()=>{set(value);sync();close(true);};
   grid.append(cell);
  }
  const day=[...grid.querySelectorAll('button:enabled')].find(cell=>cell.dataset.calendarDay===activeDay)
   ||grid.querySelector('[aria-pressed=true]:enabled')||grid.querySelector('button:not(.is-adjacent):enabled');
  if(day)day.tabIndex=0;
  popup.replaceChildren(head,grid);
  if(focus==='prev') (prev.disabled?next:prev).focus();
  if(focus==='next') (next.disabled?prev:next).focus();
  if(focus==='day')(day||next).focus();
 }
 trigger.addEventListener('click',()=>{
  if(!popup.hidden){close();return;}
  const value=input.value||input.max||input.min||iso(new Date());
  activeDay=null;month=monthOf(value);popup.hidden=false;trigger.setAttribute('aria-expanded','true');draw('day');
 });
 wrap.addEventListener('keydown',event=>{
  if(popup.hidden)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
  const day=event.target.dataset.calendarDay,delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
  if(!day||!delta)return;
  event.preventDefault();event.stopPropagation();
  const next=iso(plus(new Date(day+'T12:00:00Z'),delta));
  if(!permitted(next))return;
  activeDay=next;month=monthOf(next);draw('day');
 });
 wrap.addEventListener('focusout',event=>{
  if(wrap.contains(event.relatedTarget))return;
  setTimeout(()=>{if(!wrap.contains(document.activeElement))close();},0);
 });
 const syncEnabled=()=>{
  const inactive=input.disabled||!!wrap.closest('[hidden],details:not([open])');
  if(text.disabled!==inactive)text.disabled=inactive;
  if(trigger.disabled!==inactive)trigger.disabled=inactive;
  if(inactive&&!popup.hidden)close();
 };
 controls.set(input,{sync,text,syncEnabled});
 sync();syncEnabled();
 input.form?.addEventListener('reset',()=>queueMicrotask(sync));
}
export function initDateFields(root=document.body){
 const check=()=>{
  for(const input of root.querySelectorAll('input[type="date"]')){
   enhance(input);controls.get(input).syncEnabled();
  }
 };
 check();
 new MutationObserver(check).observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','open','disabled']});
}
