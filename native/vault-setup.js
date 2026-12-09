import {defaults} from './codec.js';
import {knowledgeSettingsHTML,updateKnowledgeMode,knowledgeRulesFromForm} from './knowledge-ui.js';
import {vaultProgressHTML} from './vault-progress-ui.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fields={
 areas:'Зоны',projects:'Проекты',attachments:'Вложения',habits:'Определения привычек',
 habitRecords:'Записи привычек',journals:'Дневник и планы',createdProperty:'Свойство даты создания',timezone:'Часовой пояс'
};
const statusLabels={
 valid:'Настройки прочитаны из sloy.json',
 missing:'Файл sloy.json не найден',
 invalid:'sloy.json требует проверки',
 unreadable:'Не удалось прочитать sloy.json',
 unknown:'Наличие sloy.json не подтверждено'
};
export function chooseSetupMode(inspection,saveManifest=false){
 if(inspection.source==='empty'&&inspection.manifestStatus==='missing')return 'initialize';
 return saveManifest&&inspection.manifestStatus==='missing'?'saveManifest':'local';
}
export function setupFieldsHTML(f){
 return `<div class="native-grid">${Object.entries(fields).map(([id,label])=>`<label>${label}<input name="${id}" class="field" value="${esc(f[id])}" required></label>`).join('')}</div>${knowledgeSettingsHTML(f)}`;
}
function formFolders(form){
 const v=new FormData(form),f={...defaults};
 for(const key of Object.keys(defaults))if(typeof defaults[key]==='string')f[key]=String(v.get(key)??'').trim();
 f.knowledgeTypes=knowledgeRulesFromForm(v);
 return f;
}
function summary(f){
 return `<dl><div><dt>Задачи</dt><dd>Tasks/</dd></div><div><dt>Дневник</dt><dd>${esc(f.journals)}/Daily/</dd></div><div><dt>Формат дат</dt><dd>ГГГГ-ММ-ДД</dd></div><div><dt>Типы Knowledge</dt><dd>${f.knowledgeMode==='properties'?'По свойству '+esc(f.knowledgeTypeProperty):'По папкам'}</dd></div></dl>`;
}
function setupContent(inspection){
 const {source,name,folders,warnings,manifestStatus}=inspection,empty=source==='empty',review=source==='review';
 const intro=empty?'В папке ещё нет структуры Sloy.':source==='manifest'?'Мы нашли настройки для этой папки.':source==='legacy'?'Мы нашли признаки существующей структуры.':'Проверьте настройки перед подключением.';
 const origin=empty?'Предлагаем настройки по умолчанию':source==='legacy'?'Настройки подобраны по существующим заметкам':statusLabels[manifestStatus];
 const callout=empty?'Структуру создадим после подтверждения.':'Заметки не изменятся.';
 const hint=empty?'Настройки сохраним в корне в sloy.json.':manifestStatus==='valid'?'Настройки можно проверить; правки будут действовать только на этом устройстве.':'Проверьте правила перед подключением. Существующие файлы будут сохранены.';
 const button=empty?'Создать структуру и подключить':'Подключить '+name;
 return `<form id="vault-layout-form"><p class="vault-layout-intro">${intro}</p>
  <div class="vault-layout-card"><h3>${esc(name)}</h3><p class="vault-layout-origin" data-found="${manifestStatus==='valid'}">${origin}</p></div>
  <div class="vault-layout-card vault-layout-summary"><h3>Структура</h3><div data-layout-summary>${summary(folders)}</div>
   <details data-layout-rules><summary>Все папки и правила</summary>${setupFieldsHTML(folders)}</details></div>
  ${warnings?.length?`<details class="vault-layout-card vault-layout-warnings" ${review||source==='manifest'?'open':''}><summary>Что проверить · ${warnings.length}</summary><ul>${warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></details>`:''}
  <div class="vault-layout-callout"><strong>${callout}</strong><p>${hint}</p></div>
  ${review?`<label class="vault-layout-confirm"><input type="checkbox" data-layout-reviewed required> Я проверил настройки и хочу подключить папку</label>`:''}
  ${!empty&&manifestStatus==='missing'?`<label class="vault-layout-confirm"><input type="checkbox" data-layout-share> Создать sloy.json с подтверждёнными настройками для других устройств</label>`:''}
  <p class="form-note vault-layout-status" data-layout-status role="status"></p>
  ${vaultProgressHTML('layout')}
  <div class="vault-setup-actions"><button class="primary-button" type="submit">${esc(button)}</button><button class="secondary-button" type="button" data-layout-edit>Изменить настройки</button></div></form>`;
}

export function showVaultSetup({inspect,apply}){
 const dialog=document.createElement('dialog');
 dialog.id='vault-layout-setup';
 dialog.setAttribute('aria-labelledby','vault-layout-title');
 dialog.innerHTML='<header><button class="text-button" type="button" data-layout-back aria-label="Назад">‹</button><strong>Подключение хранилища</strong><span>Шаг 2 из 2</span></header><section><h2 id="vault-layout-title">Папки и даты</h2><div data-layout-body></div></section>';
 document.body.append(dialog);
 dialog.showModal();
 const body=dialog.querySelector('[data-layout-body]');
 const back=dialog.querySelector('[data-layout-back]');
 let closed=false,applying=false;
 return new Promise(resolve=>{
  const finish=result=>{if(closed)return;closed=true;dialog.close();dialog.remove();resolve(result);};
  back.onclick=()=>{if(!applying)finish(false);};
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(!applying)finish(false);});
  const run=async()=>{
   body.innerHTML='<p class="vault-layout-intro" role="status">Проверяем папку и читаем настройки…</p>';
   let inspection;
   try{inspection=await inspect();}catch(error){
    if(closed)return;
    body.innerHTML=`<p class="vault-layout-intro" role="alert">${esc(error.message||error)}</p><button class="secondary-button" data-layout-retry>Повторить проверку</button>`;
    body.querySelector('[data-layout-retry]').onclick=run;
    return;
   }
   if(closed)return;
   body.innerHTML=setupContent(inspection);
   const form=body.querySelector('form'),rules=form.querySelector('[data-layout-rules]');
   const status=form.querySelector('[data-layout-status]');
   const refresh=()=>{form.querySelector('[data-layout-summary]').innerHTML=summary(formFolders(form));};
   form.querySelector('[data-layout-edit]').onclick=()=>{rules.open=true;rules.querySelector('input')?.focus();};
   form.addEventListener('change',event=>{if(event.target.name==='knowledgeMode')updateKnowledgeMode(form);refresh();});
   form.addEventListener('invalid',event=>{if(rules.contains(event.target))rules.open=true;},true);
   form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(applying)return;
    const folders=formFolders(form),mode=chooseSetupMode(inspection,form.querySelector('[data-layout-share]')?.checked);
    const controls=[...form.querySelectorAll('button,input'),back];
    applying=true;
    controls.forEach(control=>{control.disabled=true;});
    try{
     status.textContent='Подключаем хранилище…';
     await apply({folders,mode});
     finish(true);
    }catch(error){
     status.textContent=String(error.message||error);
     controls.forEach(control=>{control.disabled=false;});
     applying=false;
    }
   });
  };
  run();
 });
}
