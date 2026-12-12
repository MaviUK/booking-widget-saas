import test from 'node:test';
import assert from 'node:assert/strict';
import {buildScheduledTest,scheduledTestPayload,dedicatedCustomerMatches,knownTestJobs,nextScheduledJob,verifyObservation,readNewTestJob,markJob,observationJob,movePendingTestDates,ACK} from '../lib/scheduled-test.mjs';
import endpoint from '../netlify/functions/scheduled-booking-test.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const one=id(1),regular=id(2),group=id(3),runId=id(4),customerId=id(5),jobId=id(6);
const services=[{id:one},{id:regular}],groups=[{id:group}];
const raw={confirmation:ACK,acknowledged:true,addressLine:'12 Test Road',postcode:'BT20 1AB',oneOffService:one,recurringService:regular,jobGroup:group,firstDate:'2026-12-10',secondDate:'2026-12-12'};
const plan=(patch={})=>buildScheduledTest({...raw,...patch},services,groups,'2026-11-29',runId);
const run=()=>{const p=plan();return {state:'ready',run_id:runId,property_hash:p.propertyHash,customer_name:p.name,customer_id:customerId,jobs:p.jobs};};
const customer=(jobs=[])=>({_id:customerId,name:run().customer_name,address:{addressDescription:'12 Test Rd BT20 1AB'},status:'active',jobs});

test('four separately planned zero-price jobs; one-off, two identical recurring, separate date',()=>{
 const p=plan();assert.equal(p.jobs.length,4);assert.deepEqual(p.jobs.map(j=>j.frequencyType),['adhoc','weeks','weeks','weeks']);
 assert.deepEqual(p.jobs.map(j=>j.firstCleaningDate),[raw.firstDate,raw.firstDate,raw.firstDate,raw.secondDate]);
 assert.ok(p.jobs.every(j=>j.pricePence===0&&j.jobGroup===group));
 assert.equal(p.customerPayload.email,undefined);assert.equal(p.customerPayload.phone,undefined);
 assert.match(p.customerPayload.notes,/DO NOT VISIT/);
 const payload=scheduledTestPayload(p.jobs[1],runId);assert.equal(payload.price,0);assert.equal(payload.frequencyInterval,4);assert.equal(payload.firstAppointment.initialDate,raw.firstDate);assert.equal(payload.date,raw.firstDate);
});
test('owner acknowledgement, current service, current group and safe dates required',()=>{
 for(const patch of [{acknowledged:false},{jobGroup:id(99)},{oneOffService:id(99)},{firstDate:'2026-11-30'},{secondDate:raw.firstDate},{addressLine:'12 Test Road BT21 1AB'}])assert.throws(()=>plan(patch));
});
test('dedicated customer must match exact marker and property, be active and have no contact details',()=>{
 assert.equal(dedicatedCustomerMatches(customer(),run()),true);
 for(const patch of [{name:'Real customer'},{email:'person@example.invalid'},{status:'inactive'},{address:{addressDescription:'13 Test Road BT20 1AB'}}])assert.equal(dedicatedCustomerMatches({...customer(),...patch},run()),false);
});
test('unexpected jobs on test customer stop the test',()=>{
 const j={_id:jobId,services:[one],price:0,jobGroup:group};
 assert.throws(()=>knownTestJobs(customer([j]),run()));
 const r=run();r.jobs=markJob(r,1,{externalJobId:jobId,status:'verified'});
 assert.equal(knownTestJobs(customer([j]),r).length,1);
 assert.throws(()=>knownTestJobs(customer([{...j,price:5}]),r));
});
test('next write only after previous manual verification; uncertain attempts cannot replay',()=>{
 const r=run();assert.equal(nextScheduledJob(r).ordinal,1);
 for(const state of ['job_attempted','job_visible','review','customer_uncertain','completed'])assert.equal(nextScheduledJob({...r,state}),null);
 r.jobs=markJob(r,1,{status:'visible'});assert.equal(nextScheduledJob(r),null);
 r.jobs=markJob(r,1,{status:'verified'});assert.equal(nextScheduledJob(r).ordinal,2);
});
test('actual date, cadence and group must match; duration is not a requirement',()=>{
 const j=plan().jobs[1],body={observed:true,groupMatches:true,actualDate:raw.firstDate,actualFrequency:'weeks',actualInterval:4};
 assert.equal(verifyObservation(j,body).verified,true);
 const result=verifyObservation({...j,expectedMinutes:5},{...body,actualMinutes:30});assert.equal(result.verified,true);assert.deepEqual(result.mismatches,[]);assert.equal('actualMinutes' in result.observation,false);
 assert.deepEqual(verifyObservation(j,{...body,actualDate:raw.secondDate,actualInterval:3,groupMatches:false}).mismatches,['first_date','frequency','job_group']);
 assert.throws(()=>verifyObservation(j,{...body,observed:false}));
});
test('job readback identifies new zero-price job only, not scheduling',async()=>{
 const r=run(),j=r.jobs[0],job={_id:jobId,services:[one],price:0,jobGroup:group};
 assert.equal(await readNewTestJob({getCustomer:async()=>customer([job])},r,j,[],{success:true}),jobId);
 assert.equal(await readNewTestJob({getCustomer:async()=>customer([job,{...job,_id:id(7)}])},r,j,[],{success:true}),null);
 assert.equal(await readNewTestJob({getCustomer:async()=>customer([{...job,price:5}])},r,j,[],{success:true}),null);
});
test('all scheduled test actions require an authenticated owner',async()=>{
 for(const action of ['status','catalogue','prepare','create_job','observe','cleanup','move_pending_dates']){
  const r=await endpoint(new Request('https://example.invalid/api/scheduled-booking-test',{method:'POST',body:JSON.stringify({action,businessId:id(9)})}));assert.equal(r.status,401);
 }
});

