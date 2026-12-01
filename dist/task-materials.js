function splitUrlTail(value){
 const text=value.replace(/[.,!?;:]+$/u,'');
 const extra=(text.match(/\)/g)||[]).length-(text.match(/\(/g)||[]).length;
 const closing=text.match(/\)+$/)?.[0].length||0;
 const address=text.slice(0,text.length-Math.max(0,Math.min(extra,closing)));
 return [address,value.slice(address.length)];
}

function webAddress(value){
 try{
  const url=new URL(value);
  return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url:null;
 }catch{return null;}
}

export function materialLinks(text){
 const pattern=/!?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|!?\[([^\]\n]*)\]\((<[^<>\n]+>|(?:[^\s()]|\([^\s()]*\))+)\)|<(https?:\/\/[^\s<>]+)>|https?:\/\/[^\s<>[\]]+/giu;
 const result=[];
 for(const match of text.matchAll(pattern)){
  const [raw,wiki,alias,label,destination,autolink]=match;
  const [address,suffix]=wiki?[wiki,'']:destination?[destination.replace(/^<|>$/g,''),'']:autolink?[autolink,'']:splitUrlTail(raw);
  const url=webAddress(address);
  if(!url&&!wiki&&(!destination||/^[a-z][\w+.-]*:/i.test(address)||address.startsWith('//')||address.startsWith('#')))continue;
  result.push({address,url,relative:!wiki&&!url,label:alias??label??'',suffix,start:match.index,end:match.index+raw.length});
 }
 return result;
}

export function maskQuickLinks(text){
 const links=materialLinks(text).filter(link=>link.url);
 let marker='\uE000';
 while(text.includes(marker))marker+='\uE000';
 let title=text;
 for(const [index,link] of [...links.entries()].reverse()){
  title=title.slice(0,link.start)+marker+index+marker+link.suffix+title.slice(link.end);
 }
 return {title,links,marker};
}

async function pageTitle(link){
 try{
  let html;
  if(window.nativeSloy)html=await window.nativeSloy.linkHtml(link.url.href);
  else {
   const response=await fetch(link.url.href,{signal:AbortSignal.timeout(2500),credentials:'omit',referrerPolicy:'no-referrer'});
   if(response.ok&&response.headers.get('content-type')?.includes('text/html'))html=(await response.text()).slice(0,256*1024);
  }
  if(!html)return '';
  const template=document.createElement('template');
  template.innerHTML=html;
  return template.content.querySelector('meta[property="og:title" i]')?.content.trim()||
   template.content.querySelector('title')?.textContent.trim()||'';
 }catch{return '';}
}

export async function resolveQuickLinks(parsed,links,marker,lookup=pageTitle){
 const metadata=new Map();
 for(const link of links)if(!metadata.has(link.url.href))metadata.set(link.url.href,lookup(link));
 let title=parsed.title;
 for(const [index,link] of links.entries()){
  const caption=(await metadata.get(link.url.href)||(link.label!==link.address?link.label:'')).replace(/\s+/gu,' ').slice(0,160);
  title=title.replace(marker+index+marker,()=>caption?'('+caption+')':'');
 }
 title=title.replace(/\s+([.,!?;:])/gu,'$1').replace(/\s+/gu,' ').trim();
 return {...parsed,title:/[\p{L}\p{N}\p{S}]/u.test(title)?title:links[0].url.hostname,
  attachments:[...new Map(links.map(link=>[link.url.href,link.address])).values()]};
}

function filePath(link,source){
 const address=link.address.split('#')[0];
 let path;
 try{path=decodeURIComponent(address);}catch{path=address;}
 const pieces=link.relative&&!path.startsWith('/')?source.split('/').slice(0,-1):[];
 for(const part of path.split('/')){
  if(part==='..'){if(!pieces.length)return '';pieces.pop();}
  else if(part&&part!=='.')pieces.push(part);
 }
 return pieces.join('/');
}

const formAttachments=new WeakMap();
export const getTaskAttachments=form=>[...(formAttachments.get(form)?.entries||[])];
export function addTaskAttachments(form,links){
 const draft=formAttachments.get(form);
 if(!draft)return;
 for(const link of links)if(!draft.entries.includes(link))draft.entries.push(link);
 draft.render();
}

