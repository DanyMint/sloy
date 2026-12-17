import test from 'node:test';
import assert from 'node:assert/strict';
import {dateFormats,displayDate,formatDate,parseDate,readDateFormat,saveDateFormat} from '../dist/date-format.js';

test('each format round-trips to the same ISO date without any timezone conversion',()=>{
 const date='2028-02-29';
 const values={dmy:'29.02.2028',ymd:'2028.02.29',mdy:'02.29.2028'};
 for(const format of Object.keys(dateFormats)){
  assert.equal(formatDate(date,format),values[format]);
  assert.equal(parseDate(values[format],format),date);
 }
 assert.equal(parseDate('05.12.2026','dmy'),'2026-12-05');
 assert.equal(parseDate('05.12.2026','mdy'),'2026-05-12');
});
test('rejects invalid days and wrong input order; distinguishes optional empty values',()=>{
 for(const value of ['29.02.2026','31.04.2026','17.13.2026','1.02.2026','2026-12-17','01.01.0000']){
  assert.equal(parseDate(value,'dmy'),null,value);
 }
 assert.equal(parseDate('  ','dmy'),'');
 assert.equal(formatDate('2026-02-29'),'');
 assert.equal(displayDate('2026-12-17',{weekday:'short'}),'чт');
 assert.equal(displayDate('2026-12-17',{day:'numeric'}),'17');
});
test('the default and stored locale affect only presentation',()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const storage=new Map();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
 try{
  assert.equal(readDateFormat(),'dmy');
  const date='2026-12-17';
  assert.equal(displayDate(date),'17.12.2026');
  assert.equal(saveDateFormat('ymd'),true);
  assert.equal(displayDate(date),'2026.12.17');
  assert.equal(saveDateFormat('bad'),false);
  assert.equal(displayDate(date,{weekday:'short',day:'numeric',month:'short'}),'чт, 2026.12.17');
  assert.equal(date,'2026-12-17');
 }finally{
  if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;
 }
});
