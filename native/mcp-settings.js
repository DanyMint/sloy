const KEY='sloy-native-mcp-preferences-v1';
const CLIENTS=[
 {id:'claude',name:'Claude Desktop',icon:'C'},
 {id:'codex',name:'Codex',icon:'C'},
 {id:'opencode',name:'OpenCode',icon:'O'}
];
const LOG_CLIENTS=[...CLIENTS,{id:'other',name:'Другой агент'}];
const ACTIONS={connect:'Подключение',disconnect:'Отключение',read:'Чтение',search:'Поиск',create_idea:'Создание идеи',create_task:'Создание задачи',create_project:'Создание проекта',create_area:'Создание зоны'};
const RESULTS={ok:'Успешно',denied:'Нет доступа',error:'Ошибка'};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const defaults=()=>({enabled:false,allowCreate:false,allowCreateStructure:false});

export function isDesktopMcp({userAgent='',platform='',maxTouchPoints=0}={}){
 return !/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)&&!(platform==='MacIntel'&&maxTouchPoints>1);
}
export function readMcpPrefs(storage,vaultPath){
 if(!vaultPath)return defaults();
 try{
  const value=JSON.parse(storage.getItem(KEY)||'null');
  if(value?.vaultPath===vaultPath)return {enabled:value.enabled===true,allowCreate:value.allowCreate===true,allowCreateStructure:value.allowCreateStructure===true};
 }catch{/* Keep permissions off if preferences cannot be read. */}
 return defaults();
}
export function saveMcpPrefs(storage,vaultPath,preferences){
 if(!vaultPath)throw new Error('Сначала подключите хранилище Obsidian.');
 storage.setItem(KEY,JSON.stringify({vaultPath,enabled:preferences.enabled===true,allowCreate:preferences.allowCreate===true,allowCreateStructure:preferences.allowCreateStructure===true}));
}
export function selectMcpEvents(events,{client='',errorsOnly=false}={}){
 return events.filter(event=>LOG_CLIENTS.some(item=>item.id===event.client)&&Object.hasOwn(ACTIONS,event.action)&&
  Object.hasOwn(RESULTS,event.result)&&Number.isFinite(Date.parse(event.at))&&(!client||event.client===client)&&
  (!errorsOnly||event.result!=='ok')).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
}
const toggle=(key,label)=>`<label class="mcp-switch-label"><span>${label}</span><span class="settings-switch"><input type="checkbox" role="switch" data-mcp-pref="${key}"><span class="settings-switch-track" aria-hidden="true"></span></span></label>`;
export function mcpPanelHTML(){
 return `<div class="mcp-heading"><div><h2>MCP</h2></div><p>Подключайте клиентов, чтобы работать с Sloy из чата.</p></div>
 <section class="settings-section mcp-section" aria-labelledby="mcp-connection-heading">
  <header class="mcp-section-head"><h3 id="mcp-connection-heading">Подключение</h3>${toggle('enabled','Включить MCP')}</header>
  <p class="mcp-notice" data-mcp-connection-note role="status"></p>
  <div class="mcp-table-scroll"><table class="mcp-table"><thead><tr><th scope="col">Клиент</th><th scope="col">Настройка</th><th scope="col">Подключение сейчас</th><th scope="col"><span class="visually-hidden">Действия</span></th></tr></thead><tbody>
   ${CLIENTS.map(({id,name,icon})=>`<tr><th scope="row"><span class="mcp-client"><span class="mcp-client-icon" data-client="${id}" aria-hidden="true">${icon}</span>${name}</span></th>
    <td><span class="mcp-badge" data-mcp-setup="${id}">Не настроен</span></td><td><span class="mcp-badge mcp-status-badge" data-mcp-active="${id}">Не подключён</span></td>
    <td class="mcp-client-action"><button type="button" class="secondary-button" data-mcp-client="${id}" aria-label="Подключить ${name}">Подключить</button></td></tr>`).join('')}
  </tbody></table></div>
  <p class="mcp-client-help" data-mcp-client-note role="status" hidden></p>
 </section>
 <section class="settings-section mcp-section" aria-labelledby="mcp-other-heading">
  <header><h3 id="mcp-other-heading">Другие агенты</h3><p>Добавьте локальный MCP-сервер в настройках агента. Sloy должен оставаться открытым.</p></header>
  <dl class="mcp-manual-fields">
   <dt>Тип подключения</dt><dd><code class="mcp-badge" data-kind="accent">stdio</code></dd>
   <dt><label for="mcp-manual-command">Команда</label></dt><dd><input id="mcp-manual-command" class="field" readonly spellcheck="false"></dd>
   <dt><label for="mcp-manual-args">Аргументы</label></dt><dd><textarea id="mcp-manual-args" class="field" rows="4" readonly spellcheck="false"></textarea></dd>
  </dl>
  <div class="mcp-manual-actions"><button type="button" class="secondary-button" data-mcp-copy disabled>Копировать JSON</button><p data-mcp-manual-note role="status"></p></div>
  <textarea class="field" data-mcp-config rows="6" readonly aria-label="JSON для ручного подключения" spellcheck="false" hidden></textarea>
 </section>
 <section class="settings-section mcp-section mcp-permissions" aria-labelledby="mcp-permissions-heading">
  <header><h3 id="mcp-permissions-heading">Права доступа</h3></header>
  ${toggle('allowCreate','Разрешить создание идей и задач')}
  ${toggle('allowCreateStructure','Разрешить создание проектов и зон')}
 </section>
 <section class="settings-section mcp-section" aria-labelledby="mcp-log-heading">
  <header class="mcp-section-head"><div><h3 id="mcp-log-heading">Журнал MCP</h3><p id="mcp-log-hint">Действия и ошибки без текста заметок. Shift + колёсико прокручивает журнал.</p></div>
  <div class="mcp-log-filters"><select class="field" data-mcp-log-client aria-label="Клиент журнала"><option value="">Все клиенты</option>${LOG_CLIENTS.map(({id,name})=>`<option value="${id}">${name}</option>`).join('')}</select>
  <label class="mcp-errors-filter"><input type="checkbox" data-mcp-errors> Только ошибки</label></div></header>
  <div class="mcp-log-viewport" data-mcp-log-viewport role="region" aria-labelledby="mcp-log-heading" aria-describedby="mcp-log-hint" tabindex="0"><div data-mcp-log aria-live="polite"></div></div>
 </section>`;
}