export function initTaskMaterials(form,initialAttachments=[],signal){
 const list=form.querySelector('#task-attachment-list'),dialog=form.closest('dialog');
 const heading=form.querySelector('[data-task-panel="main"] .task-editor-heading');
 const footer=form.querySelector('[data-task-panel="main"] .task-editor-footer');
 const entries=[...initialAttachments];
 formAttachments.set(form,{entries,render});
 const editor=form.querySelector('#task-link-editor'),url=form.querySelector('#task-link-url'),label=form.querySelector('#task-link-label');
 const source=form.querySelector('#edit-source'),toggle=form.querySelector('[data-task-link-toggle]');
 const addFile=form.querySelector('[data-task-add-file]'),error=form.querySelector('#task-material-error');
 const native=window.nativeSloy,saveLink=form.querySelector('[data-task-link-insert]');
 let editingPath=null;
 addFile.hidden=!native;
 const targetOf=link=>link.url?.href||filePath(link,source.value);
 const openActions=()=>list.querySelector('.task-attachment-actions[open]');
 function positionActions(){
  const actions=openActions();
  if(!actions)return;
  const trigger=actions.querySelector('summary').getBoundingClientRect();
  const menu=actions.querySelector('.task-attachment-options');
  const frame=dialog.getBoundingClientRect();
  const top=Math.max(0,frame.top,getComputedStyle(heading).position==='sticky'?heading.getBoundingClientRect().bottom:0);
  const bottom=Math.min(innerHeight,frame.bottom,getComputedStyle(footer).position==='sticky'?footer.getBoundingClientRect().top:innerHeight);
  if(trigger.bottom<=top||trigger.top>=bottom){actions.open=false;return;}
  const below=bottom-trigger.bottom-8,above=trigger.top-top-8;
  const opensAbove=below<menu.scrollHeight+2&&above>below;
  actions.classList.toggle('opens-above',opensAbove);
  menu.style.maxHeight=Math.max(0,opensAbove?above:below)+'px';
 }
 dialog.addEventListener('scroll',positionActions,{signal,passive:true});
 window.addEventListener('resize',positionActions,{signal});
 form.addEventListener('pointerdown',event=>{
  const actions=openActions();
  if(actions&&!actions.contains(event.target))actions.open=false;
 });
 form.addEventListener('keydown',event=>{
  const actions=openActions();
  if(event.key!=='Escape'||!actions)return;
  event.preventDefault();
  event.stopPropagation();
  actions.open=false;
  actions.querySelector('summary').focus();
 });
 function render(){
  list.replaceChildren();
  const attachments=new Map();
  for(const [index,value] of entries.entries()){
   const link=materialLinks(value)[0];
   if(!link)continue;
   const path=targetOf(link);
   if(!path)continue;
   if(!attachments.has(path))attachments.set(path,{link,indices:[]});
   attachments.get(path).indices.push(index);
  }
  for(const [path,{link,indices}] of attachments){
   const row=document.createElement('li'),open=document.createElement(native?'button':'a');
   const actions=document.createElement('details'),trigger=document.createElement('summary'),buttons=document.createElement('div');
   actions.className='task-attachment-actions';
   actions.setAttribute('name','task-attachment-actions');
   actions.addEventListener('toggle',positionActions);
   trigger.className='icon-button';trigger.textContent='⋯';
   trigger.setAttribute('aria-label','Действия для «'+nameOf(link,path)+'»');
   buttons.className='task-attachment-options';
   open.className='task-attachment-name';
   if(native){
    open.type='button';
    open.onclick=async()=>{
     try{if(link.url)await native.openLink(path);else await native.openAttachment(path);}
     catch(e){error.textContent=String(e);}
    };
   }else if(link.url){open.href=path;open.target='_blank';open.rel='noopener noreferrer';}
   open.textContent=nameOf(link,path);
   const detail=document.createElement('small');
   detail.textContent=link.url?.hostname||path;
   open.append(detail);
   function action(text,run){
    const button=document.createElement('button');
    button.type='button';button.className='secondary-button';button.textContent=text;
    button.onclick=()=>{actions.open=false;run();};
    buttons.append(button);
   }
   if(link.url)action('Изменить',()=>showLink(true,link,path));
   action('Убрать',()=>{
    for(const index of indices.reverse())entries.splice(index,1);
    if(editingPath===path)showLink(false);
    render();toggle.focus();
   });
   actions.append(trigger,buttons);
   row.append(open,actions);list.append(row);
  }
  list.hidden=attachments.size===0;
 }
 function nameOf(link,path){
  return link.label||(link.url?link.address:path.split('/').at(-1));
 }
 function appendLink(text){
  addTaskAttachments(form,[text]);
 }
 function showLink(open,link,path=null){
  editingPath=path;
  editor.hidden=!open;
  toggle.setAttribute('aria-expanded',String(open&&!path));
  url.value=link?.address||'';
  label.value=link?.label||'';
  saveLink.textContent=path?'Сохранить ссылку':'Добавить ссылку';
  error.textContent='';
  (open?url:toggle).focus();
  if(open&&matchMedia('(max-width:650px)').matches)editor.scrollIntoView({block:'nearest'});
 }
 function insertLink(){
  const address=webAddress(url.value.trim());
  if(!address){error.textContent='Введите ссылку HTTP или HTTPS.';url.focus();return;}
  const name=label.value.trim().replace(/[[\]\r\n]/g,' ');
  const href=address.href.replace(/[()]/g,char=>encodeURIComponent(char));
  const entry=name?'['+name+']('+href+')':href;
  if(editingPath){
   const indices=[];
   for(const [index,value] of entries.entries()){
    const link=materialLinks(value)[0];
    if(link&&targetOf(link)===editingPath)indices.push(index);
   }
   for(const index of indices.slice(1).reverse())entries.splice(index,1);
   entries[indices[0]]=entry;
   render();
  }else appendLink(entry);
  showLink(false);
 }
 toggle.onclick=()=>showLink(editor.hidden);
 form.querySelector('[data-task-link-cancel]').onclick=()=>showLink(false);
 saveLink.onclick=insertLink;
 editor.addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.target.tagName!=='INPUT')return;
  event.preventDefault();insertLink();
 });
 addFile.onclick=async()=>{
  const submit=form.querySelector('[type="submit"]');
  addFile.disabled=submit.disabled=true;
  form.dataset.copyingAttachment='true';
  error.textContent='';
  try{
   const path=await native.pickAttachment();
   if(path&&form.isConnected&&form.closest('dialog').open)appendLink('[['+path+']]');
  }catch(e){error.textContent=String(e);}
  finally{addFile.disabled=submit.disabled=false;delete form.dataset.copyingAttachment;}
 };
 render();
}
