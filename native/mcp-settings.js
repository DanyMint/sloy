const KEY='sloy-native-mcp-preferences-v1';
const CLIENTS=[
 {id:'claude',name:'Claude Desktop',icon:'C'},
 {id:'codex',name:'Codex',icon:'C'},
 {id:'opencode',name:'OpenCode',icon:'O'}
];
const ACTIONS={connect:'Подключение',disconnect:'Отключение',read:'Чтение',search:'Поиск',create_idea:'Создание идеи',create_task:'Создание задачи'};
const RESULTS={ok:'Успешно',denied:'Нет доступа',error:'Ошибка'};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const defaults=()=>({enabled:false,allowCreate:false});

export function isDesktopMcp({userAgent='',platform='',maxTouchPoints=0}={}){
 return !/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)&&!(platform==='MacIntel'&&maxTouchPoints>1);
}
export function readMcpPrefs(storage,vaultPath){
 if(!vaultPath)return defaults();
 try{
  const value=JSON.parse(storage.getItem(KEY)||'null');
  if(value?.vaultPath===vaultPath)return {enabled:value.enabled===true,allowCreate:value.allowCreate===true};
 }catch{/* Keep permissions off if preferences cannot be read. */}
 return defaults();
}
export function saveMcpPrefs(storage,vaultPath,preferences){
 if(!vaultPath)throw new Error('Сначала подключите хранилище Obsidian.');
 storage.setItem(KEY,JSON.stringify({vaultPath,enabled:preferences.enabled===true,allowCreate:preferences.allowCreate===true}));
}
export function selectMcpEvents(events,{client='',errorsOnly=false}={}){
 return events.filter(event=>CLIENTS.some(item=>item.id===event.client)&&Object.hasOwn(ACTIONS,event.action)&&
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
    <td class="mcp-client-action"><button type="button" class="secondary-button" data-mcp-client="${id}" aria-label="Подключить ${name}" aria-expanded="false" aria-controls="mcp-client-help">Подключить</button></td></tr>`).join('')}
  </tbody></table></div>
  <div class="mcp-client-help" id="mcp-client-help" hidden><strong data-mcp-client-name></strong><p data-mcp-client-note role="status"></p>
   <textarea class="field" data-mcp-config rows="6" readonly aria-label="Конфигурация клиента" spellcheck="false" hidden></textarea>
   <button class="secondary-button" type="button" data-mcp-copy hidden>Скопировать конфигурацию</button></div>
 </section>
 <section class="settings-section mcp-section mcp-permissions" aria-labelledby="mcp-permissions-heading">
  <header><h3 id="mcp-permissions-heading">Права доступа</h3></header>
  ${toggle('allowCreate','Разрешить создание идей и задач')}
 </section>
 <section class="settings-section mcp-section" aria-labelledby="mcp-log-heading">
  <header class="mcp-section-head"><div><h3 id="mcp-log-heading">Журнал MCP</h3><p>Действия и ошибки без текста заметок.</p></div>
  <div class="mcp-log-filters"><select class="field" data-mcp-log-client aria-label="Клиент журнала"><option value="">Все клиенты</option>${CLIENTS.map(({id,name})=>`<option value="${id}">${name}</option>`).join('')}</select>
  <label class="mcp-errors-filter"><input type="checkbox" data-mcp-errors> Только ошибки</label></div></header>
  <div data-mcp-log aria-live="polite"></div>
 </section>`;
}

const NEW_CLIENTS_KEY='sloy-mcp-copy-status-v1';
export function formatMcpConfig(client,{command,args}){
 if(typeof command!=='string'||!Array.isArray(args)||!args.every(item=>typeof item==='string'))throw new Error('Invalid MCP command.');
 if(client==='codex')return '[mcp_servers.sloy]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(args)+'\n';
 if(client==='claude')return JSON.stringify({mcpServers:{sloy:{command,args}}},null,2);
 if(client==='opencode')return JSON.stringify({mcp:{sloy:{type:'local',command:[command,...args],enabled:true}}},null,2);
 throw new Error('Unknown MCP client.');
}
export function installMcpPanel(panel,{storage,getVault,onChange,getCommand,getStatus}){

 panel.innerHTML=mcpPanelHTML();
 const $=selector=>panel.querySelector(selector);
 const enable=$('[data-mcp-pref=enabled]'),allowCreate=$('[data-mcp-pref=allowCreate]');
 const message=$('[data-mcp-connection-note]');
 const client=$('[data-mcp-log-client]'),errors=$('[data-mcp-errors]');
 const note=$('[data-mcp-client-note]'),config=$('[data-mcp-config]'),copyButton=$('[data-mcp-copy]');
 let preferenceError='',selectedId='',lastLog='';
 let configured={};
 try{configured=JSON.parse(storage.getItem(NEW_CLIENTS_KEY)||'{}')||{};}catch{/* Show the default setup state. */}
 function refresh(){
  const {path,connected}=getVault(),prefs=readMcpPrefs(storage,connected?path:'');
  enable.checked=prefs.enabled;enable.disabled=!connected||!path;
  allowCreate.checked=prefs.allowCreate;allowCreate.disabled=enable.disabled||!prefs.enabled;
  const status=getStatus();
  message.textContent=preferenceError||(!connected?'Сначала подключите хранилище Obsidian.':status.error?status.error:
   status.enabled?'MCP запущен локально. Подключение активно, пока клиент на связи.':
   prefs.enabled?'Локальный сервер запускается…':'MCP выключен.');
  for(const {id} of CLIENTS){
   const active=Boolean(status.active?.[id]),ready=active||Boolean(configured[id]);
   const setup=$(`[data-mcp-setup="${id}"]`),connection=$(`[data-mcp-active="${id}"]`);
   setup.textContent=active?'Настроен':ready?'Конфиг скопирован':'Не настроен';
   connection.textContent=active?'Активен':ready?'Неактивен':'Не подключён';
   connection.dataset.kind=active?'ok':'';
   $(`[data-mcp-client="${id}"]`).textContent=ready?'Настроить':'Подключить';
  }
  paintLog();
 }
 function paintLog(){
  const all=getStatus().events||[],rows=selectMcpEvents(all,{client:client.value,errorsOnly:errors.checked});
  const key=JSON.stringify([rows,all.length,client.value,errors.checked]);
  if(key===lastLog)return;
  lastLog=key;
  $('[data-mcp-log]').innerHTML=rows.length?`<div class="mcp-table-scroll"><table class="mcp-table mcp-log-table"><thead><tr><th scope="col">Время</th><th scope="col">Клиент</th><th scope="col">Действие</th><th scope="col">Результат</th></tr></thead><tbody>${rows.map(event=>{
   const timestamp=new Date(event.at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'medium'});
   return `<tr><td>${esc(timestamp)}</td><td>${CLIENTS.find(item=>item.id===event.client).name}</td><td>${ACTIONS[event.action]}</td><td><span class="mcp-badge" data-kind="${event.result}">${RESULTS[event.result]}</span></td></tr>`;
  }).join('')}</tbody></table></div>`:
   `<p class="mcp-log-empty">${all.length||errors.checked||client.value?'Нет записей с такими фильтрами.':'Записей пока нет. Здесь появятся реальные действия и ошибки подключённых клиентов.'}</p>`;
 }
 panel.addEventListener('change',event=>{
  if(event.target===client||event.target===errors){paintLog();return;}
  if(![enable,allowCreate].includes(event.target)||event.target.disabled)return;
  const {path,connected}=getVault();
  preferenceError='';
  try{if(connected)saveMcpPrefs(storage,path,{enabled:enable.checked,allowCreate:allowCreate.checked});}
  catch{preferenceError='Не удалось сохранить настройки MCP.';}
  refresh();
  onChange();
 });
 panel.addEventListener('click',async event=>{
  if(event.target===copyButton&&selectedId){
   try{
    await navigator.clipboard.writeText(config.value);
    configured[selectedId]=true;
    storage.setItem(NEW_CLIENTS_KEY,JSON.stringify(configured));
    note.textContent='Конфигурация скопирована. Добавьте её в настройки клиента.';
    refresh();
   }catch{config.focus();config.select();note.textContent='Скопируйте выделенную конфигурацию вручную.';}
   return;
  }
  const button=event.target.closest('[data-mcp-client]');
  if(!button)return;
  const selected=CLIENTS.find(item=>item.id===button.dataset.mcpClient);
  if(!selected)return;
  const expand=button.getAttribute('aria-expanded')!=='true';
  panel.querySelectorAll('[data-mcp-client]').forEach(item=>item.setAttribute('aria-expanded',String(expand&&item===button)));
  $('#mcp-client-help').hidden=!expand;
  selectedId=expand?selected.id:'';
  const requestId=selectedId;
  config.hidden=true;copyButton.hidden=true;
  if(!expand)return;
  $('[data-mcp-client-name]').textContent=selected.name;
  if(!getStatus().enabled){note.textContent='Сначала включите MCP в Sloy.';return;}
  note.textContent='Подготовка конфигурации…';
  try{
   const command=await getCommand(requestId);
   if(selectedId!==requestId)return;
   config.value=formatMcpConfig(requestId,command);
   config.hidden=false;copyButton.hidden=false;
   note.textContent='Добавьте этот блок в настройки клиента. Для подключения Sloy должен оставаться открытым.';
  }catch{if(selectedId===requestId)note.textContent='Не удалось получить конфигурацию клиента.';}
 });
 refresh();
 return {refresh};
}
