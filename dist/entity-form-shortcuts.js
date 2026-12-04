export function entityFormCommand(event){
 if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.shiftKey||event.metaKey)return;
 if(event.ctrlKey&&!event.altKey&&(event.key==='Enter'||event.code==='Enter'||event.code==='NumpadEnter'))return 'submit';
 if(!event.altKey||event.ctrlKey)return;
 if(event.code==='Digit1'||event.key==='1')return 'title';
 if(event.code==='Digit2'||event.key==='2')return 'description';
}

export function initEntityFormShortcuts(form,{
 title,description,revealTitle,revealDescription,
 submit=()=>form.requestSubmit(),enabled=()=>true,
}){
 title?.setAttribute('aria-keyshortcuts','Alt+1');
 description?.setAttribute('aria-keyshortcuts','Alt+2');
 form.addEventListener('keydown',event=>{
  const command=entityFormCommand(event);
  if(!command||!enabled(command,event))return;
  const field=command==='title'?title:command==='description'?description:null;
  if(command!=='submit'&&!field)return;
  event.preventDefault();
  if(event.repeat)return;
  if(command==='submit'){submit(event);return;}
  if(command==='title')revealTitle?.();
  else revealDescription?.();
  field.focus();
 });
}
