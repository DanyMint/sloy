export function createDayRollover(initialDay,{readDay,canAdvance,advance}){
 let currentDay=initialDay;
 return ()=>{
  const nextDay=readDay();
  if(nextDay===currentDay||!canAdvance())return false;
  advance(nextDay);
  currentDay=nextDay;
  return true;
 };
}
