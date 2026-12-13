import test from 'node:test';
import assert from 'node:assert/strict';
import {planProductionBooking,executeProductionBooking,jobPayload,customerPayload} from '../lib/production-engine.mjs';
import {matchesProductionCustomer,matchesCreatedCustomer,jobBaseline,identifyPostedJob,productionSqueegee} from '../lib/production-squeegee.mjs';
import {TESTED_SCHEDULE_BASIS} from '../lib/production-schedule.mjs';
import {productionContext} from '../lib/production-runtime.mjs';
import {productionLedger} from '../lib/production-ledger.mjs';
import {defaultSettings} from '../lib/core.mjs';
import {ukBookingToday} from '../assets/booking-date.js';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const [biz,ref,cust,s1,s2,s3,group]=[1,2,3,4,5,6,7].map(id);
const today=ukBookingToday(),date=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
const services=[
 {id:'black',name:'Black domestic',group:'Black',subgroup:'Household',pricePence:500,cadence:'four_weekly',squeegeeServiceId:s1},
 {id:'blue',name:'Blue commercial',group:'Blue',subgroup:'660L',pricePence:3500,cadence:'one_off',squeegeeServiceId:s2},
 {id:'brown',name:'Brown commercial',group:'Brown',subgroup:'1100L',pricePence:2700,cadence:'custom',frequencyType:'weeks',frequencyInterval:6,squeegeeServiceId:s3}
];
const settings={...defaultSettings,services};
const catalogue=services.map(s=>({id:s.squeegeeServiceId}));
const contact={customerName:'Synthetic Example',addressLine:'12 Example Road',postcode:'BT20 1AB',email:'fake@example.invalid',phone:'07700900123'};
const items=[{serviceId:'black',quantity:2,nextEmptyDate:today},{serviceId:'blue',quantity:1,nextEmptyDate:date},{serviceId:'brown',quantity:1,nextEmptyDate:today}];
const raw={...contact,items};
const resolveSchedule=async({nextEmptyDate})=>({verified:true,date:nextEmptyDate,jobGroup:group});
const makePlan=(input=raw,resolver=resolveSchedule)=>planProductionBooking(input,settings,catalogue,resolver);
function fixture({match='not_found',existing=[],failAt=0,unverifiedAt=0,acceptedSchedule=false,customerOverrides={},claimKind='reserved',customerTimeout=false,gate=true,stopAfter=0}={}){
 let writes=[],customerPosts=0,jobPosts=0,rows=existing.map(x=>({...x})),states={},customerState='pending',final=null,claims=0,enabled=gate;
 const customer=()=>({_id:cust,name:contact.customerName,address:{addressDescription:'12 Example Rd BT20 1AB'},status:'active',email:contact.email,phoneNumber:contact.phone,...customerOverrides,jobs:rows});
 const ledger={
   async reserve(p){claims++;p.jobs.forEach(j=>states[j.ordinal]={state:'pending'});return {kind:claimKind,id:ref,state:claimKind==='duplicate'?'confirmed':'processing'};},
   async customer(_id,from,to,extra={}){assert.equal(customerState,from);customerState=to;},
   async job(_id,n,from,to,extra={}){assert.equal(states[n].state,from);states[n]={state:to,...extra};},
   async holdPending(_id,reason){for(const k of Object.keys(states))if(states[k].state==='pending')states[k]={state:'held',failure_code:reason};},
   async finish(_id,state,reason){final={state,reason};}
 };
 const api={
   async match(){return {status:match,customerId:cust};},
   async getCustomer(){return customer();},matchesCustomer:matchesProductionCustomer,matchesCreatedCustomer,baseline:jobBaseline,
   async createCustomer(payload){assert.equal(customerState,'attempted');customerPosts++;assert.equal(payload.reference,ref);if(customerTimeout)throw Error('timeout');return cust;},
   async createJob(_id,payload){jobPosts++;assert.equal(states[jobPosts].state,'attempted');writes.push(payload);if(jobPosts===failAt)throw Error('timeout');const jobId=id(100+jobPosts);rows.push({_id:jobId,services:payload.services,jobGroup:payload.jobGroup,price:payload.price});return {success:true,data:jobId};},
   async verifyJob(_id,job,before,write){const observed=identifyPostedJob(customer(),job,before,write);if(stopAfter===job.ordinal)enabled=false;return observed?{...observed,scheduleVerified:!acceptedSchedule&&job.ordinal!==unverifiedAt,...(acceptedSchedule?{scheduleAccepted:true}:{})}:null;}
 };
 return {ledger,api,mayWrite:async()=>enabled,inspect:()=>({writes,customerPosts,jobPosts,states,customerState,final,claims})};
}
async function run(opts={},input=raw,resolver=resolveSchedule){const f=fixture(opts);const result=await executeProductionBooking({plan:await makePlan(input,resolver),clientRef:ref,...f});return {...f.inspect(),result};}

