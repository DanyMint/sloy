import {monthlyHistoryHTML} from './monthly-history-ui.js';
import {startupScreen} from './startup-screen.js';
import {applyMcpTool,isMcpWrite} from './mcp-actions.js';
import {installMcpPanel,isDesktopMcp,readMcpPrefs,saveMcpPrefs} from './mcp-settings.js';
import {installTaskFileDrop} from './task-file-drop.js';
import {VaultEngine} from './engine.js';
import {SNAPSHOT_BUTTON,snapshotSettingsHTML,withSnapshotPreview} from './snapshot-ui.js';
import {connectCandidateVault} from './vault-connection.js';
import {vaultProgressHTML,paintVaultProgress} from './vault-progress-ui.js';
import {showVaultSetup} from './vault-setup.js';
import {MANIFEST_BUTTON,manifestSettingsHTML,exportSavedVaultLayout} from './vault-manifest-ui.js';
import {defaults} from './codec.js';
import {knowledgeSettingsHTML,updateKnowledgeMode,knowledgeRulesFromForm,knowledgeStatisticsHTML} from './knowledge-ui.js';
import {registerWindowClose} from './window-close.js';
import {updateWorkspaceAvailability} from './workspace-availability.js';
const invoke=(name,args={},options)=>window.__TAURI__.core.invoke(name,args,options),$=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let lastSyncAt=null,syncStatus='',settingsTab='general',settings,binding,engine,busy=false,connected=false,status='Настройте хранилище',lastContext,lastReport,synced=false;
const date=()=>new Intl.DateTimeFormat('en-CA',{timeZone:settings?.folders.timezone||'Asia/Aqtobe',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let vaultIndexState=null,vaultIndexResuming=false,vaultPickerOpen=false;
const workspaceStatus=()=>({busy,connected,indexing:!!vaultIndexState});
const dayEdits=new Map();
const editingDayField=()=>document.activeElement?.matches('#reflection')||!!$('#sleep-editor:not([hidden])');
let viewRefreshTimer,pointerEditing=false;
function scheduleViewRefresh(){
 if(!engine?.viewDirty)return;
 clearTimeout(viewRefreshTimer);
 viewRefreshTimer=setTimeout(()=>{if(!pointerEditing)engine.refreshView();},0);
}
function editDayField(key,update){
 if(vaultIndexState)throw new Error('Изменения доступны после подключения папки.');
 const state=binding.get();
 update(state);
 if(connected&&!busy){engine.save(state);binding.record();return;}
 if(!connected&&!dayEdits.size)binding.toast('Черновик доступен до закрытия приложения. Подключите хранилище, чтобы сохранить.');
 dayEdits.set(key,update);
}
function applyDayEdits(state){
 for(const [key,update] of dayEdits){
  try{update(state);}catch(error){dayEdits.delete(key);binding?.toast(error.message);}
 }
}
function saveDayEdits(){
 if(!connected||!dayEdits.size)return;
 const state=binding.get();
 applyDayEdits(state);
 if(!dayEdits.size)return;
 engine.save(state);
 dayEdits.clear();
}
let readSleep;
const visibleDay=()=>connected&&lastContext?.page==='planner'&&lastContext.type==='day'?lastContext.anchor:null;
function verifyVisibleDay(force=false){
 if(engine?.sleepBindings)engine.selectVisibleSleep(visibleDay(),{force});
}
const native={editDayField,
 savedSleep:(date,draft)=>connected?(engine.sleepBindings?engine.presentedSleep(date,draft):readSleep?.(date,draft)):undefined,
 archiveList:request=>invoke('vault_archive_list',{vaultPath:settings.vaultPath,request}),
 archiveRead:path=>invoke('vault_archive_read',{vaultPath:settings.vaultPath,path}),
 flush:()=>engine.flush(),
 pickAttachment:()=>invoke('pick_task_attachment',{vaultPath:settings.vaultPath}),
 openAttachment:path=>invoke('open_task_attachment',{vaultPath:settings.vaultPath,path}),
 openLink:url=>invoke('open_task_link',{url}),
 linkHtml:url=>invoke('task_link_html',{url}),
 get canWrite(){return connected&&!busy;},get state(){readSleep=engine.sleepReader();return structuredClone(engine.state);},get settings(){return settings;},save:state=>{if(vaultIndexState){binding?.toast('Изменения доступны после подключения папки');return false;}if(mcpWriting){binding?.toast('Sloy сохраняет изменение из MCP');return false;}if(!connected){binding?.toast('Сначала подключите хранилище');return false;}engine.save(state);return true;},bind:value=>binding=value,rendered:context=>{lastContext=context;decorate();scheduleViewRefresh();verifyVisibleDay();}};window.nativeSloy=native;
const desktopMcp=isDesktopMcp(navigator),android=/Android/i.test(navigator.userAgent);
let mcpSettings,mcpToken,mcpTickRunning=false,mcpWriting=false,mcpConfigureQueue=Promise.resolve();
let mcpStatus={enabled:false,active:{},events:[]},mcpError='';
const mcpPrefs=()=>readMcpPrefs(localStorage,connected?settings.vaultPath:'');
function configureMcp(forceOff=false){
 if(!desktopMcp)return Promise.resolve();
 const next=mcpConfigureQueue.then(async()=>{
  const prefs=forceOff?{enabled:false,allowCreate:false,allowCreateStructure:false}:mcpPrefs();
  mcpToken??=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
  try{
   await invoke('mcp_configure',{enabled:prefs.enabled,allowCreate:prefs.allowCreate,allowCreateStructure:prefs.allowCreateStructure,token:mcpToken});
   if(!prefs.enabled)mcpToken=null;
   mcpStatus=await invoke('mcp_status');mcpError='';
  }catch{mcpStatus={...mcpStatus,enabled:false,active:{}};mcpError='Не удалось запустить локальный MCP-сервер.';}
  mcpSettings?.refresh();
 });
 mcpConfigureQueue=next.catch(()=>{});
 return next;
}
async function tickMcp(){
 if(mcpTickRunning||!binding)return;
 mcpTickRunning=true;
 try{
  if(mcpSettings||mcpStatus.enabled){
   mcpStatus=await invoke('mcp_status');
   if(mcpStatus.unavailable)mcpStatus.error='Локальный MCP-сервер недоступен.';
   mcpSettings?.refresh();
  }
  if(!mcpStatus.enabled||!connected||busy||editingDayField()||$('#modal').open)return;
  const work=await invoke('mcp_next');
  if(!work)return;
  let ok=false,value='The active vault is busy.';
  if(connected&&!busy&&mcpPrefs().enabled){
   busy=true;mcpWriting=true;updateWorkspaceAvailability(document,lastContext?.page,workspaceStatus());paint();
   try{
    saveDayEdits();
    await engine.flush();
    if(!mcpPrefs().enabled)throw new Error('MCP is disabled in Sloy.');
    const {tool,arguments:args}=work;
    const candidate=structuredClone(binding.get());
    value=applyMcpTool(candidate,tool,args,mcpPrefs());
    if(isMcpWrite(tool)){engine.save(candidate);await engine.flush();}
    ok=true;
   }catch(error){value=String(error.message||error);}
   finally{busy=false;mcpWriting=false;decorate();}
  }
  await invoke('mcp_finish',{id:work.id,ok,value});
 }catch{/* Requests are timed out by the Rust broker if the app is closing. */}
 finally{mcpTickRunning=false;}
}
function paintVaultIndex(){
 const slot=$('#vault-layout-setup[open]')?'layout':$('#native-vault-setup[open]')?'setup':
  lastContext?.page==='settings'&&!$('#native-settings')?.hidden?'settings':'global';
 paintVaultProgress(document.querySelectorAll('[data-vault-progress]'),slot,vaultIndexState,{connected,resuming:vaultIndexResuming});
}
function paint(){
 paintVaultIndex();
 mcpSettings?.refresh();
 document.querySelectorAll('#native-vault-form button,#native-sync-form button,[data-native-rebuild],[data-native-recovery]').forEach(b=>b.disabled=busy);
 document.querySelectorAll('[data-native-sync]').forEach(b=>{b.disabled=busy||!connected;b.setAttribute('aria-label',synced?'Синхронизировано':'Синхронизировать');const icon=b.querySelector('.nav-symbol');if(icon&&b.dataset.synced!==String(synced)){icon.innerHTML=synced?syncDoneIcon:syncIcon;b.dataset.synced=String(synced);}});
 const syncButton=$('[data-native-sync-now]');
 if(syncButton)syncButton.disabled=busy||!connected||!settings.syncthing.enabled;
 const syncReport=$('[data-native-sync-status]');
 if(syncReport)syncReport.textContent=syncStatus||(!settings.syncthing.enabled?'Синхронизация выключена':!connected?'Сначала подключите хранилище':lastSyncAt?'Последняя синхронизация · '+lastSyncAt.toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'Синхронизация ещё не завершалась в этом сеансе');
 const popup=$('#native-sync-popup');if(popup)popup.textContent=(synced?'Синхронизировано · ':'')+status+'\nСохранить, синхронизировать и сверить · Ctrl+S';
 const manifestButton=$(MANIFEST_BUTTON);
 if(manifestButton)manifestButton.disabled=busy||!connected;
 const snapshotButton=$(SNAPSHOT_BUTTON);
 if(snapshotButton)snapshotButton.disabled=busy||!connected;
 const connection=$('[data-native-connection]');if(connection){connection.textContent=connected?'Подключено':'Не подключено';connection.dataset.connected=String(connected);}
 const report=$('[data-native-report]');if(report){report.hidden=!lastReport;if(lastReport)report.innerHTML=`<h3>Последняя сверка</h3><p>Проверено файлов: ${lastReport.filesChecked} · прочитано: ${lastReport.filesRead} · без даты: ${lastReport.unknownDates}</p>${(lastReport.conflicts||[]).map(path=>`<p>Конфликт Syncthing: ${esc(path)}</p>`).join('')}`;}
}
const syncIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M20 7a8 8 0 0 0-14-2L3 8m0-6v6h6M4 17a8 8 0 0 0 14 2l3-3m0 6v-6h-6"/></svg>';
const syncDoneIcon=syncIcon.replace('</svg>','<path d="m9 12 2 2 4-4"/></svg>');
let popupButton;
function hideSyncPopup(){const popup=$('#native-sync-popup');if(popup)popup.hidden=true;popupButton=null;}
function showSyncPopup(button){const popup=$('#native-sync-popup');if(!popup)return;popupButton=button;popup.hidden=false;const rect=button.getBoundingClientRect();const width=popup.offsetWidth,height=popup.offsetHeight;popup.style.left=Math.max(8,Math.min(rect.right+10,window.innerWidth-width-8))+'px';popup.style.top=Math.max(8,Math.min(rect.top,window.innerHeight-height-8))+'px';}
document.addEventListener('pointerover',e=>{const button=e.target.closest('.native-sync');if(button)showSyncPopup(button);});
document.addEventListener('pointerout',e=>{if(popupButton&&!popupButton.contains(e.relatedTarget))hideSyncPopup();});
document.addEventListener('focusin',e=>{if(e.target.matches('.native-sync'))showSyncPopup(e.target);});
document.addEventListener('focusout',hideSyncPopup);
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideSyncPopup();});
window.addEventListener('resize',hideSyncPopup);document.addEventListener('scroll',hideSyncPopup,true);
function installButtons(){if(!$('#native-sync-popup'))document.body.insertAdjacentHTML('beforeend','<div id="native-sync-popup" role="tooltip" hidden></div>');for(const [selector,cls] of [['.sidebar-system','nav-button'],['.mobile-menu-settings','mobile-menu-link']]){const parent=$(selector);if(parent&&!parent.querySelector('[data-native-sync]'))parent.insertAdjacentHTML('afterbegin',`<button class="${cls} native-sync" data-native-sync aria-describedby="native-sync-popup"><span class="nav-symbol">${syncIcon}</span><span class="nav-text">Синхронизировать</span></button>`);}}
function fields(){const f=settings.folders,s=settings.syncthing;return `<form id="native-vault-form">
<section class="settings-section" aria-labelledby="native-storage-title"><header class="settings-section-heading"><h2 id="native-storage-title">Хранилище Obsidian</h2><span class="settings-connection" data-native-connection></span></header>
<label class="form-label" for="native-vault">Папка хранилища</label><div class="vault-path-row"><input id="native-vault" class="field" name="vaultPath" value="${esc(settings.vaultPath)}" placeholder="Выберите папку хранилища" spellcheck="false" autocapitalize="off" autocomplete="off" aria-describedby="native-vault-help" required><button type="button" class="secondary-button" data-native-browse>Обзор</button></div><p class="form-note" id="native-vault-help">Выберите папку с заметками. Изменения будут сохраняться в ней как Markdown-файлы.</p>
<details class="native-folders"><summary>Папки и даты</summary><p class="form-note">Пути внутри хранилища и правила чтения заметок.</p><div class="native-grid">${Object.entries({areas:'Зоны',projects:'Проекты',attachments:'Папка вложений задач',habits:'Определения привычек',habitRecords:'Записи привычек',journals:'Journal',createdProperty:'Свойство даты создания',timezone:'Часовой пояс'}).map(([k,l])=>`<label>${l}<input class="field" name="${k}" value="${esc(f[k])}" required></label>`).join('')}</div>${knowledgeSettingsHTML(f)}</details><div class="native-settings-actions"><button class="primary-button" type="submit">Сохранить и подключить</button><p class="form-note" data-native-vault-status role="status"></p>${vaultProgressHTML('settings')}</div></section></form>
${android?'':manifestSettingsHTML()}
${snapshotSettingsHTML()}
<section class="settings-section" aria-labelledby="native-sync-title"><form id="native-sync-form"><div class="settings-row"><div class="settings-row-copy"><h2 id="native-sync-title">Syncthing</h2><p id="native-sync-help">Дождаться обмена с другими устройствами перед чтением хранилища.</p></div><label class="settings-switch"><input type="checkbox" name="syncEnabled" aria-labelledby="native-sync-title" aria-describedby="native-sync-help" aria-controls="native-sync-options" ${s.enabled?'checked':''}><span class="settings-switch-track" aria-hidden="true"></span></label></div>
<div id="native-sync-options" ${s.enabled?'':'hidden'}><p class="form-note">Syncthing должен синхронизировать ту же папку хранилища.</p><div class="native-grid"><label>Адрес Syncthing<input class="field" name="syncUrl" value="${esc(s.url||'http://127.0.0.1:8384')}" placeholder="http://127.0.0.1:8384" spellcheck="false" autocapitalize="off"></label><label>Идентификатор папки (Folder ID)<input class="field" name="folderId" value="${esc(s.folderId)}" spellcheck="false" autocapitalize="off"></label><label>Ключ API<input class="field" name="apiKey" type="password" autocomplete="off" placeholder="${settings.apiKeyConfigured?'Настроен · оставьте пустым, чтобы сохранить':'Из настроек Syncthing'}"></label><label>Ожидание, секунд<input class="field" type="number" min="5" max="300" name="timeout" value="${s.timeoutSeconds||60}"></label></div>
<details class="settings-details"><summary>Сертификат HTTPS</summary><div class="settings-details-body"><label class="form-label" for="native-trusted-pem">Сертификат Syncthing в формате PEM</label><textarea id="native-trusted-pem" class="field" name="trustedPem" rows="4" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----">${esc(s.trustedPem)}</textarea></div></details></div>
<div class="native-settings-actions"><button class="secondary-button" type="submit">Сохранить настройки Syncthing</button><p class="form-note" data-native-sync-save-status role="status"></p></div></form>
<div class="native-sync-actions"><p class="form-note" data-native-sync-status role="status"></p><button class="primary-button" type="button" data-native-sync-now>Синхронизировать сейчас</button></div></section>
<section class="settings-section settings-service"><details class="settings-details"><summary>Обслуживание хранилища</summary><div class="settings-details-body"><div class="settings-row"><div class="settings-row-copy"><h3>Индекс хранилища</h3><p>Заново прочитать файлы и обновить данные в Sloy.</p></div><button class="secondary-button" type="button" data-native-rebuild>Перестроить индекс</button></div><div class="settings-row"><div class="settings-row-copy"><h3>Несохранённые изменения</h3><p>Локальные копии для восстановления после ошибки записи.</p></div><button class="secondary-button" type="button" data-native-recovery>Посмотреть копии</button></div><div class="settings-report" data-native-report hidden></div></div></details></section>`;}
function updateSyncSettings(form){
 const options=form.querySelector('#native-sync-options'),enabled=form.elements.syncEnabled.checked;
 options.hidden=!enabled;
 options.querySelectorAll('input,textarea').forEach(field=>field.disabled=!enabled);
}
function showSettingsTab(tab){
 if(tab==='mcp'&&!desktopMcp)return;
 settingsTab=tab;
 const mcp=$('#native-mcp-settings');
 if(mcp)mcp.hidden=tab!=='mcp';
 $('#native-general-settings').hidden=tab!=='general';
 $('#native-settings').hidden=tab!=='storage';
 document.querySelectorAll('[data-native-settings-tab]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.nativeSettingsTab===tab)));
 paintVaultIndex();
}
function installSettingsTabs(){
 if($('#native-settings'))return;
 const view=$('#settings-view'),heading=view.querySelector('.settings-heading');
 heading.insertAdjacentHTML('afterend',`<nav class="native-settings-tabs" aria-label="Разделы настроек"><button type="button" data-native-settings-tab="general">Общие</button><button type="button" data-native-settings-tab="storage">Хранилище и синхронизация</button>${desktopMcp?'<button type="button" data-native-settings-tab="mcp" aria-controls="native-mcp-settings">MCP</button>':''}</nav>`);
 const general=document.createElement('div'),storage=document.createElement('div');
 general.id='native-general-settings';
 storage.id='native-settings';
 for(const section of view.querySelectorAll(':scope > .settings-section'))general.append(section);
 storage.innerHTML=fields();
 view.append(general,storage);
 if(desktopMcp){
  const panel=document.createElement('div');panel.id='native-mcp-settings';panel.hidden=true;view.append(panel);
  mcpSettings=installMcpPanel(panel,{storage:localStorage,getVault:()=>({path:settings.vaultPath,connected}),
   onChange:()=>configureMcp(),getStatus:()=>({...mcpStatus,error:mcpError||mcpStatus.error}),getCommand:client=>invoke('mcp_client_command',{client}),installClient:client=>invoke('mcp_install_client',{client})});
 }
 updateSyncSettings($('#native-sync-form'));
 showSettingsTab(connected?settingsTab:'storage');
}
let lastMonthHistory='';
function decorateMonthHistory(state){
 const markup=monthlyHistoryHTML(state),current=$('#native-month-history');
 if(!markup)current?.remove();
 else if(!current||markup!==lastMonthHistory){
  if(current)current.outerHTML=markup;
  else $('#journal-focus').insertAdjacentHTML('beforebegin',markup);
 }
 lastMonthHistory=markup;
}
function decorate(){updateWorkspaceAvailability(document,lastContext?.page,workspaceStatus());installButtons();const original=$('#obsidian-settings-form');if(original)original.closest('section').hidden=true;if(lastContext?.page==='settings')installSettingsTabs();$('#native-period-statistics')?.remove();if(lastContext?.page==='planner'){const {type,anchor,state}=lastContext;decorateMonthHistory(state);const y=anchor.slice(0,4),m=+anchor.slice(5,7),start=type==='year'?y+'-01-01':type==='quarter'?y+'-'+String(Math.floor((m-1)/3)*3+1).padStart(2,'0')+'-01':type==='week'?new Date(Date.parse(anchor+'T12:00:00Z')-((new Date(anchor+'T12:00:00Z').getUTCDay()+6)%7)*86400000).toISOString().slice(0,10):anchor;const end=type==='year'?y+'-12-31':type==='quarter'?new Date(Date.UTC(+y,Math.floor((m-1)/3)*3+3,0,12)).toISOString().slice(0,10):type==='week'?new Date(Date.parse(start+'T12:00:00Z')+6*86400000).toISOString().slice(0,10):anchor;$('#planner-view').insertAdjacentHTML('beforeend',knowledgeStatisticsHTML(state.knowledgeFacts,start,end));}paint();}
async function recovery(){
 const rows=await invoke('vault_recovery'),draft=engine.recoveryDraft,modal=$('#modal');
 const copies=rows.map(row=>`<details><summary>${esc(row.name)}</summary><textarea class="field" rows="7" readonly>${esc(row.text)}</textarea></details>`).join('');
 const live=draft.length?`<details open><summary>Текущий черновик</summary><p>Эти правки ещё не записаны. Скопируйте нужные изменения перед отказом от черновика.</p><textarea class="field" rows="7" aria-label="Текущий черновик" readonly>${esc(JSON.stringify(draft,null,2))}</textarea></details>`:'';
 const reload=draft.length?'Отказаться от черновика и перечитать':'Перечитать хранилище, сохранив копии';
 $('#modal-content').innerHTML=`<h2>Несохранённые изменения</h2><p>Перед повторной попыткой сравните правки с файлами хранилища.</p>${live}${copies||(!live?'<p>Сохранённых копий нет.</p>':'')}<div class="native-actions"><button type="button" class="secondary-button" data-native-retry>Повторить запись</button><button type="button" class="secondary-button" data-native-reload>${reload}</button></div>`;
 if(!modal.open)modal.showModal();
}
async function check({force=false,rebuild=false,retry=false}={}){if(busy||!settings.vaultPath)return;busy=true;updateWorkspaceAvailability(document,lastContext?.page,workspaceStatus());paint();try{if(force)syncStatus=settings.syncthing.enabled?'Синхронизация и сверка…':'';paint();await engine.reconcile({force,rebuild,retry});connected=true;}catch(e){status=String(e.message||e);if(force&&settings.syncthing.enabled)syncStatus=status;binding?.toast(status);}finally{busy=false;saveDayEdits();decorate();}}
function engineSettings(s){return {...s.folders,vaultPath:s.vaultPath,vaultName:s.vaultPath.split(/[\\/]/).pop()};}
function resetMcpAccess(previousPath){
 if(desktopMcp&&previousPath!==settings.vaultPath){
  try{saveMcpPrefs(localStorage,settings.vaultPath,{enabled:false,allowCreate:false,allowCreateStructure:false});}catch{/* Disabled by default for the new vault. */}
 }
}
async function openVault(nextSettings,{force=true,resuming=false,setup=false}={}){
 const previousPath=settings.vaultPath;
 const resumable=android&&nextSettings.vaultPath.startsWith('content://');
 if(setup||resumable){
  const previous=engine;
  vaultIndexResuming=resuming;
  try{
   const {candidate,settings:next,report}=await connectCandidateVault(nextSettings,{
    preview:settings=>invoke('vault_preview',{settings}),
    readStatus:resumable?()=>invoke('vault_preview_status'):undefined,
    clear:resumable?()=>invoke('vault_preview_clear'):undefined,
    prepare:async(report,settings)=>{
     // Let the WebView paint the new stage before decoding a large report.
     await new Promise(resolve=>setTimeout(resolve,0));
     const candidate=new VaultEngine(previous.io,{settings:engineSettings(settings),today:previous.today,onState:()=>false});
     candidate.accept(report);
     return candidate;
    },
    save:async settings=>{
     if(desktopMcp)await configureMcp(true);
     try{return await invoke('settings_save',{settings});}
     catch(error){if(desktopMcp)await configureMcp();throw error;}
    },
    progress:value=>{
     const started=!vaultIndexState;
     vaultIndexState=value;
     if(started&&binding)updateWorkspaceAvailability(document,lastContext?.page,workspaceStatus());
     paintVaultIndex();
    }
   });
   settings={...next,requiresVaultSetup:android};
   engine=candidate;
   engine.onState=previous.onState;
   engine.onStatus=previous.onStatus;
   engine.onVisibleSleep=previous.onVisibleSleep;
   connected=true;
   status='Хранилище подключено';
   lastReport=report;
   engine.refreshView();
   resetMcpAccess(previousPath);
   if(desktopMcp)await configureMcp();
  }finally{
   vaultIndexState=null;
   vaultIndexResuming=false;
   paintVaultIndex();
  }
  return;
 }
 await configureMcp(true);
 settings=await invoke('settings_save',{settings:nextSettings});
 resetMcpAccess(previousPath);
 connected=false;
 engine.settings={...settings.folders,vaultPath:settings.vaultPath,vaultName:settings.vaultPath.split(/[\\/]/).pop()};
 engine.requiresFull=true;
 engine.selectVisibleSleep(null);
 engine.documents.clear();
 await engine.reconcile({force});
 connected=true;
 status='Хранилище подключено';
 await configureMcp();
}
async function configureSelectedVault(selection){
 const choice={vaultPath:selection.path,androidTreeUri:selection.androidTreeUri??null};
 let manifestSaved=false;
 const changed=await showVaultSetup({
  inspect:()=>invoke('vault_setup_inspect',choice),
  apply:async({folders,mode})=>{
   // Explicitly confirmed layout writes precede indexing. A restored SAF
   // checkpoint can then resume unchanged without creating a second manifest.
   const applyMode=manifestSaved?'local':mode;
   await invoke('vault_setup_apply',{...choice,folders,mode:applyMode});
   manifestSaved||=applyMode!=='local';
   try{
    const previewAnchor=$('#vault-layout-setup[open] [data-vault-progress=layout]');
    await openVaultWithSnapshot({...settings,...choice,folders},{setup:true},previewAnchor);
   }
   catch(error){
    if(!manifestSaved)throw error;
    throw new Error('Файл sloy.json уже сохранён. При повторе правки применятся только на этом устройстве. '+String(error.message||error),{cause:error});
   }
  }
 });
 if(changed){
  synced=false;syncStatus='';lastSyncAt=null;
  const content=$('#native-settings');
  if(content){content.innerHTML=fields();updateSyncSettings($('#native-sync-form'));}
 }
 return changed;
}
async function browseVault(){
 if(busy)return;
 busy=true;paint();
 try{
  saveDayEdits();
  await engine.flush();
  const selection=await pickVault('vault_pick');
  if(selection)await configureSelectedVault(selection);
 }catch(error){
  const message=$('[data-native-vault-status]');
  if(message)message.textContent=String(error.message||error);
 }finally{busy=false;saveDayEdits();decorate();}
}
async function exportVaultManifest(){
 if(busy||!connected)return;
 const message=$('[data-native-manifest-status]');
 busy=true;paint();
 message.textContent='Создаём sloy.json…';
 try{
  message.textContent=await exportSavedVaultLayout(invoke,settings.vaultPath);
 }catch(error){message.textContent=String(error.message||error);}
 finally{busy=false;saveDayEdits();decorate();}
}
async function exportVaultSnapshot(){
 if(busy||!connected)return;
 const message=$('[data-native-snapshot-status]');
 busy=true;paint();
 message.textContent='Создаём снимок…';
 try{
  saveDayEdits();
  await engine.flush();
  const snapshot=await invoke('vault_snapshot_export',{vaultPath:settings.vaultPath});
  message.textContent='Снимок сохранён: sloy-index.snapshot · файлов: '+snapshot.documentCount;
 }catch(error){message.textContent=String(error.message||error);}
 finally{busy=false;decorate();}
}
async function openVaultWithSnapshot(nextSettings,options,placement){
 return withSnapshotPreview({invoke,settings:nextSettings,before:placement},()=>openVault(nextSettings,options));
}
async function saveSettingsForm(form){
 if(busy)return;
 const vault=form.id==='native-vault-form';
 const message=form.querySelector(vault?'[data-native-vault-status]':'[data-native-sync-save-status]');
 let keepsPrevious=false;
 busy=true;paint();message.textContent='Сохранение…';
 try{
  const v=new FormData(form);
  if(vault){
   saveDayEdits();
   await engine.flush();
   const folders={...defaults};
   for(const key of Object.keys(folders))if(typeof defaults[key]==='string')folders[key]=String(v.get(key)||'').trim();
   folders.knowledgeTypes=knowledgeRulesFromForm(v);
   new Intl.DateTimeFormat('en',{timeZone:folders.timezone}).format(new Date());
   const vaultPath=String(v.get('vaultPath')).trim();
   keepsPrevious=android&&vaultPath.startsWith('content://')&&connected;
   if(vaultPath!==settings.vaultPath){
    if(!await configureSelectedVault({path:vaultPath}))message.textContent='';
    return;
   }
   const androidTreeUri=settings.androidTreeUri;
   await openVault({...settings,vaultPath,androidTreeUri,folders},{force:false});
   synced=false;syncStatus='';lastSyncAt=null;
   message.textContent='Хранилище подключено';
  }else{
   const inputs=form.elements;
   const syncthing={enabled:inputs.syncEnabled.checked,url:inputs.syncUrl.value.trim(),folderId:inputs.folderId.value.trim(),apiKey:inputs.apiKey.value,timeoutSeconds:Number(inputs.timeout.value||60),trustedPem:inputs.trustedPem.value};
   settings=await invoke('settings_save',{settings:{...settings,syncthing}});
   inputs.apiKey.value='';
   inputs.apiKey.placeholder=settings.apiKeyConfigured?'Настроен · оставьте пустым, чтобы сохранить':'Из настроек Syncthing';
   synced=false;syncStatus='';lastSyncAt=null;
   message.textContent='Настройки Syncthing сохранены';
  }
 }catch(e){message.textContent=(keepsPrevious?'Прежнее хранилище остаётся подключено. ':'')+String(e.message||e);}
 finally{busy=false;saveDayEdits();decorate();}
}
async function pickVault(command){
 if(vaultPickerOpen)return null;
 vaultPickerOpen=true;
 try{return await invoke(command);}
 finally{vaultPickerOpen=false;}
}
async function selectStartupVault(pending){
 document.body.insertAdjacentHTML('beforeend',`<dialog id="native-vault-setup" aria-labelledby="native-vault-setup-title" aria-describedby="native-vault-setup-help">
  <h1 id="native-vault-setup-title">Выберите хранилище</h1>
  <p id="native-vault-setup-help">Сначала выберите, где будут храниться данные Sloy.</p>
  <div class="vault-setup-actions">
   <button type="button" class="primary-button" data-vault-choice="default" autofocus>Использовать папку по умолчанию</button>
   <button type="button" class="secondary-button" data-vault-choice="other">Выбрать другую папку</button>
  </div>
  <p class="form-note">Sloy создаст папку в корне внутреннего хранилища. При первом подключении Android запросит доступ ко всем файлам.</p>
  <p class="form-note vault-setup-status" role="status"></p>
  ${vaultProgressHTML('setup')}
 </dialog>`);
 const dialog=$('#native-vault-setup');
 const message=dialog.querySelector('.vault-setup-status');
 message.textContent=settings.vaultPath?status:'';
 dialog.addEventListener('cancel',event=>event.preventDefault());
 dialog.showModal();
 await new Promise(resolve=>{
  async function connect(button,resume){
   if(busy)return;
   busy=true;
   const buttons=dialog.querySelectorAll('button');
   buttons.forEach(control=>control.disabled=true);
   message.textContent=resume?'':android&&button.dataset.vaultChoice==='other'?'Выберите папку в системном окне…':'Подключение хранилища…';
   try{
    if(resume){
     await openVaultWithSnapshot(resume,{resuming:true},dialog.querySelector('[data-vault-progress=setup]'));
    }else{
     const selection=await pickVault(button.dataset.vaultChoice==='default'?'vault_default':'vault_pick');
     if(!selection||!await configureSelectedVault(selection)){message.textContent='';return;}
    }
    dialog.close();
    resolve();
   }catch(error){message.textContent=String(error.message||error);}
   finally{busy=false;buttons.forEach(control=>control.disabled=false);if(!connected)(button||buttons[0]).focus();}
  }
  dialog.addEventListener('click',event=>{
   const button=event.target.closest('[data-vault-choice]');
   if(button)void connect(button);
  });
  if(pending)void connect(null,pending);
 });
 dialog.remove();
}
async function resumeStartupVault(pending){
 if(busy)return;
 busy=true;
 try{
  saveDayEdits();
  await engine.flush();
  await openVault(pending,{force:false,resuming:true});
  synced=false;syncStatus='';lastSyncAt=null;
  const storage=$('#native-settings');
  if(storage){
   storage.innerHTML=fields();
   updateSyncSettings($('#native-sync-form'));
  }
  binding?.toast('Хранилище подключено');
 }catch(error){
  binding?.toast('Прежнее хранилище остаётся подключено. '+String(error.message||error));
 }finally{busy=false;saveDayEdits();decorate();}
}
document.addEventListener('click',event=>{
 const tab=event.target.closest('[data-native-settings-tab]');
 if(tab)showSettingsTab(tab.dataset.nativeSettingsTab);
 if(event.target.closest(MANIFEST_BUTTON))exportVaultManifest();
 if(event.target.closest(SNAPSHOT_BUTTON))exportVaultSnapshot();
 if(event.target.closest('[data-native-sync-now]')&&settings.syncthing.enabled)check({force:true});
});
function dirtyModal(){const modal=$('#modal');if(!modal.open)return false;const form=modal.querySelector('form');if(!form)return true;if(!form.reportValidity())return true;form.requestSubmit();return modal.open;}
document.addEventListener('click',e=>{const b=e.target.closest('[data-native-sync],[data-native-browse],[data-native-rebuild],[data-native-recovery],[data-native-retry],[data-native-reload]');if(b){e.preventDefault();e.stopImmediatePropagation();(async()=>{if(b.hasAttribute('data-native-browse')){await browseVault();}else if(b.hasAttribute('data-native-recovery'))await recovery();else if(b.hasAttribute('data-native-reload')){engine.discardPending();$('#modal').close();await check();}else if(b.hasAttribute('data-native-retry')){$('#modal').close();await check({force:true,retry:true});}else if(!dirtyModal())await check({force:true,rebuild:b.hasAttribute('data-native-rebuild')});})().catch(error=>binding?.toast(String(error)));return;}const link=e.target.closest('a[href^="obsidian:"]');if(link){e.preventDefault();e.stopImmediatePropagation();engine.flush().then(()=>invoke('open_obsidian',{url:link.href})).catch(e=>binding?.toast(String(e)));return;}if(!connected&&e.target.closest('[data-action="new-task"],[data-action="new-project"],[data-action="new-area"],[data-action="new-habit"],.tree-create')){e.preventDefault();e.stopImmediatePropagation();binding?.toast('Сначала подключите хранилище в настройках');}},true);
const vaultWriteActions=new Set(['new-task','new-subtask','edit-task','select-task','toggle-done','edit-project','activate-task','edit-repeat','clear-wellbeing']);
const vaultDialogActions=new Set(['confirm-freeze','confirm-unfreeze','today-new-task','today-pick']);
document.addEventListener('click',event=>{
 if(connected&&!busy)return;
 const action=event.target.closest('button[data-action]');
 if(!action)return;
 if(!vaultDialogActions.has(action.dataset.action)&&
   !(action.closest('[data-vault-readonly]')&&vaultWriteActions.has(action.dataset.action)))return;
 event.preventDefault();
 event.stopImmediatePropagation();
 binding?.toast(connected?'Изменения доступны после синхронизации':'Сначала подключите хранилище в настройках');
},true);
document.addEventListener('change',e=>{if(e.target.name==='knowledgeMode')updateKnowledgeMode(e.target.form);else if(e.target.name==='syncEnabled')updateSyncSettings(e.target.form);});
document.addEventListener('invalid',e=>{if(!['native-vault-form','native-sync-form'].includes(e.target.form?.id))return;for(let parent=e.target.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;if(e.target.closest('#native-sync-options'))$('#native-sync-options').hidden=false;},true);
document.addEventListener('submit',e=>{if(['native-vault-form','native-sync-form'].includes(e.target.id)){e.preventDefault();e.stopImmediatePropagation();saveSettingsForm(e.target);}},true);
window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if(binding&&!dirtyModal())check({force:true});}});
if(!android)installTaskFileDrop({
 getVault:()=>settings.vaultPath,canWrite:()=>!!binding&&native.canWrite,
 canAttach:id=>binding?.canAttachFiles(id),attach:(target,links)=>binding?.attachFiles(target,links),
 invoke,toast:message=>binding?.toast(message)
});
const startup=startupScreen(document,()=>location.reload());
let pendingPreview;
try{
 settings=await invoke('settings_get');settings.folders={...defaults,...settings.folders};settings.syncthing??={};
 engine=new VaultEngine({verifySleep:request=>invoke('vault_visible_sleep',{request}),commit:(changes,vaultPath)=>invoke('vault_commit',{changes,vaultPath}),scan:async(rebuild,initial,vaultPath,writtenPaths)=>{startup.stage('scan');const report=await invoke('vault_scan',{rebuild,initial,vaultPath,writtenPaths});report.knowledge[date()]??=0;return report;},sync:()=>{if(settings.syncthing.enabled)startup.stage('sync');return invoke('syncthing_sync').catch(e=>({status:'error',message:String(e)}));}},{settings:{...settings.folders,vaultPath:settings.vaultPath,vaultName:settings.vaultPath.split(/[\\/]/).pop()},today:date,onVisibleSleep:source=>{if(source===engine)binding?.refreshVisibleSleep();},onState:(state,{saved,externalIds,readSleep:nextReadSleep})=>{
  if(!binding)return;
  // While the editor is open the displayed fields still describe the previous
  // view. Keep that merge base until the form has been saved or dismissed.
  if($('#modal').open||editingDayField()||pointerEditing)return false;
  applyDayEdits(state);
  readSleep=nextReadSleep;
  binding.set(state,{reset:!saved,externalIds});
 },onStatus:(kind,data)=>{if(kind==='ready'&&data.sync){synced=data.sync.status==='complete'&&!data.report.conflicts?.length;if(data.sync.status==='complete')lastSyncAt=new Date();syncStatus=data.sync.status==='complete'?(data.report.conflicts?.length?'Обмен завершён · есть конфликтные копии':''):data.sync.status==='disabled'?'':data.sync.message||'';}else if(kind==='ready'){if(data.report.conflicts?.length)synced=false;}else if(kind!=='checking')synced=false;if(kind==='ready')lastReport=data.report;status=kind==='error'?String(data.message||data):kind==='ready'?data.sync?.message||`Сверено файлов: ${data.report.filesChecked}; перечитано: ${data.report.filesRead}`:kind==='saving'?'Сохранение…':kind==='saved'?'Изменения записаны':kind==='checking'?'Синхронизация и сверка…':kind;if(kind==='ready'&&data.report.conflicts?.length)status+=' · Конфликтных копий: '+data.report.conflicts.length;if(kind==='error'&&data.code==='UnsupportedEdit')binding?.toast(status);paint();}});
 if(settings.vaultPath.trim()){
  try{await engine.reconcile({force:true});connected=true;}
  catch(e){status=String(e.message||e);}
 }
 pendingPreview=android?await invoke('vault_preview_pending').catch(()=>null):null;
 if(pendingPreview?.vaultPath?.startsWith('content://')){
  pendingPreview={...pendingPreview,folders:{...defaults,...pendingPreview.folders},syncthing:pendingPreview.syncthing??{}};
 }else pendingPreview=null;
 if(!connected){
  if(settings.requiresVaultSetup||pendingPreview){
   startup.show(false);
   await selectStartupVault(pendingPreview);
   startup.show(true);
   pendingPreview=null;
  }
  else history.replaceState(null,'','?page=settings');
 }
 document.body.insertAdjacentHTML('beforeend',vaultProgressHTML('global'));
 await import('./app.js');
}catch(error){
 startup.fail();
 throw error;
}
startup.finish();
$('#modal').addEventListener('close',scheduleViewRefresh);
// Wait until the gesture finishes before remounting views on a deferred scan.
document.addEventListener('pointerdown',()=>{pointerEditing=true;},true);
for(const event of ['pointerup','pointercancel'])document.addEventListener(event,()=>{pointerEditing=false;scheduleViewRefresh();},true);
window.addEventListener('blur',()=>{pointerEditing=false;});
document.addEventListener('focusout',event=>{if(event.target.matches('#reflection')||event.target.closest('#sleep-editor'))scheduleViewRefresh();});
document.addEventListener('click',event=>{
 if(event.target.closest('[data-sleep-verify]'))verifyVisibleDay(true);
 if(event.target.closest('[data-sleep-save],[data-sleep-cancel],[data-sleep-clear]')){
  scheduleViewRefresh();
  if(engine.sleepBindings)setTimeout(()=>binding?.refreshVisibleSleep(),0);
 }
});
if(desktopMcp){await configureMcp();setInterval(tickMcp,400);}
function checkWhenIdle(){
 if(vaultPickerOpen)return;
 if(connected&&!document.hidden&&!editingDayField()&&!$('#modal').open&&!document.activeElement?.matches('input,textarea,select'))check();
}
function onForeground(){
 if(!document.hidden&&visibleDay()&&engine.sleepBindings&&!vaultPickerOpen){verifyVisibleDay(true);return;}
 checkWhenIdle();
}
window.addEventListener('focus',onForeground);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)engine.flush().catch(()=>{});
 else onForeground();
});
setInterval(checkWhenIdle,60000);
if(window.__TAURI__.window){try{await registerWindowClose(window.__TAURI__.window.getCurrentWindow(),{dirtyModal,flush:()=>engine.flush(),toast:message=>binding?.toast(message)});}catch{}}

if(pendingPreview)void resumeStartupVault(pendingPreview);
