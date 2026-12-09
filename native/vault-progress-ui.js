import {formatPreviewEta,previewStages} from './vault-connection.js';

export function vaultProgressHTML(slot){
 return `<div class="vault-index-progress" data-vault-progress="${slot}" hidden><div class="vault-index-stage" role="status"></div><progress aria-label="Индексация заметок"></progress><div class="vault-index-detail"></div></div>`;
}

export function paintVaultProgress(elements,slot,state,{connected=false,resuming=false}={}){
 for(const panel of elements){
  const show=!!state&&panel.dataset.vaultProgress===slot;
  if(panel.hidden===show)panel.hidden=!show;
  if(!show)continue;
  const title=panel.querySelector('.vault-index-stage'),detail=panel.querySelector('.vault-index-detail'),bar=panel.querySelector('progress');
  const stage=state.retry?'Файлы изменились во время чтения. Перепроверяем…':resuming&&state.phase==='listing'?'Продолжаем индексацию…':previewStages[state.phase];
  if(title.textContent!==stage)title.textContent=stage;
  const reading=state.phase==='reading',total=reading?state.total:null;
  bar.hidden=!reading&&state.phase!=='listing';
  if(total!==null){
   if(bar.max!==total)bar.max=total;
   if(!bar.hasAttribute('value')||bar.value!==state.processed)bar.value=state.processed;
  }else if(bar.hasAttribute('value'))bar.removeAttribute('value');
  const count=reading?'Файлов: '+state.processed+(total===null?'':' из '+total):'';
  const reused=reading&&state.reused?'из индекса: '+state.reused:'';
  const eta=reading&&formatPreviewEta(state.etaSeconds);
  const description=[count,reused,eta&&'осталось '+eta,connected&&'Прежнее хранилище пока подключено.'].filter(Boolean).join(' · ');
  if(detail.textContent!==description)detail.textContent=description;
 }
}