test('manual observation can be corrected without retrying any external write',()=>{
 const r=run();
 r.state='review';r.failure_code='manual_schedule_or_duration_mismatch';
 r.jobs=markJob(r,1,{status:'mismatch',externalJobId:jobId});
 assert.equal(observationJob(r).ordinal,1);
 assert.equal(nextScheduledJob(r),null);
 assert.equal(observationJob({...r,failure_code:'job_write_or_readback_uncertain'}),null);
 assert.equal(observationJob({...r,cleanup_confirmed_at:'2026-12-12'}),null);
 const j=observationJob(r);
 assert.equal(verifyObservation(j,{observed:true,groupMatches:true,actualDate:raw.firstDate,actualFrequency:'adhoc'}).verified,true);
 r.jobs=markJob(r,1,{status:'uncertain'});assert.equal(observationJob(r),null);
});

test('expired unsent test dates move forward without changing existing job evidence',()=>{
 const r=run();r.jobs=markJob(r,1,{status:'verified',externalJobId:jobId});
 const moved=movePendingTestDates(r,'2026-12-12');
 assert.deepEqual(moved[0],r.jobs[0]);
 assert.equal(moved[1].firstCleaningDate,moved[2].firstCleaningDate);
 assert.ok(moved[1].firstCleaningDate>='2026-12-26');
 assert.ok(moved[3].firstCleaningDate>moved[2].firstCleaningDate);
 assert.equal(moved[1].previousPlannedDates[0],raw.firstDate);
 assert.throws(()=>movePendingTestDates({...r,state:'review'},'2026-12-12'));
 r.jobs=markJob(r,2,{status:'verified',externalJobId:id(8)});
 assert.throws(()=>movePendingTestDates(r,'2026-12-12'));
});
test('one-click observation still requires explicit inspection',()=>{
 const j=plan().jobs[0];
 assert.throws(()=>verifyObservation(j,{matchesExpected:true}));
 assert.equal(verifyObservation(j,{observed:true,matchesExpected:true}).verified,true);
});
