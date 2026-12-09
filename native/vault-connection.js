function withDeadline(read,timeoutMs){
 let timer;
 return Promise.race([
  Promise.resolve().then(read),
  new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Чтение папки не завершилось вовремя.')),timeoutMs);})
 ]).finally(()=>clearTimeout(timer));
}

// Preview may still be running in the document provider after the deadline.
// It cannot change the active vault, and a late answer must not save settings.
export async function connectCandidateVault(next,{preview,prepare,save,progress=()=>{},timeoutMs=45000}){
 let candidate,report;
 try{
  progress('Проверяем доступ и читаем заметки…');
  report=await withDeadline(()=>preview(next),timeoutMs);
  progress('Проверяем данные хранилища…');
  candidate=prepare(report,next);
 }catch(error){
  throw new Error('Не удалось прочитать папку. Выберите её в системном окне ещё раз или попробуйте другую локальную папку. '+String(error.message||error),{cause:error});
 }
 progress('Подключаем проверенную папку…');
 const settings=await save(next);
 return {candidate,settings,report};
}
