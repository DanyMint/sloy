import {addDays,shiftPeriod} from './model.js';

export const journalPeriods=['day','week','quarter','year'];

export function journalNavigationTarget(type,anchor,command){
 const index=journalPeriods.indexOf(type);
 if(index<0)return null;
 if(command==='journal-broader'||command==='journal-finer'){
  const next=journalPeriods[index+(command==='journal-broader'?1:-1)];
  return next?{type:next,anchor}:null;
 }
 if(command!=='journal-prev'&&command!=='journal-next')return null;
 const step=command==='journal-prev'?-1:1;
 if(type==='day'||type==='week')return {type,anchor:addDays(anchor,step*(type==='week'?7:1))};
 // Keep the selected day when possible, even at the end of a short month.
 const month=shiftPeriod('month',anchor,step*(type==='quarter'?3:12));
 const last=addDays(shiftPeriod('month',month,1),-1);
 return {type,anchor:month.slice(0,8)+String(Math.min(Number(anchor.slice(8)),Number(last.slice(8)))).padStart(2,'0')};
}

export function journalBlockTarget(blocks,active,direction,preferred){
 const from=blocks.find(block=>block.id===active);
 if(!from)return blocks[0]?.id;
 const horizontal=direction==='left'||direction==='right';
 const forward=direction==='right'||direction==='down';
 const start=horizontal?'left':'top',end=horizontal?'right':'bottom';
 const crossStart=horizontal?'top':'left',crossEnd=horizontal?'bottom':'right';
 const choices=blocks.filter(to=>{
  if(to===from)return false;
  const separated=forward?to[start]>=from[end]-1:to[end]<=from[start]+1;
  return separated&&Math.min(from[crossEnd],to[crossEnd])>Math.max(from[crossStart],to[crossStart]);
 });
 const gap=to=>Math.max(0,forward?to[start]-from[end]:from[start]-to[end]);
 const crossDistance=to=>Math.abs(to[crossStart]+to[crossEnd]-from[crossStart]-from[crossEnd]);
 return choices.sort((a,b)=>gap(a)-gap(b)||Number(b.id===preferred)-Number(a.id===preferred)||crossDistance(a)-crossDistance(b))[0]?.id;
}
