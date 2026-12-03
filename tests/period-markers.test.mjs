import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adjacentPeriodsHTML,diaryWeekHTML} from '../dist/wellness-pages.js';

test('today and selected day remain independent and the diary entry marker stays available',()=>{
 const state={habitEntries:{},dayLogs:{'2026-12-04':{wellbeing:7}}};
 const html=diaryWeekHTML(state,'2026-12-05','2026-12-04');
 assert.equal((html.match(/aria-current="date"/g)||[]).length,1);
 assert.match(html,/is-today has-entry"[^>]*data-date="2026-12-04"[^>]*aria-current="date" aria-pressed="false"[^]*?<small>7 \/ 10<\/small>/);
 assert.match(html,/well-week-day selected +"[^>]*data-date="2026-12-05"[^>]*aria-pressed="true"/);
 assert.match(diaryWeekHTML(state,'2026-12-04','2026-12-04'),/well-week-day selected is-today has-entry/);
});

test('week, quarter, and year keep current and selected states separate',()=>{
 for(const type of ['week','quarter','year']){
  const html=adjacentPeriodsHTML(type,'2026-12-04','2026-12-04');
  assert.match(html,/period-choice selected is-current-period"[^>]*aria-pressed="true" aria-current="date"/);
 }
 const away=adjacentPeriodsHTML('year','2025-12-04','2026-12-04');
 assert.match(away,/period-choice selected "[^>]*data-date="2025-01-01"[^>]*aria-pressed="true"/);
 assert.match(away,/period-choice  is-current-period"[^>]*data-date="2026-01-01"[^>]*aria-pressed="false" aria-current="date"/);
});

test('quarter shows and marks its middle month only for the current calendar year',()=>{
 const html=adjacentPeriodsHTML('quarter','2026-11-04','2026-11-04');
 assert.equal((html.match(/is-current-month/g)||[]).length,1);
 assert.match(html,/period-month is-current-month">нояб/iu);
 assert.doesNotMatch(adjacentPeriodsHTML('quarter','2025-11-04','2026-11-04'),/is-current-month/);
});