const NEW_CLIENTS_KEY='sloy-mcp-installed-status-v1';
export function formatMcpConfig(client,{command,args}){
 if(typeof command!=='string'||!Array.isArray(args)||!args.every(item=>typeof item==='string'))throw new Error('Invalid MCP command.');
 if(client==='codex')return '[mcp_servers.sloy]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(args)+'\n';
 if(client==='claude')return JSON.stringify({mcpServers:{sloy:{command,args}}},null,2);
 if(client==='opencode')return JSON.stringify({mcp:{sloy:{type:'local',command:[command,...args],enabled:true}}},null,2);
 if(client==='other')return JSON.stringify({command,args},null,2);
 throw new Error('Unknown MCP client.');
}
export function scrollMcpLogWithShift(event,viewport){
 if(!event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||
    viewport.scrollHeight<=viewport.clientHeight)return;
 // Desktop webviews can turn Shift + wheel into horizontal deltas.
 const delta=event.deltaY||event.deltaX;
 if(!delta)return;
 const scale=event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1;
 event.preventDefault();
 viewport.scrollTop+=delta*scale;
}
export function installMcpPanel(panel,{storage,getVault,onChange,getCommand,getStatus,installClient}){

 panel.innerHTML=mcpPanelHTML();
 const $=selector=>panel.querySelector(selector);
 const enable=$('[data-mcp-pref=enabled]'),allowCreate=$('[data-mcp-pref=allowCreate]'),allowCreateStructure=$('[data-mcp-pref=allowCreateStructure]');
 const message=$('[data-mcp-connection-note]');
 const client=$('[data-mcp-log-client]'),errors=$('[data-mcp-errors]');
 const logViewport=$('[data-mcp-log-viewport]'),logContent=$('[data-mcp-log]');
 logViewport.addEventListener('wheel',event=>scrollMcpLogWithShift(event,logViewport),{passive:false});
 const note=$('[data-mcp-client-note]'),config=$('[data-mcp-config]'),copyButton=$('[data-mcp-copy]');
 const manualCommand=$('#mcp-manual-command'),manualArgs=$('#mcp-manual-args'),manualNote=$('[data-mcp-manual-note]');
 let preferenceError='',lastLog='',manualEpoch=0,manualRequested=false,installing=false;
 let configured={};
 try{configured=JSON.parse(storage.getItem(NEW_CLIENTS_KEY)||'{}')||{};}catch{/* Show the default setup state. */}
 function refresh(){
  const {path,connected}=getVault(),prefs=readMcpPrefs(storage,connected?path:'');
  enable.checked=prefs.enabled;enable.disabled=!connected||!path;
  allowCreate.checked=prefs.allowCreate;allowCreate.disabled=enable.disabled||!prefs.enabled;
  allowCreateStructure.checked=prefs.allowCreateStructure;allowCreateStructure.disabled=allowCreate.disabled;
  const status=getStatus();
  message.textContent=preferenceError||(!connected?'Сначала подключите хранилище Obsidian.':status.error?status.error:
   status.enabled?'MCP запущен локально. Подключение активно, пока клиент на связи.':
   prefs.enabled?'Локальный сервер запускается…':'MCP выключен.');
  for(const {id} of CLIENTS){
   const active=Boolean(status.active?.[id]),ready=active||Boolean(configured[id]);
   const setup=$(`[data-mcp-setup="${id}"]`),connection=$(`[data-mcp-active="${id}"]`);
   setup.textContent=ready?'Настроен':'Не настроен';
   connection.textContent=active?'Активен':ready?'Неактивен':'Не подключён';
   connection.dataset.kind=active?'ok':'';
   const button=$(`[data-mcp-client="${id}"]`);
   button.textContent=ready?'Проверить настройку':'Подключить';
   button.setAttribute('aria-label',(ready?'Проверить настройку ':'Подключить ')+CLIENTS.find(item=>item.id===id).name);
   button.disabled=!status.enabled||installing;
  }
  refreshManual(status.enabled);
  paintLog();
 }
 function paintLog(){
  const all=getStatus().events||[],rows=selectMcpEvents(all,{client:client.value,errorsOnly:errors.checked});
  const key=JSON.stringify([rows,all.length,client.value,errors.checked]);
  if(key===lastLog)return;
  lastLog=key;
  const scrollTop=logViewport.scrollTop;
  logContent.innerHTML=rows.length?`<table class="mcp-table mcp-log-table"><thead><tr><th scope="col">Время</th><th scope="col">Клиент</th><th scope="col">Действие</th><th scope="col">Результат</th></tr></thead><tbody>${rows.map(event=>{
   const timestamp=new Date(event.at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'medium'});
   return `<tr><td>${esc(timestamp)}</td><td>${LOG_CLIENTS.find(item=>item.id===event.client).name}</td><td>${ACTIONS[event.action]}</td><td><span class="mcp-badge" data-kind="${event.result}">${RESULTS[event.result]}</span></td></tr>`;
  }).join('')}</tbody></table>`:
   `<p class="mcp-log-empty">${all.length||errors.checked||client.value?'Нет записей с такими фильтрами.':'Записей пока нет. Здесь появятся реальные действия и ошибки подключённых клиентов.'}</p>`;
  logViewport.scrollTop=scrollTop;
 }
 panel.addEventListener('change',event=>{
  if(event.target===client||event.target===errors){paintLog();logViewport.scrollTop=0;return;}
  if(![enable,allowCreate,allowCreateStructure].includes(event.target)||event.target.disabled)return;
  const {path,connected}=getVault();
  preferenceError='';
  try{if(connected)saveMcpPrefs(storage,path,{enabled:enable.checked,allowCreate:allowCreate.checked,allowCreateStructure:allowCreateStructure.checked});}
  catch{preferenceError='Не удалось сохранить настройки MCP.';}
  refresh();
  onChange();
 });
 function refreshManual(enabled){
  if(!enabled){
   if(manualRequested){manualRequested=false;manualEpoch++;}
   manualCommand.value='';manualArgs.value='';config.value='';config.hidden=true;copyButton.disabled=true;
   manualNote.textContent='Сначала включите MCP в Sloy.';return;
  }
  if(manualRequested)return;
  manualRequested=true;
  const epoch=++manualEpoch;
  manualNote.textContent='Подготовка параметров…';
  getCommand('other').then(command=>{
   if(epoch!==manualEpoch)return;
   config.value=formatMcpConfig('other',command);
   manualCommand.value=command.command;
   manualArgs.value=JSON.stringify(command.args,null,2);
   copyButton.disabled=false;
   manualNote.textContent='Копируются полный путь и массив аргументов.';
  }).catch(()=>{
   if(epoch===manualEpoch)manualNote.textContent='Не удалось получить параметры. Выключите и снова включите MCP.';
  });
 }
 panel.addEventListener('click',async event=>{
  if(event.target===copyButton&&!copyButton.disabled){
   try{await navigator.clipboard.writeText(config.value);manualNote.textContent='JSON скопирован.';}
   catch{config.hidden=false;config.focus();config.select();manualNote.textContent='Скопируйте выделенный JSON вручную.';}
   return;
  }
  const button=event.target.closest('[data-mcp-client]');
  if(!button||button.disabled||installing)return;
  const selected=CLIENTS.find(item=>item.id===button.dataset.mcpClient);
  if(!selected||!getStatus().enabled)return;
  installing=true;note.hidden=false;note.textContent='Обновляем настройки '+selected.name+'…';refresh();
  try{
   const result=await installClient(selected.id);
   configured[selected.id]=true;
   try{storage.setItem(NEW_CLIENTS_KEY,JSON.stringify(configured));}catch{/* Config was written by the native layer. */}
   note.textContent=result.changed?
    'Перезапустите '+selected.name+'.'+(result.backup?' Резервная копия: '+result.backup:' Конфиг создан: '+result.path):
    selected.name+' уже настроен. Если он запущен и не подключается, перезапустите его.';
  }catch(error){note.textContent=String(error?.message||error||'Не удалось обновить конфиг.');}
  finally{installing=false;refresh();button.focus({preventScroll:true});}
 });
 refresh();
 return {refresh};
}