test('server-priced basket expands identical bins and distinct collection dates, sizes and frequencies',async()=>{
 const plan=await makePlan({...raw,items:items.map(i=>({...i,pricePence:1,frequencyType:'adhoc'}))});
 assert.equal(plan.jobs.length,4);assert.equal(plan.ready,true);
 assert.deepEqual(plan.jobs.map(j=>j.pricePence),[500,500,3500,2700]);
 assert.deepEqual(plan.jobs.map(j=>j.firstCleaningDate),[today,today,date,today]);
 assert.equal(plan.jobs[2].size,'660L');assert.equal(plan.jobs[3].frequencyInterval,6);
 assert.deepEqual(jobPayload(plan.jobs[0],ref),{services:[s1],price:5,frequencyType:'weeks',frequencyInterval:4,date:today,firstAppointment:{tags:[],initialDate:today},jobGroup:group,tags:[],notes:'BookingKit '+ref+' / bin 1 / Black domestic / emptying '+today});
 assert.equal('frequencyInterval' in jobPayload(plan.jobs[2],ref),false);
});
test('same property and basket is one fingerprint regardless of ref, street abbreviation or order',async()=>{
 const a=await makePlan(),b=await makePlan({...raw,addressLine:'12 Example Rd',email:'changed@example.invalid',items:[...items].reverse()});
 assert.equal(a.fingerprint,b.fingerprint);
 const c=await makePlan({...raw,items:[{...items[0],quantity:1},...items.slice(1)]});assert.notEqual(c.fingerprint,a.fingerprint);
 const d=await makePlan({...raw,addressLine:'13 Example Rd'});assert.notEqual(d.fingerprint,a.fingerprint);
});
test('same service with separate dates produces separate jobs',async()=>{
 const p=await makePlan({...raw,items:[{serviceId:'black',quantity:1,nextEmptyDate:today},{serviceId:'black',quantity:1,nextEmptyDate:date}]});assert.deepEqual(p.jobs.map(j=>j.firstCleaningDate),[today,date]);
});
test('stale service mapping rejected and cleaning before emptying rejected',async()=>{
 await assert.rejects(planProductionBooking(raw,settings,[],resolveSchedule),/stale_service_mapping/);
 await assert.rejects(makePlan(raw,async()=>({verified:true,date:today,jobGroup:group})),/clean_before_emptying/);
});
test('monthly mapping needs independently verified semantics',async()=>{
 const monthly={...settings,services:[{...services[0],cadence:'custom',frequencyType:'months',frequencyInterval:2}]};
 const p=await planProductionBooking({...contact,items:[items[0]]},monthly,catalogue,resolveSchedule);
 assert.equal(p.ready,false);assert.equal(p.jobs[0].frequencyType,'dayOfMonth');
});
test('no verified schedule or launch permission means no ledger and no API writes',async()=>{
 for(const f of [await run({},raw,null),await run({gate:false})]){assert.equal(f.result.status,'held');assert.equal(f.claims,0);assert.equal(f.jobPosts,0);assert.equal(f.customerPosts,0);}
});
test('new customer then four individually verified jobs with identical bins allowed',async()=>{
 const f=await run();assert.equal(f.result.status,'confirmed');assert.equal(f.customerPosts,1);assert.equal(f.jobPosts,4);assert.equal(f.customerState,'created');assert.equal(f.final.state,'confirmed');
 assert.deepEqual(Object.values(f.states).map(s=>s.state),['verified','verified','verified','verified']);assert.equal(new Set(Object.values(f.states).map(s=>s.external_job_id)).size,4);
});
test('existing customer gets jobs without a duplicate account',async()=>{
 const f=await run({match:'matched',existing:[{_id:id(10),services:[id(11)],price:3}]});assert.equal(f.customerPosts,0);assert.equal(f.jobPosts,4);assert.equal(f.customerState,'matched');assert.equal(f.result.status,'confirmed');
});
test('pre-existing same service needs review but multiple identical bins within booking do not',async()=>{
 const f=await run({match:'matched',existing:[{_id:id(10),services:[s1],price:5}]});assert.equal(f.jobPosts,0);assert.equal(f.result.reason,'existing_service_review');assert.ok(Object.values(f.states).every(s=>s.state==='held'));
});
test('inactive and conflicting customers, repeated claim and busy tenant do not write',async()=>{
 for(const match of ['reactivation_required','needs_review']){const f=await run({match});assert.equal(f.customerPosts,0);assert.equal(f.jobPosts,0);assert.equal(f.result.status,'review');}
 for(const claimKind of ['duplicate','conflict','busy_or_review']){const f=await run({claimKind});assert.equal(f.customerPosts,0);assert.equal(f.jobPosts,0);assert.equal(f.result.status,claimKind);}
});
test('customer POST timeout is never retried and all bins held',async()=>{
 const f=await run({customerTimeout:true});assert.equal(f.customerPosts,1);assert.equal(f.jobPosts,0);assert.equal(f.customerState,'uncertain');assert.equal(f.result.reason,'customer_uncertain');assert.ok(Object.values(f.states).every(s=>s.state==='held'));
});
test('partial success preserves first job, uncertain second and held remaining bins',async()=>{
 const f=await run({failAt:2});assert.equal(f.jobPosts,2);assert.equal(f.result.reason,'job_uncertain');assert.deepEqual(Object.values(f.states).map(s=>s.state),['verified','uncertain','held','held']);assert.equal(f.result.verifiedJobs,1);
});
test('visible job without date/recurrence verification remains uncertain with its ID',async()=>{
 const f=await run({unverifiedAt:1});assert.equal(f.jobPosts,1);assert.equal(f.states[1].state,'uncertain');assert.equal(f.states[1].external_job_id,id(101));assert.equal(f.states[1].failure_code,'schedule_readback_unverified');assert.equal(f.result.status,'review');
});
test('switch off during booking stops subsequent writes and retains verified jobs',async()=>{
 const f=await run({stopAfter:1});assert.equal(f.jobPosts,1);assert.equal(f.result.reason,'partial_success');assert.equal(f.states[1].state,'verified');assert.equal(f.states[2].state,'held');
});
test('existing account recheck accepts corroboration but new customer creation retains stricter readback',()=>{
 const row={_id:cust,name:contact.customerName,address:{addressDescription:'12 Example Rd BT20 1AB'},status:'active',email:contact.email,phoneNumber:'+44 7700 900123'};
 assert.equal(matchesProductionCustomer(row,contact),true);assert.equal(matchesProductionCustomer({...row,email:'old@example.invalid'},contact),true);
 assert.equal(matchesProductionCustomer({...row,name:'Partner',email:'old@example.invalid'},contact),true);
 assert.equal(matchesProductionCustomer({...row,name:'Partner',email:'old@example.invalid',phoneNumber:'07700900999'},contact),false);
 assert.equal(matchesCreatedCustomer(row,contact),true);assert.equal(matchesCreatedCustomer({...row,email:'old@example.invalid'},contact),false);assert.equal(matchesCreatedCustomer({...row,name:'Partner'},contact),false);
 assert.equal(matchesProductionCustomer({...row,status:'inactive'},contact),false);
});
test('job GET readback checks service, price, group and new identifier; does not prove date',async()=>{
 const job=(await makePlan()).jobs[0];const row={jobs:[{_id:id(10),services:[s1],jobGroup:group,price:5}]};
 assert.deepEqual(identifyPostedJob(row,job,[],{success:true}),{jobId:id(10),scheduleVerified:false});
 assert.equal(identifyPostedJob(row,job,jobBaseline(row),{}),null);
 assert.equal(identifyPostedJob({jobs:[{...row.jobs[0],price:4}]},job,[],{}),null);
 assert.equal(identifyPostedJob({jobs:[...row.jobs,{...row.jobs[0],_id:id(11)}]},job,[],{}),null);
});
test('live Squeegee adapter blocks all POSTs by default and does not call fetch',async()=>{
 let calls=0;const api=productionSqueegee('fake',{request:async()=>{calls++;throw Error('unexpected');}});
 await assert.rejects(api.createCustomer(customerPayload(raw,ref)),/writes disabled/);
 await assert.rejects(api.createJob(cust,{}),/writes disabled/);assert.equal(calls,0);
});
test('real adapter sends one POST only on transport failure',async()=>{
 let calls=0;const api=productionSqueegee('fake',{mayWrite:async()=>true,request:async(_url,opts)=>{calls++;assert.equal(opts.method,'POST');throw Error('timeout');}});
 await assert.rejects(api.createJob(cust,{}),/timeout/);assert.equal(calls,1);
});
test('ledger reserves atomically and all subsequent updates include tenant, booking and previous state',async()=>{
 const requests=[];const ledger=productionLedger(biz,async(path,opts)=>{requests.push({path,opts});return path.startsWith('/rpc')?{kind:'reserved',id:ref}:[{}];});
 await ledger.reserve(await makePlan(),ref);await ledger.customer(ref,'pending','attempted');await ledger.job(ref,1,'pending','attempted');
 assert.equal(requests[0].opts.body.p_business,biz);assert.equal(requests[0].opts.body.p_jobs.length,4);
 assert.ok(requests.slice(1).every(r=>r.path.includes('business_id=eq.'+biz)&&r.path.includes('=eq.pending')));
});
test('global production switch cannot be enabled through a fabricated business setting',async()=>{
 const c=await productionContext(biz,async path=>path.startsWith('/form_settings')?[{settings,updated_at:'now'}]:path.startsWith('/integration_credentials')?[{cipher_text:'fake',iv:'fake',verification_status:'verified',verified_at:'now'}]:[{automatic_enabled:true,verified_config_hash:'fake',verified_at:'now'}]);
 assert.equal(c.available,false);assert.equal(c.canActivate,false);assert.equal(c.schedulingReady,false);
});

