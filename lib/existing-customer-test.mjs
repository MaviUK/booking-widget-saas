import {createHash} from 'node:crypto';
import {db} from './server.mjs';
import {connectorReady} from './squeegee.mjs';
import {UUID,jobPayload} from './production-engine.mjs';
import {jobBaseline,identifyPostedJob,matchesProductionCustomer,productionSqueegee} from './production-squeegee.mjs';
import {productionContext} from './production-runtime.mjs';
import {validateTestDate,ukToday} from './booking-dry-run.mjs';
// Reuse the existing tenant-scoped unique client_ref constraint, but never
// reserve this as a production booking. The email trigger explicitly ignores
// engine_mode=null. One permanent, separately labelled test per business.
export const EXISTING_TEST_REF='24e928c9-1165-4e64-b4de-ac22f0ac0446';
export const EXISTING_TEST_KIND='owner_existing_customer_test_v1';
export const EXISTING_TEST_ACK='CREATE ONE REAL JOB ON MY TEST CUSTOMER';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const baselineKey=b=>JSON.stringify([...b].sort((a,b)=>a.id.localeCompare(b.id)));
const path=id=>'/booking_requests?business_id=eq.'+id+'&client_ref=eq.'+EXISTING_TEST_REF+'&engine_mode=is.null';
const held=message=>({message});
function permitted(c){return !connectorReady&&c?.verified===true&&c?.available!==true&&c?.control?.automatic_enabled!==true;}
export function buildExistingTest({context,plan,resolveSchedule,match,current,today=ukToday()}){
 if(!permitted(context))return held('The controlled test is only available while public bookings are locked.');
 if(plan?.jobs?.length!==1)return held('Select exactly one bin and quantity 1 for this controlled test.');
 if(match?.status!=='matched'||!UUID.test(match.customerId||'')||!current||String(current._id??current.id).toLowerCase()!==match.customerId.toLowerCase()||!matchesProductionCustomer(current,plan.identity.lookup))return held('A unique active existing customer must match before sending a real test job.');
 const j=plan.jobs[0],service=context.settings.services.find(s=>s.id===j.websiteServiceId);
 let before;
 try{before=jobBaseline(current);}catch{return held('Existing jobs could not be safely inspected.');}
 if(before.some(b=>b.services.includes(j.serviceId)))return held('An existing job uses this service. Choose a different service; no duplicate job will be sent.');
 if(!service||!['adhoc','weeks'].includes(j.frequencyType)||j.frequencyType==='weeks'&&j.frequencyInterval!==4)return held('For this controlled test choose one-off or four-weekly cleaning.');
 const p=resolveSchedule({service,nextEmptyDate:j.nextEmptyDate,booking:plan.booking});
 if(p?.reason!=='proposed_schedule_only'||!p.date||!UUID.test(p.jobGroup||'')||p.date!==j.proposedCleaningDate)return held('A current, unambiguous cleaning date and round are required.');
 let date;
 try{date=validateTestDate(p.date,today);}catch{return held('Select a valid future cleaning date.');}
 const min=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
 if(date<min)return held('Choose a collection date at least seven days ahead so the test job can be removed before the visit.');
 if(!Number.isSafeInteger(j.pricePence)||j.pricePence<0||date<j.nextEmptyDate)return held('The planned price or date is invalid.');
 const job={ordinal:1,serviceId:j.serviceId,name:j.name,pricePence:j.pricePence,frequencyType:j.frequencyType,frequencyInterval:j.frequencyInterval,nextEmptyDate:j.nextEmptyDate,firstCleaningDate:date,jobGroup:p.jobGroup.toLowerCase(),roundLabel:p.groupLabel,ready:true};
 const offerHash=hash([context.configHash,plan.identity.lookup,match.customerId,job,baselineKey(before)]);
 return {offerHash,job,customerId:match.customerId,before,lookup:plan.identity.lookup,configHash:context.configHash};
}
function safeJob(job){return {name:job.name,pricePence:job.pricePence,frequencyType:job.frequencyType,frequencyInterval:job.frequencyInterval,nextEmptyDate:job.nextEmptyDate,firstCleaningDate:job.firstCleaningDate,roundLabel:job.roundLabel};}
export function publicExistingOffer(p){return p?.offerHash?{offerHash:p.offerHash,job:safeJob(p.job)}:{message:p?.message||'Complete a successful read-only preview first.'};}
export async function existingTestRow(id,request=db){
 if(!UUID.test(id||''))throw Error('Invalid business');
 return (await request(path(id)))[0]||null;
}
export function existingTestStatus(row){
 if(!row)return null;
 if(row.payload?.kind!==EXISTING_TEST_KIND)return {state:'blocked'};
 return {state:row.state==='confirmed'?'job_visible':row.state==='failed'?'review':'attempted',job:row.payload.job,jobId:row.external_reference||null,reference:row.id,reason:row.failure_code||null};
}
export async function sendExistingTest({id,context,test,body,key,request=db,getContext=productionContext,makeApi=productionSqueegee}){
 if(!permitted(context)||body?.confirmation!==EXISTING_TEST_ACK||body?.acknowledged!==true||!test?.offerHash||body.offerHash!==test.offerHash)return {status:409,error:test?.message||'The confirmed preview changed. Run a new read-only test before sending.'};
 const previous=await existingTestRow(id,request);
 if(previous)return {status:409,error:'A real existing-customer test has already been reserved. Check its status; do not repeat a possibly attempted job.',test:existingTestStatus(previous)};
 // Exact persisted revision, before reserving or writing anything.
 const fresh=await getContext(id);
 if(!permitted(fresh)||fresh.configHash!==test.configHash)return {status:409,error:'Settings or API connection changed. Run the preview again.'};
 let row;
 try{
  const rows=await request('/booking_requests',{method:'POST',prefer:'return=representation',body:{business_id:id,client_ref:EXISTING_TEST_REF,engine_mode:null,state:'processing',customer_state:'matched',external_customer_id:test.customerId,payload:{kind:EXISTING_TEST_KIND,job:safeJob(test.job),offerHash:test.offerHash}}});
  row=rows?.[0];
  if(!row||!UUID.test(row.id||'')||row.state!=='processing'||row.payload?.offerHash!==test.offerHash)throw Error('Unconfirmed reservation');
 }catch{return {status:409,error:'Test reservation could not be confirmed. Refresh test status; do not retry a write.'};}
 const patch=async(body)=>{const rows=await request(path(id)+'&id=eq.'+row.id+'&state=eq.processing',{method:'PATCH',prefer:'return=representation',body:{...body,updated_at:new Date().toISOString()}});if(rows?.length!==1)throw Error('Unconfirmed ledger update');return rows[0];};
 let externalJobId=null;
 try{
  const writer=makeApi(key,{mayWrite:async()=>{
   const [c,r]=await Promise.all([getContext(id),existingTestRow(id,request)]);
   if(!permitted(c)||c.configHash!==test.configHash||r?.id!==row.id||r.state!=='processing'||r.payload?.offerHash!==test.offerHash)return false;
   const current=await makeApi(key).getCustomer(test.customerId);
   return matchesProductionCustomer(current,test.lookup)&&baselineKey(jobBaseline(current))===baselineKey(test.before);
  }});
  const payload={...jobPayload(test.job,row.id),notes:'BOOKINGKIT TEST ONLY - DO NOT VISIT, CLEAN, INVOICE OR CHARGE / '+row.id};
  // One POST only. No customer creation, edits, retries or public gate release.
  const write=await writer.createJob(test.customerId,payload);
  const current=await writer.getCustomer(test.customerId);
  if(!matchesProductionCustomer(current,test.lookup))throw Error('Customer changed');
  const observed=identifyPostedJob(current,test.job,test.before,write);
  if(!observed?.jobId)throw Error('Job not uniquely identified');
  externalJobId=observed.jobId;
  return {status:201,test:existingTestStatus(await patch({state:'confirmed',external_reference:externalJobId}))};
 }catch{
  try{return {status:202,test:existingTestStatus(await patch({state:'failed',failure_code:'existing_test_write_or_readback_uncertain',...(externalJobId?{external_reference:externalJobId}:{})}))};}
  catch{return {status:202,test:existingTestStatus(await existingTestRow(id,request)),error:'Test may have been attempted. Inspect Squeegee; never send it again.'};}
 }
}
