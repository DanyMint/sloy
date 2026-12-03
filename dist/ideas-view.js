import {ideaGroups,IDEA_TITLE_LIMIT,IDEA_TEXT_LIMIT} from './ideas.js';
import {projectOptions} from './pages.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(action,id,label,style='secondary-button')=>`<button type="button" class="${style}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;

function card(state,{idea,target}){
 const project=state.projects.find(entry=>entry.id===idea.projectId);
 const name=target?.kind==='task'?target.item.title:target?.item.name;
 const badge=project?`<span class="idea-project-tag">${esc(project.name)}</span>`:'';
 return `<article class="idea-card" aria-label="${esc(idea.title)}">
  <div class="idea-card-heading"><h3>${esc(idea.title)}</h3>${badge}</div>
  ${idea.description.trim()?`<p class="idea-description">${esc(idea.description)}</p>`:''}
  ${idea.target&&!target?'<p class="form-note">Связанная задача или проект больше не доступны. Идея возвращена во входящие.</p>':''}
  <div class="idea-actions">${target?button('idea-open-target',idea.id,`${target.kind==='task'?'Задача':'Проект'}: ${esc(name)}`):
    button('idea-to-task',idea.id,'Создать задачу')+button('idea-to-project',idea.id,'Создать проект')}
   ${button('idea-edit',idea.id,'Изменить','text-button')}${button('idea-delete',idea.id,'Удалить','text-button')}
  </div>
 </article>`;
}
export function ideasHTML(state){
 const {inbox,started}=ideaGroups(state);
 return `<header class="idea-heading"><div><h1>Inbox идей</h1><p>Записывайте идеи, не добавляя их в список задач.</p></div>
  ${button('idea-new','','+ Новая идея','primary-button')}</header>
  <section class="idea-list" aria-label="Входящие идеи">${inbox.map(item=>card(state,item)).join('')||
    '<div class="empty-state">Пока нет идей во входящих<p>Добавьте идею сейчас и решите, что с ней делать, позже.</p></div>'}</section>
  <details class="ideas-started" data-collapse-key="ideas-started"><summary>Взяты в работу <span class="count">${started.length}</span></summary>
   <div class="idea-list">${started.map(item=>card(state,item)).join('')||'<p class="form-note">Здесь появятся идеи, из которых создана задача или проект.</p>'}</div>
  </details>`;
}
export function ideaForm(state,idea={}){
 const project=state.projects.find(item=>item.id===idea.projectId);
 let options=projectOptions(state,idea.projectId,'Без проекта');
 if(idea.projectId&&!options.includes(`value="${esc(idea.projectId)}"`)){
  options+=`<option value="${esc(idea.projectId)}" selected>${esc(project?.name||'Недоступный проект')}</option>`;
 }
 return `<h2>${idea.id?'Изменить идею':'Новая идея'}</h2>
  <form id="idea-form" data-id="${esc(idea.id)}">
   <label class="form-label" for="idea-title">Название</label><input class="field" id="idea-title" name="title" maxlength="${IDEA_TITLE_LIMIT}" value="${esc(idea.title)}" required autofocus>
   <label class="form-label" for="idea-description">Описание</label><textarea class="field" id="idea-description" name="description" rows="4" maxlength="${IDEA_TEXT_LIMIT}">
${esc(idea.description)}</textarea>
   <label class="form-label" for="idea-project">Проект (необязательно)</label><select class="field" id="idea-project" name="project">${options}</select>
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
