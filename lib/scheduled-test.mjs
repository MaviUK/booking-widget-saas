import { randomUUID,createHash } from 'node:crypto';
import { UUID,jobPayload } from './production-engine.mjs';
import { propertyKey,ukPostcode } from './customer-match.mjs';
import { validateTestDate,ukToday } from './booking-dry-run.mjs';
import { jobBaseline,identifyPostedJob } from './production-squeegee.mjs';

export const ACK='CREATE DEDICATED SCHEDULED TEST';
export const JOB_ACK='CREATE ONE ZERO PRICE TEST JOB';
export const CLEANUP_ACK='MANUALLY REMOVED TEST RECORDS';
export const RESCHEDULE_ACK='MOVE ONLY UNSENT TEST DATES';
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const marker='TEST ONLY - DO NOT VISIT, CLEAN, INVOICE OR CHARGE';
const id=value=>{if(!UUID.test(value||''))throw Error('Invalid Squeegee ID');return value.toLowerCase();};
export function credentialHash(row){return digest([row.cipher_text,row.iv]);}
export function buildScheduledTest(body,services,groups,today=ukToday(),runId=randomUUID()){
 if(body?.confirmation!==ACK||body?.acknowledged!==true)throw Error('Confirm the dedicated test and its cleanup.');
 const addressLine=String(body.addressLine||'').trim(),postcode=String(body.postcode||'').trim().toUpperCase();
 const post=ukPostcode(postcode),embedded=ukPostcode(addressLine);
 const property=propertyKey(addressLine,postcode);
 if(!property||!post||post!==postcode.replace(/\s/g,'')||(embedded&&embedded!==post))throw Error('Enter a dedicated UK test address you control, with a house number and postcode.');
 const address=addressLine+(embedded?'':', '+postcode);
 if(address.length<5||address.length>100)throw Error('Test address must be 5–100 characters.');
 const one=id(body.oneOffService),regular=id(body.recurringService),group=id(body.jobGroup);
 if(![one,regular].every(x=>services.some(s=>String(s.id).toLowerCase()===x)))throw Error('Choose current Squeegee services.');
 if(!groups.some(g=>String(g.id).toLowerCase()===group))throw Error('Choose a current, owner-approved non-operational test job group.');
 const first=validateTestDate(body.firstDate,today),second=validateTestDate(body.secondDate,today);
 const min=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
 if(first<min||second<=first)throw Error('Choose two different dates, at least seven days in the future, in ascending order.');
 const name='BookingKit TEST '+runId.slice(0,8)+' DO NOT VISIT';
 const make=(ordinal,serviceId,date,frequencyType,frequencyInterval)=>({
  ordinal,serviceId,name:frequencyType==='adhoc'?'One-off test':'Four-weekly test',jobGroup:group,firstCleaningDate:date,nextEmptyDate:date,
  pricePence:0,frequencyType,frequencyInterval,ready:true,status:'pending',externalJobId:null
 });
 const jobs=[make(1,one,first,'adhoc',null),make(2,regular,first,'weeks',4),
   make(3,regular,first,'weeks',4),make(4,regular,second,'weeks',4)];
 // Synthetic contact is used only by the GET-only scanner, never in the POST.
 const lookup={customerName:name,addressLine,postcode,email:runId+'@example.invalid',phone:''};
 return {runId,propertyHash:digest(property),name,lookup,jobs,customerPayload:{name,address:{text:address},reference:runId,notes:marker+' / '+runId}};
}
export function dedicatedCustomerMatches(row,run){
 const p=propertyKey(row?.address,null);
 return UUID.test(row?._id||'')&&row.name===run.customer_name&&!!p&&digest(p)===run.property_hash&&
  ['active','enabled'].includes(String(row.status||'').toLowerCase())&&!row.email&&!row.phoneNumber&&!row.phoneNumberOther;
}
export function knownTestJobs(row,run){
 if(!dedicatedCustomerMatches(row,run)||row._id.toLowerCase()!==String(run.customer_id).toLowerCase())throw Error('Dedicated customer identity changed.');
 const baseline=jobBaseline(row);
 const expected=run.jobs.filter(j=>j.externalJobId).map(j=>j.externalJobId).sort();
 const actual=baseline.map(j=>j.id).sort();
 if(JSON.stringify(expected)!==JSON.stringify(actual))throw Error('Unexpected jobs on dedicated customer.');
 for(const planned of run.jobs.filter(j=>j.externalJobId)){
  const observed=identifyPostedJob(row,planned,baseline.filter(j=>j.id!==planned.externalJobId),{data:planned.externalJobId});
  if(observed?.jobId!==planned.externalJobId)throw Error('Previously created test job changed.');
 }
 return baseline;
}
export function nextScheduledJob(run){
 if(run?.state!=='ready'||run.cleanup_confirmed_at)return null;
 const next=run.jobs.find(j=>j.status==='pending');
 if(!next||run.jobs.some(j=>j.ordinal<next.ordinal&&j.status!=='verified'))return null;
 return next;
}
// Only move never-attempted jobs. Preserve the same-date duplicate pair and
// all earlier actual observations. No Squeegee mutation is performed here.
export function movePendingTestDates(run,today=ukToday()){
 const next=nextScheduledJob(run);
 if(!next||run.jobs.some(j=>j.status==='pending'&&j.externalJobId))throw Error('No untouched pending test jobs to reschedule.');
 const recurring=run.jobs.filter(j=>j.frequencyType==='weeks');
 if(recurring.some(j=>j.status!=='pending'))throw Error('Cannot change dates after recurring job testing has started.');
 const min=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
 if(next.firstCleaningDate>=min)throw Error('The pending test dates are already far enough ahead.');
 let shift=0;
 const target=Date.parse(today+'T12:00:00Z')+14*86400000;
 const original=Date.parse(next.firstCleaningDate+'T12:00:00Z');
 if(!Number.isFinite(original))throw Error('Invalid saved test date.');
 shift=Math.ceil((target-original)/(7*86400000))*7;
 return run.jobs.map(j=>{
  if(j.status!=='pending')return j;
  const date=validateTestDate(new Date(Date.parse(j.firstCleaningDate+'T12:00:00Z')+shift*86400000).toISOString().slice(0,10),today);
  return {...j,firstCleaningDate:date,nextEmptyDate:date,previousPlannedDates:[...(j.previousPlannedDates||[]),j.firstCleaningDate].slice(-20)};
 });
}
export function scheduledTestPayload(job,reference){
 const payload=jobPayload(job,reference);
 if(job.pricePence!==0||!job.jobGroup||!['adhoc','weeks'].includes(job.frequencyType)||
  (job.frequencyType==='weeks'&&job.frequencyInterval!==4))throw Error('Unsafe scheduled test plan.');
 return {...payload,price:0,notes:marker+' / BookingKit '+reference+' / test '+job.ordinal};
}
export function markJob(run,ordinal,patch){return run.jobs.map(j=>j.ordinal===ordinal?{...j,...patch}:j);}
// An observation may be corrected only for a uniquely identified, visible job.
 // A prior write uncertainty is never eligible for this read-only recovery.
