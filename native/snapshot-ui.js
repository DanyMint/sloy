export const SNAPSHOT_BUTTON='[data-native-snapshot-export]';

export const snapshotSettingsHTML=()=>`<section class="settings-section" aria-labelledby="sloy-snapshot-title">
 <div class="settings-row"><div class="settings-row-copy"><h2 id="sloy-snapshot-title">Снимок индекса</h2>
 <p>Сохранить sloy-index.snapshot в корень хранилища для нового устройства. Снимок содержит текст заметок; он может синхронизироваться вместе с хранилищем.</p></div>
 <button type="button" class="secondary-button" data-native-snapshot-export>Создать снимок</button></div>
 <p class="form-note" data-native-snapshot-status role="status"></p>
</section>`;

export async function showSnapshotPreview({invoke,settings,before,stillConnecting=()=>true}) {
 if(!before?.parentElement)return ()=>{};
 let timer;
 let preview;
 try {
  // Only the optional fast path gets a deadline; never time out the real scan.
  preview=await Promise.race([
   invoke('vault_snapshot_preview',{settings}),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);})
  ]);
 } catch {return ()=>{};}
 finally {clearTimeout(timer);}
 if(!preview?.cards?.length||!before.parentElement||!stillConnecting())return ()=>{};
 const document=before.ownerDocument;
 const panel=document.createElement('section');
 panel.className='settings-section';
 panel.dataset.vaultSnapshotPreview='';
 const title=document.createElement('h2');
 title.textContent='Предпросмотр из снимка';
 const note=document.createElement('p');
 note.className='form-note';
 note.textContent='Только чтение. Это копия с другого устройства; данные хранилища ещё сверяются.';
 panel.append(title,note);
 for(const card of preview.cards){
  const details=document.createElement('details');
  details.className='settings-details';
  const summary=document.createElement('summary');
  summary.textContent=card.title;
  const excerpt=document.createElement('p');
  excerpt.className='form-note';
  excerpt.textContent=card.excerpt;
  details.append(summary,excerpt);
  panel.append(details);
 }
 before.after(panel);
 return ()=>panel.remove();
}

// The snapshot is optional. Race neither the real scan nor its safe resume:
// only a preview that belongs to an in-flight connection can mount a panel.
export async function withSnapshotPreview(options,connect) {
 let connecting=true,remove=()=>{};
 void showSnapshotPreview({...options,stillConnecting:()=>connecting}).then(cleanup=>{
  if(connecting)remove=cleanup;
  else cleanup();
 }).catch(()=>{});
 try{return await connect();}
 finally{connecting=false;remove();}
}
