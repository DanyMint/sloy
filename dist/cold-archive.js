// Archive queries only happen inside the archive page. Results live in this view, not in workspace state.
const kinds={project:'Проекты',task:'Задачи',idea:'Идеи'};
const el=(doc,tag,text='')=>{const node=doc.createElement(tag);node.textContent=text;return node;};
function button(doc,text,action){
 const node=el(doc,'button',text);node.type='button';node.className='secondary-button';
 node.addEventListener('click',action);return node;
}
export function mountColdArchive(root,adapter){
 const doc=root.ownerDocument;
 let kind='project',branch=null,cursor=null,cards=[],ticket=0,selected=null,query='',content=false,limited=false;
 const tabs=el(doc,'div'),form=el(doc,'form'),input=el(doc,'input'),label=el(doc,'label'),body=el(doc,'input'),submit=el(doc,'button','Найти'),status=el(doc,'p'),results=el(doc,'div'),parent=el(doc,'div'),note=el(doc,'section');
 input.type='search';input.maxLength=256;input.placeholder='Поиск в архиве';input.setAttribute('aria-label','Поиск в архиве');
 body.type='checkbox';label.append(body,doc.createTextNode(' По тексту'));
 submit.type='submit';submit.className='secondary-button';form.append(input,label,submit);
 status.setAttribute('role','status');status.className='flow-empty';
 form.className='archive-search';
 tabs.className='scope-actions';
 const tabButtons=new Map(Object.entries(kinds).map(([key,title])=>[key,button(doc,title,()=>{
  kind=key;branch=null;query='';input.value='';load(true);
 })]));
 tabs.append(...tabButtons.values());
 root.append(el(doc,'h2','Архивные файлы'),tabs,form,parent,status,results,note);
 const remember=p=>{branch=p;query='';input.value='';load(true);};
 function render(){
  for(const [key,node] of tabButtons)node.setAttribute('aria-pressed',String(key===kind));
  parent.replaceChildren();
  if(branch){
   const path=branch.split('/');
   parent.append(button(doc,'Назад',()=>{kind='project';remember(path.length>4?path.slice(0,-2).join('/'):null);}),button(doc,kind==='project'?'Задачи проекта':'Подпроекты',()=>{
    kind=kind==='project'?'task':'project';load(true);
   }));
  }
  results.replaceChildren();
  for(const card of cards){
   const row=el(doc,'div');
   row.className='project-archive-row';
   row.append(button(doc,card.title,()=>open(card)));
   if(card.branch)row.append(button(doc,'Открыть ветку',()=>{kind='task';remember(card.branch);}));
   results.append(row);
  }
  if(cursor)results.append(button(doc,'Следующая порция',()=>load(false)));
 }
 async function open(card){
  const current=++ticket;selected=card.path;note.replaceChildren(el(doc,'p','Открываем карточку…'));
  try{
   const data=await adapter.archiveRead(card.path);
   if(current!==ticket||!root.isConnected||selected!==card.path)return;
   const pre=el(doc,'pre',data.body);pre.className='archive-note-text';
   note.replaceChildren(el(doc,'h3',data.card.title),pre);
  }catch(error){if(current===ticket&&root.isConnected)note.replaceChildren(el(doc,'p',String(error?.message||error)));}
 }
 async function load(reset){
  const current=++ticket;selected=null;note.replaceChildren();
  if(reset){cursor=null;cards=[];limited=false;}
  const position=cursor;cursor=null;render();
  status.textContent=query?'Ищем в архиве…':'Читаем эту часть архива…';
  try{
   const page=await adapter.archiveList({kind,branch,query,content,cursor:position});
   if(current!==ticket||!root.isConnected)return;
   if(page.enabled===false){
    tabs.replaceChildren();form.remove();parent.replaceChildren();results.replaceChildren();
    status.textContent='Отдельный архив файлов пока не настроен.';
    return;
   }
   cards.push(...page.cards);cursor=page.cursor;limited||=page.bytesLimited;
   status.textContent=(cards.length?'':cursor?'В этой порции ничего не найдено.':'Архивных карточек не найдено.')+(limited?' Поиск по тексту проверяет первые 512 КиБ каждой заметки.':'');
  }catch(error){if(current!==ticket||!root.isConnected)return;cursor=position;status.textContent=String(error?.message||error);}
  render();
 }
 form.addEventListener('submit',event=>{
  event.preventDefault();query=input.value.trim();content=body.checked;load(true);
 });
 load(true);
}
