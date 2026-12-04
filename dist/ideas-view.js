import {ideaGroups,IDEA_TITLE_LIMIT,IDEA_TEXT_LIMIT} from './ideas.js';
import {ideaDestinations,ideaDestinationValue} from './idea-palette.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(action,id,label,style='secondary-button')=>`<button type="button" class="${style}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;

function row(state,{idea,target}){
 const project=state.projects.find(entry=>entry.id===idea.projectId);
 const area=idea.projectId==null&&state.areas?.find(entry=>entry.id===idea.areaId);
 const name=target?.kind==='task'?target.item.title:target?.item.name;
 const badge=project?`<span class="idea-project-tag">${esc(project.name)}</span>`:area?`<span class="idea-project-tag" title="Зона">${esc(area.name)}</span>`:'';
 return `<li class="idea-row">
  <div class="idea-row-content">
   <div class="idea-row-heading">${button('idea-edit',idea.id,esc(idea.title),'idea-title')}${badge}</div>
   ${idea.description.trim()?`<p class="idea-description">${esc(idea.description)}</p>`:''}
   ${idea.target&&!target?'<p class="form-note">Связь потеряна. Идея снова во входящих.</p>':''}
   ${target?button('idea-open-target',idea.id,`${target.kind==='task'?'Задача':'Проект'}: ${esc(name)}`,'text-button idea-target'):''}
  </div>
  <details class="idea-menu"><summary class="icon-button" aria-label="Действия: ${esc(idea.title)}" title="Действия"><span aria-hidden="true">⋯</span></summary>
   <div class="idea-actions">
    ${target?'':button('idea-to-task',idea.id,'Создать задачу','idea-menu-button')+button('idea-to-project',idea.id,'Создать проект','idea-menu-button')}
    ${button('idea-edit',idea.id,'Изменить','idea-menu-button')}${button('idea-delete',idea.id,'Удалить','idea-menu-button idea-menu-delete')}
   </div>
  </details>
 </li>`;
}
export function initIdeaMenus(view){
 const opened=()=>view.querySelectorAll('.idea-menu[open]');
 document.addEventListener('click',event=>{
  const menu=event.target.closest('.idea-menu');
  const picked=event.target.closest('.idea-actions button');
  for(const item of opened())if(item!==menu||picked)item.open=false;
  if(picked)menu?.querySelector('summary').focus({preventScroll:true});
 });
 view.addEventListener('keydown',event=>{
  const menu=event.target.closest('.idea-menu[open]');
  if(event.key!=='Escape'||!menu)return;
  event.preventDefault();event.stopPropagation();
  menu.open=false;menu.querySelector('summary').focus();
 });
}
export function ideasHTML(state){
 const {inbox,started}=ideaGroups(state);
 return `<header class="idea-heading"><div><h1>Идеи</h1><p>Записывайте идеи, не добавляя их в список задач.</p></div>
  ${button('idea-new','','+ Новая идея','primary-button')}</header>
  ${inbox.length?`<ul class="idea-list" aria-label="Входящие идеи">${inbox.map(item=>row(state,item)).join('')}</ul>`:
   '<div class="empty-state">Пока нет идей во входящих<p>Добавьте идею сейчас и решите, что с ней делать, позже.</p></div>'}
  <details class="ideas-started" data-collapse-key="ideas-started"><summary>Взяты в работу <span class="count">${started.length}</span></summary>
   ${started.length?`<ul class="idea-list" aria-label="Идеи в работе">${started.map(item=>row(state,item)).join('')}</ul>`:
    '<p class="form-note">Здесь появятся идеи, из которых создана задача или проект.</p>'}
  </details>`;
}
export function ideaForm(state,idea={}){
 const choices=ideaDestinations(state),value=idea.projectId?'project:'+idea.projectId:idea.areaId?'area:'+idea.areaId:'';
 const options=choices.map(choice=>{
  const key=ideaDestinationValue(choice);
  return `<option value="${esc(key)}" ${key===value?'selected':''}>${choice.kind==='area'?'Зона':'Проект'} · ${esc(choice.path)}</option>`;
 }).join('');
 const unavailable=value&&!choices.some(choice=>ideaDestinationValue(choice)===value)?
  `<option value="${esc(value)}" selected>${idea.projectId?'Недоступный проект':'Недоступная зона'}</option>`:'';
 return `<h2>${idea.id?'Изменить идею':'Новая идея'}</h2>
  <form id="idea-form" data-id="${esc(idea.id)}">
   <label class="form-label" for="idea-title">Название</label><input class="field" id="idea-title" name="title" maxlength="${IDEA_TITLE_LIMIT}" value="${esc(idea.title)}" required autofocus>
   <label class="form-label" for="idea-description">Описание</label><textarea class="field" id="idea-description" name="description" rows="4" maxlength="${IDEA_TEXT_LIMIT}">
${esc(idea.description)}</textarea>
   <label class="form-label" for="idea-project">Зона или проект (необязательно)</label><select class="field" id="idea-project" name="destination"><option value="">Без привязки</option>${options}${unavailable}</select>
   <div class="error-text" id="idea-error" role="alert"></div><div class="modal-actions">
    ${button('close-modal','','Отмена')}<button class="primary-button" type="submit">Сохранить идею</button>
   </div>
  </form>`;
}
export function ideaDeleteHTML(idea,native){
 return `<h2>Удалить идею?</h2><p class="modal-description">${esc(idea.title)}</p>
  <div class="hint-box">${native?'Файл идеи будет удалён из хранилища. ':'Идея будет удалена. '}Связанная задача или проект останутся.</div>
  <div class="modal-actions">${button('close-modal','','Отмена')}${button('idea-confirm-delete',idea.id,'Удалить идею','danger-button')}</div>`;
}
