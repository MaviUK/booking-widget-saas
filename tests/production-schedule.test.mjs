import test from 'node:test';
import assert from 'node:assert/strict';
import {VERIFIED_SCHEDULE_CONTRACT,TESTED_SCHEDULE_BASIS,createScheduleResolver,scheduleCompatibility,validateActivationMappings} from '../lib/production-schedule.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const groups=[{id:id(1),description:'Round 1'},{id:id(2),description:'Round 2'}];
const one={id:'one',cadence:'one_off',squeegeeServiceId:id(3)};
const recurring={id:'regular',cadence:'four_weekly',squeegeeServiceId:id(4)};
const weekly={...recurring,cadence:'weekly'};
const settings={services:[one,recurring],schedule:{mode:'rounds',cycleWeeks:4,delayDays:1,anchorMonday:'2026-12-07',rounds:[{week:1,day:1,groupId:id(1)},{week:2,day:1,groupId:id(2)}]}};
const contract={verified:true,cadences:['adhoc','weeks:4']};
const request={service:recurring,nextEmptyDate:'2026-12-14'};
test('real booking resolver stays locked until tested platform contract is released',()=>{
 assert.equal(VERIFIED_SCHEDULE_CONTRACT,null);
 assert.equal(scheduleCompatibility(settings),false);
 const p=createScheduleResolver(settings,groups,{allowWritePlan:true,today:'2026-12-12'})(request);
 assert.equal(p.verified,false);assert.equal(p.reason,'cadence_not_verified');
});
test('a released tested contract uses the actual cleaning day and mapped group',()=>{
 const p=createScheduleResolver(settings,groups,{contract,allowWritePlan:true,today:'2026-12-12'})(request);
 assert.equal(p.verified,true);assert.equal(p.date,'2026-12-15');assert.equal(p.jobGroup,id(2));assert.equal(p.scheduleBasis,TESTED_SCHEDULE_BASIS);
 assert.equal(scheduleCompatibility(settings,contract),true);
 assert.equal(createScheduleResolver(settings,groups,{contract,today:'2026-12-12'})(request).verified,false);
});
test('recurrence cannot escape its assigned round on later weeks',()=>{
 const p=createScheduleResolver(settings,groups,{contract:{verified:true,cadences:['weeks:1']},allowWritePlan:true,today:'2026-12-12'})({...request,service:weekly});
 assert.equal(p.verified,false);assert.equal(p.reason,'recurrence_round_conflict');
 assert.equal(scheduleCompatibility({...settings,services:[weekly]},contract),false);
});
test('approval checks current service and group catalogue',()=>{
 assert.equal(validateActivationMappings(settings,[{id:id(3)},{id:id(4)}],groups,contract),true);
 assert.throws(()=>validateActivationMappings(settings,[{id:id(3)}],groups,contract));
 assert.throws(()=>validateActivationMappings(settings,[{id:id(3)},{id:id(4)}],[groups[0]],contract));
});

test('search skips a candidate whose recurring cadence does not fit the fixed round',()=>{
 const schedule={...settings.schedule,collectionCycleWeeks:2,rounds:[{week:1,day:1,groupId:id(1)},{week:3,day:1,groupId:id(2)}]};
 const p=createScheduleResolver({...settings,schedule},groups,{today:'2026-12-07'})({service:recurring,nextEmptyDate:'2026-12-07'});
 assert.equal(p.date,'2026-12-08');
 const everyTwo={...recurring,cadence:'custom',frequencyType:'weeks',frequencyInterval:2};
 const q=createScheduleResolver({...settings,schedule:{...schedule,rounds:[{week:1,day:1,groupId:id(1)},{week:2,day:1,groupId:id(2)},{week:4,day:1,groupId:id(2)}],collectionCycleWeeks:1}},groups,{today:'2026-12-07'})({service:everyTwo,nextEmptyDate:'2026-12-07'});
 assert.equal(q.date,'2026-12-15');assert.equal(q.jobGroup,id(2));
});
