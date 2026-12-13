import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateCleaningDates} from '../lib/cleaning-estimates.mjs';
import {defaultSettings,normaliseSettings,publicSettings} from '../lib/core.mjs';
import handler from '../netlify/functions/cleaning-estimates.mjs';
const group='11111111-1111-4111-8111-111111111111';
const settings=normaliseSettings({...defaultSettings,services:[{id:'regular',name:'Black',pricePence:500,cadence:'four_weekly',squeegeeServiceId:group}],schedule:{mode:'backup',areaMode:'town',detectorVersion:5,backupAsOf:'2026-12-12',anchorMonday:'2026-12-07',cycleWeeks:4,collectionCycleWeeks:2,delayDays:1,rounds:[{town:'Bangor',week:2,day:2,groupId:group,label:'03',evidence:8},{town:'Millisle',week:4,day:2,groupId:group,label:'03',evidence:3}]}});
const request={town:'Bangor',items:[{serviceId:'regular',nextEmptyDate:'2026-12-15'},{serviceId:'regular',nextEmptyDate:'2026-12-29'}]};
test('date-only estimate supports each line and searches future collections without leaking private rules',()=>{
 const r=estimateCleaningDates(settings,request,{today:'2026-12-13'});
 assert.equal(r.estimatedOnly,true);assert.equal(r.items[0].date,'2026-12-16');assert.equal(r.items[1].date,'2027-01-13');assert.equal(r.items[1].matchedEmptyDate,'2027-01-12');
 assert.ok(!JSON.stringify(r).includes(group));assert.ok(!JSON.stringify(r).includes('evidence'));
 assert.equal(publicSettings(settings).cleaningEstimates,true);assert.equal(publicSettings(settings).schedule,undefined);
 assert.equal(estimateCleaningDates(settings,{...request,town:'Unknown'},{today:'2026-12-13'}).items[0].date,null);
 assert.throws(()=>estimateCleaningDates(settings,{...request,items:[{serviceId:'fake',nextEmptyDate:'2026-12-15'}]},{today:'2026-12-13'}));
 const old={...settings,schedule:{...settings.schedule,detectorVersion:4}};
 assert.equal(estimateCleaningDates(old,request,{today:'2026-12-13'}).items[0].date,null);
});
test('estimate endpoint rejects invalid identifiers without database access',async()=>{
 const r=await handler(new Request('https://example.invalid/api/cleaning-estimates',{method:'POST',body:JSON.stringify({widgetId:'invalid',...request})}));
 assert.equal(r.status,404);
});
