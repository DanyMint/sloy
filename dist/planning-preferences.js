export const WEEKLY_VIEW_KEY='kontur-weekly-source-view';
export const weeklyViews=['groups','list'];
export const normalizeWeeklyView=value=>weeklyViews.includes(value)?value:'groups';
export function readWeeklyView(storage){
 try{return normalizeWeeklyView((storage||window.localStorage).getItem(WEEKLY_VIEW_KEY));}catch{return 'groups';}
}
export function saveWeeklyView(value,storage){
 if(!weeklyViews.includes(value))return false;
 try{(storage||window.localStorage).setItem(WEEKLY_VIEW_KEY,value);return true;}catch{return false;}
}

export const ESTIMATE_MINIMUM_KEYS={task:'sloy-task-estimate-minimum',subtask:'sloy-subtask-estimate-minimum'};
export const DEFAULT_ESTIMATE_MINIMUMS={task:0.25,subtask:0.25};
export const MAX_ESTIMATE_HOURS=8760;
export const estimateInputValue=hours=>String(hours).replace('.',',');
export function parseEstimateHours(value){
 const text=value.trim();
 if(!/^\d+(?:[,.]\d{1,2})?$/.test(text))return null;
 const hours=Number(text.replace(',','.'));
 return hours<=MAX_ESTIMATE_HOURS?hours:null;
}
export function parseTaskEstimateHours(value){
 const text=value.trim();
 const bareHours=parseEstimateHours(text);
 if(bareHours!==null)return bareHours;
 const hoursOnly=/^(\d+(?:[,.]\d{1,2})?)\s*[hч]$/iu.exec(text);
 if(hoursOnly)return parseEstimateHours(hoursOnly[1]);
 const duration=/^(?:(\d+)\s*[hч]\s*)?(\d+)\s*(?:m|мин)$/iu.exec(text);
 if(!duration)return null;
 const hours=Number(duration[1]||0)+Number(duration[2])/60;
 // Store decimal hours at the same precision as the editor and planning totals.
 return hours<=MAX_ESTIMATE_HOURS?Math.round(hours*100)/100:null;
}
export function readEstimateMinimums(storage){
 const minimums={...DEFAULT_ESTIMATE_MINIMUMS};
 for(const [kind,key] of Object.entries(ESTIMATE_MINIMUM_KEYS)){
  try{minimums[kind]=parseEstimateHours((storage||window.localStorage).getItem(key)??'')??minimums[kind];}catch{}
 }
 return minimums;
}
export function saveEstimateMinimum(kind,hours,storage){
 if(!Object.hasOwn(ESTIMATE_MINIMUM_KEYS,kind)||!Number.isFinite(hours)||parseEstimateHours(String(hours))===null)return false;
 try{(storage||window.localStorage).setItem(ESTIMATE_MINIMUM_KEYS[kind],String(hours));return true;}catch{return false;}
}
export const estimateMinimum=(minimums,parentValue)=>minimums[parentValue.startsWith('task:')?'subtask':'task'];
export const taskEstimateHint=minimum=>`Минимум ${estimateInputValue(minimum)} ч · Например, 1h или 15m`;