export function observationJob(run){
 if(!run||run.cleanup_confirmed_at)return null;
 const review=run.state==='review'&&['manual_schedule_or_duration_mismatch','manual_schedule_mismatch'].includes(run.failure_code);
 if(run.state!=='job_visible'&&!review)return null;
 const candidates=run.jobs.filter(j=>j.status===(review?'mismatch':'visible')&&UUID.test(j.externalJobId||''));
 return candidates.length===1&&run.jobs.every(j=>j.ordinal<candidates[0].ordinal?j.status==='verified':j.ordinal===candidates[0].ordinal||j.status==='pending')?candidates[0]:null;
}
export function verifyObservation(job,body){
 if(body?.observed!==true)throw Error('Inspect the actual job in Squeegee first.');
 if(body.matchesExpected===true)body={...body,actualDate:job.firstCleaningDate,actualFrequency:job.frequencyType,actualInterval:job.frequencyInterval,groupMatches:true};
 if(typeof body.groupMatches!=='boolean')throw Error('Inspect the actual job in Squeegee first.');
 const actualDate=String(body.actualDate||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(actualDate)||!Number.isFinite(Date.parse(actualDate+'T12:00:00Z'))||new Date(actualDate+'T12:00:00Z').toISOString().slice(0,10)!==actualDate)throw Error('Enter the actual first appointment date.');
 if(!['adhoc','weeks','other'].includes(body.actualFrequency))throw Error('Enter the actual job frequency.');
 const interval=body.actualFrequency==='weeks'?body.actualInterval:null;
 if(body.actualFrequency==='weeks'&&(!Number.isInteger(interval)||interval<1||interval>365))throw Error('Enter the actual repeat interval.');
 const observation={actualDate,actualFrequency:body.actualFrequency,actualInterval:interval,groupMatches:body.groupMatches,observedAt:new Date().toISOString()};
 const mismatches=[];
 if(actualDate!==job.firstCleaningDate)mismatches.push('first_date');
 if(body.actualFrequency!==job.frequencyType||interval!==job.frequencyInterval)mismatches.push('frequency');
 if(!body.groupMatches)mismatches.push('job_group');
 return {observation,mismatches,verified:mismatches.length===0};
}
// Readback identifies the new job but does NOT attest the schedule. The owner
// must compare the actual first date, recurrence and group in Squeegee.
export async function readNewTestJob(api,run,job,before,write){
 const row=await api.getCustomer(run.customer_id);
 if(!dedicatedCustomerMatches(row,run)||row._id.toLowerCase()!==run.customer_id.toLowerCase())return null;
 const after=jobBaseline(row);
 const old=new Set(before.map(j=>j.id));
 if(after.length!==before.length+1||before.some(j=>!after.some(a=>a.id===j.id&&JSON.stringify(a.services)===JSON.stringify(j.services))))return null;
 const result=identifyPostedJob(row,job,before,write);
 return result?.jobId&&!old.has(result.jobId)?result.jobId:null;
}