test('calculated but unverified scheduling cannot reserve or write a booking',async()=>{
 const resolver=async({nextEmptyDate})=>({verified:false,date:nextEmptyDate,jobGroup:group,groupLabel:'06',reason:'proposed_schedule_only'});
 const p=await makePlan(raw,resolver);
 assert.equal(p.ready,false);
 assert.ok(p.jobs.every(j=>j.firstCleaningDate===null&&j.jobGroup===null&&j.ready===false));
 assert.deepEqual(p.jobs.map(j=>j.proposedCleaningDate),[today,today,date,today]);
 assert.ok(p.jobs.every(j=>j.proposedRound==='06'));
 const r=await run({},raw,resolver);
 assert.equal(r.claims,0);assert.equal(r.customerPosts,0);assert.equal(r.jobPosts,0);assert.equal(r.result.status,'held');
});

test('tested schedule submission confirms job creation without claiming appointment verification',async()=>{
 const resolver=async({nextEmptyDate})=>({verified:true,date:nextEmptyDate,jobGroup:group,scheduleBasis:TESTED_SCHEDULE_BASIS});
 const f=await run({acceptedSchedule:true},raw,resolver);
 assert.equal(f.result.status,'confirmed');assert.equal(f.result.scheduleStatus,'requested');assert.equal(f.jobPosts,4);
 const unsafe=await run({acceptedSchedule:true});
 assert.equal(unsafe.result.status,'review');assert.equal(unsafe.jobPosts,1);
});
test('job readback fails if a prior job disappeared or an unexpected additional job appeared',async()=>{
 const job=(await makePlan()).jobs[0],old={_id:id(20),services:[s2]},added={_id:id(21),services:[s1],jobGroup:group,price:5};
 const before=jobBaseline({jobs:[old]});
 assert.equal(identifyPostedJob({jobs:[added]},job,before,{success:true}),null);
 assert.equal(identifyPostedJob({jobs:[old,added,{_id:id(22),services:[s3]}]},job,before,{success:true}),null);
 assert.equal(identifyPostedJob({jobs:[old,added]},job,before,{success:true}).jobId,id(21));
});

test('matched household receives jobs without creating or modifying its customer account',async()=>{
 const f=await run({match:'matched',customerOverrides:{name:'Partner',email:'old@example.invalid'}});
 assert.equal(f.result.status,'confirmed');assert.equal(f.customerPosts,0);assert.equal(f.jobPosts,4);
});
test('a newly created customer with conflicting readback does not receive jobs',async()=>{
 const f=await run({customerOverrides:{name:'Partner'}});
 assert.equal(f.customerPosts,1);assert.equal(f.jobPosts,0);assert.equal(f.result.reason,'customer_uncertain');
});
