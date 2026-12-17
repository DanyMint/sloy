const key='sloy-date-format';
export const dateFormats=Object.freeze({dmy:'ДД.ММ.ГГГГ',ymd:'ГГГГ.ММ.ДД',mdy:'ММ.ДД.ГГГГ'});
const known=value=>Object.hasOwn(dateFormats,value);
export function readDateFormat(){
 try{const value=localStorage.getItem(key);return known(value)?value:'dmy';}catch{return 'dmy';}
}
export function saveDateFormat(value){
 if(!known(value))return false;
 try{localStorage.setItem(key,value);return true;}catch{return false;}
}
function parts(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000'))return null;
 const date=new Date(value+'T12:00:00Z');
 return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value?value.split('-'):null;
}
export function formatDate(value,format=readDateFormat()){
 const p=parts(value);if(!p)return '';
 const [year,month,day]=p;
 return (format==='ymd'?[year,month,day]:format==='mdy'?[month,day,year]:[day,month,year]).join('.');
}
export function parseDate(value,format=readDateFormat()){
 if(typeof value!=='string')return null;
 const raw=value.trim();
 if(!raw)return '';
 const match=(format==='ymd'?/^(\d{4})\.(\d{2})\.(\d{2})$/:/^(\d{2})\.(\d{2})\.(\d{4})$/).exec(raw);
 if(!match)return null;
 const [,a,b,c]=match, day=format==='ymd'?[a,b,c]:format==='mdy'?[c,a,b]:[c,b,a];
 const iso=day.join('-');
 return parts(iso)?iso:null;
}
export function displayDate(value,options={day:'numeric',month:'short'}){
 if(options.day&&options.month&&!['numeric','2-digit'].includes(options.month)){
  const full=formatDate(value);
  if(!full)return '';
  if(!options.weekday)return full;
  return new Intl.DateTimeFormat('ru-RU',{weekday:options.weekday,timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'))+', '+full;
 }
 return parts(value)?new Intl.DateTimeFormat('ru-RU',{...options,timeZone:'UTC'}).format(new Date(value+'T12:00:00Z')):'';
}
