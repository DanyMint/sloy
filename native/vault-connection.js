export const previewStages={
 listing:'Ищем заметки в папке…',
 reading:'Индексируем заметки…',
 preparing:'Проверяем данные хранилища…',
 connecting:'Подключаем проверенную папку…'
};

export function formatPreviewEta(seconds){
 if(!Number.isFinite(seconds)||seconds<=0)return '';
 if(seconds<60)return 'меньше минуты';
 const minutes=Math.ceil(seconds/60);
 return minutes<60?'около '+minutes+' мин':'около '+Math.ceil(minutes/60)+' ч';
}

// The first sample can contain cached work. Estimate from progress observed
// during this session, rather than treating that work as newly read at once.
export function createPreviewProgress(now=Date.now){
 let first,last,rate=0,iteration=0;
 return status=>{
  const retry=Number.isInteger(status?.retry)?Math.max(0,status.retry):0;
  if(status?.phase!=='reading'||retry!==iteration){
   first=last=undefined;rate=0;iteration=retry;
  }
  if(status?.phase!=='reading')return {phase:'listing',...(retry?{retry}:{})};
  const current={at:now(),processed:Number.isInteger(status.processed)?Math.max(0,status.processed):0,
   total:Number.isInteger(status.total)&&status.total>0?status.total:null};
  if(current.total!==null)current.processed=Math.min(current.total,current.processed);
  const reused=Number.isInteger(status.reused)?Math.min(current.processed,Math.max(0,status.reused)):0;
  current.read=current.processed-reused;
  if(!last||current.processed<last.processed||current.total!==last.total||current.read<last.read){
   first=last=current;rate=0;
  }else if(current.read>last.read&&current.at>last.at){
   const observed=(current.read-last.read)/(current.at-last.at)*1000;
   rate=rate?rate*.65+observed*.35:observed;
   last=current;
  }
  const meaningful=current.total>current.processed&&last.at-first.at>=2000&&last.read-first.read>=2&&rate>0;
  const stale=current.at-last.at>8000;
  return {phase:'reading',processed:current.processed,total:current.total,
   reused,...(retry?{retry}:{}),etaSeconds:meaningful&&!stale?(current.total-current.processed)/rate:null};
 };
}

function watchPreview(read,progress,{intervalMs=400,now=Date.now}={}){
 if(!read)return ()=>{};
 let timer,stopped=false;
 const estimate=createPreviewProgress(now);
 const tick=async()=>{
  try{
   const status=await read();
   if(!stopped&&status)progress(estimate(status));
  }catch{/* Failure to read optional progress must not change the preview. */}
  if(!stopped)timer=setTimeout(tick,intervalMs);
 };
 timer=setTimeout(tick,intervalMs);
 return ()=>{stopped=true;clearTimeout(timer);};
}

// Preview only reads the candidate; the previous vault stays active until a
// successfully decoded candidate is saved. There is no application deadline:
// a provider may take longer for a large folder.
export async function connectCandidateVault(next,{preview,prepare,save,readStatus,clear,progress=()=>{},pollOptions}){
 let candidate,report;
 try{
  progress({phase:'listing'});
  const stop=watchPreview(readStatus,progress,pollOptions);
  try{
   try{report=await preview(next);}
   finally{stop();}
   progress({phase:'preparing'});
   candidate=await prepare(report,next);
  }catch(error){
   throw new Error('Не удалось прочитать папку. Выберите её в системном окне ещё раз или попробуйте другую локальную папку. '+String(error.message||error),{cause:error});
  }
  progress({phase:'connecting'});
  const settings=await save(next);
  return {candidate,settings,report};
 }finally{
  // No unload handler: interrupted work remains available for the next run.
  // Cleanup failure cannot roll back an already saved active vault.
  try{await clear?.();}catch{/* Best effort: startup can reopen the cached candidate. */}
 }
}
