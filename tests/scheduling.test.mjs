import test from 'node:test';
import assert from 'node:assert/strict';
import {normaliseSchedule,bindCurrentRounds,calculateSchedule} from '../assets/scheduling.js';
import {defaultSettings,normaliseSettings,publicSettings} from '../lib/core.mjs';
import {getSqueegeeJobGroups} from '../lib/squeegee.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const groups=[1,6,11,16,20].map(n=>({id:id(n),description:'Round '+n}));
const rounds=[1,6,11,16].map((n,i)=>({week:i+1,day:0,groupId:id(n),label:'Round '+n}));
const policy={mode:'rounds',cycleWeeks:4,delayDays:0,anchorMonday:'2026-10-19',allowSameDay:true,rounds,blockedDates:[]};
const today='2026-10-19';
const calc=(date,settings=policy,catalogue=groups,now=today)=>calculateSchedule(settings,date,catalogue,{today:now});
test('four-week rota rotates from the explicitly configured Monday and wraps',()=>{
 for(const [date,week,group] of [['2026-10-19',1,1],['2026-10-26',2,6],['2026-11-02',3,11],['2026-11-09',4,16],['2026-11-16',1,1]]){
  assert.deepEqual(calc(date),{verified:false,date,jobGroup:id(group),groupLabel:'Round '+group,week,reason:'proposed_schedule_only'});
 }
});
test('next-day cleaning uses the actual cleaning day and cycle week, including DST and year boundaries',()=>{
 const next={...policy,delayDays:1};
 assert.equal(calc('2026-10-25',next).date,'2026-10-26');
 assert.equal(calc('2026-10-25',next).jobGroup,id(6));
 const weekly={mode:'rounds',cycleWeeks:1,delayDays:1,rounds:[{week:1,day:4,groupId:id(20)}]};
 assert.equal(calc('2026-12-31',weekly,groups,'2026-12-12').date,'2027-01-01');
});
test('missing rounds, closures, past rota and same-day bookings stay held, never guessed',()=>{
 assert.equal(calc('2026-10-20').reason,'no_round_for_cleaning_day');
 assert.equal(calc('2026-11-02',policy,[]).reason,'round_not_verified_in_account');
 assert.equal(calc('2026-11-02',{...policy,blockedDates:['2026-11-02']}).reason,'unavailable_cleaning_date');
 assert.equal(calc('2026-10-12',policy,groups,'2026-10-01').reason,'before_cycle_start');
 assert.equal(calc(today,{...policy,allowSameDay:false}).reason,'same_day_booking_review');
 assert.equal(calc(today,{mode:'manual'}).reason,'schedule_not_configured');
 assert.equal(calc('2027-01-17',{...policy,delayDays:1}).reason,'outside_booking_window');
});
test('invalid rota settings and duplicate weekday mappings are rejected',()=>{
 for(const patch of [{cycleWeeks:9},{delayDays:-1},{anchorMonday:'2026-10-20'},{anchorMonday:'2026-02-30'},{rounds:[]},{rounds:[rounds[0],rounds[0]]},{rounds:[{...rounds[0],groupId:'not-an-id'}]},{blockedDates:['2026-02-30']}])
  assert.throws(()=>normaliseSchedule({...policy,...patch}));
 assert.deepEqual(normaliseSchedule(undefined),{mode:'manual'});
 assert.equal(normaliseSchedule({...policy,cycleWeeks:1,rounds:[rounds[0]]}).anchorMonday,null);
});
test('round mapping must exist in the current account, and names are from Squeegee',()=>{
 const saved=bindCurrentRounds({...policy,rounds:rounds.map(r=>({...r,label:'fake name'}))},groups);
 assert.equal(saved.rounds[2].label,'Round 11');
 assert.throws(()=>bindCurrentRounds(policy,groups.slice(0,1)),/no longer/);
 const settings=normaliseSettings({...defaultSettings,schedule:saved});
 assert.deepEqual(settings.schedule,saved);
 assert.equal(publicSettings(settings).schedule,undefined);
 assert.ok(!JSON.stringify(publicSettings(settings)).includes(id(11)));
});
test('job group catalogue is read-only, returns bounded identifiers and labels',async()=>{
 const calls=[];
 const result=await getSqueegeeJobGroups('synthetic-key',async(url,opts)=>{
  calls.push({url,method:opts.method});
  assert.equal(opts.method,'GET');
  assert.equal(opts.redirect,'error');
  return {ok:true,json:async()=>({success:true,data:[...groups,groups[0],{id:'invalid',description:'bad'}]})};
 });
 assert.equal(calls.length,1);
 assert.ok(calls[0].url.endsWith('/public/job-groups'));
 assert.deepEqual(result,groups);
 await assert.rejects(getSqueegeeJobGroups('fake',async()=>({ok:true,json:async()=>({success:false,data:[]})})));
});

test('fortnightly bin collections find a later suitable cleaning round, not an unrelated weekday',()=>{
 const s={...policy,collectionCycleWeeks:2,delayDays:1,rounds:[{week:3,day:1,groupId:id(11)}]};
 const p=calc('2026-10-19',s);
 assert.equal(p.date,'2026-11-03');assert.equal(p.matchedEmptyDate,'2026-11-02');assert.equal(p.jobGroup,id(11));
 assert.equal(calc('2026-10-20',s).reason,'no_matching_collection_round');
 assert.equal(calc('2026-10-19',{...s,collectionCycleWeeks:0}).reason,'no_round_for_cleaning_day');
 assert.equal(calc('2026-10-19',{...s,blockedDates:['2026-11-03']}).date,'2026-12-01');
 assert.throws(()=>normaliseSchedule({...s,collectionCycleWeeks:9}));
});
