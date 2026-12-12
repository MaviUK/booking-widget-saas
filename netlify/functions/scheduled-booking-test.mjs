import { db,decrypt,getUser,getOwnerBusiness,readJSON,response } from '../../lib/server.mjs';
import { connectorReady,getSqueegeeServices,getSqueegeeJobGroups } from '../../lib/squeegee.mjs';
import { productionSqueegee } from '../../lib/production-squeegee.mjs';
import { jobBaseline } from '../../lib/production-squeegee.mjs';
import { ukToday } from '../../lib/booking-dry-run.mjs';
import { UUID } from '../../lib/production-engine.mjs';
import { buildScheduledTest,credentialHash,dedicatedCustomerMatches,knownTestJobs,nextScheduledJob,scheduledTestPayload,markJob,observationJob,verifyObservation,readNewTestJob,movePendingTestDates,JOB_ACK,CLEANUP_ACK,RESCHEDULE_ACK } from '../../lib/scheduled-test.mjs';

const ledgerPath=id=>'/scheduled_booking_tests?business_id=eq.'+id;
const getRun=async id=>(await db(ledgerPath(id)))[0]||null;
const keyRow=async id=>(await db('/integration_credentials?business_id=eq.'+id+'&select=cipher_text,iv,verification_status'))[0]||null;
function safeRun(row){
 if(!row)return null;
 const {credential_hash,property_hash,business_id,...safe}=row;
 return safe;
}
const groups=getSqueegeeJobGroups;
async function transition(id,row,patch){
 const result=await db(ledgerPath(id)+'&run_id=eq.'+row.run_id+'&revision=eq.'+row.revision+'&state=eq.'+row.state,{
  method:'PATCH',prefer:'return=representation',body:{...patch,revision:row.revision+1,updated_at:new Date().toISOString()}
 });
 if(result?.length!==1)throw Error('Test ledger changed; refresh without retrying a write.');
 return result[0];
}
async function markReview(id,row,state,code,patch={}){
 try{return await transition(id,row,{...patch,state,failure_code:code});}
 catch{return await getRun(id);}
}
function result(row,status=200){return response({test:safeRun(row),publicWritesEnabled:false},status);}

export default async req=>{
 try{
  const owner=await getUser(req);
  if(!owner)return response({error:'Sign in as the business owner.'},401);
  const body=req.method==='GET'?{businessId:new URL(req.url).searchParams.get('businessId'),action:'status'}:await readJSON(req,12000);
  const business=await getOwnerBusiness(body?.businessId,owner.id);
  if(!business)return response({error:'Business not found.'},404);
  const id=business.id;
  let run=await getRun(id);
  if(body.action==='status')return result(run);
  // Never use test endpoints as an alternate public production writer.
  if(connectorReady)return response({error:'Scheduled test available only while public connector is locked.'},423);
  const row=await keyRow(id);
  if(row?.verification_status!=='verified')return response({error:'Verify the API connection first.'},422);
  const boundHash=credentialHash(row),key=await decrypt(row);
  if(run&&run.credential_hash!==boundHash)return response({error:'The API key changed since this test began. Inspect the original account manually.'},409);
  if(body.action==='catalogue'){
   const [services,jobGroups]=await Promise.all([getSqueegeeServices(key),groups(key)]);
   return response({services:services.filter(s=>UUID.test(s.id)),jobGroups,test:safeRun(run)});
  }
  if(body.action==='prepare'){
   if(run)return response({error:'A permanent test already exists. Refresh its status; do not repeat.'},409);
   const [services,jobGroups]=await Promise.all([getSqueegeeServices(key),groups(key)]);
   let plan;
   try{plan=buildScheduledTest(body,services,jobGroups);}catch(e){return response({error:e.message},422);}
   const api=productionSqueegee(key);
   const match=await api.match(plan.lookup);
   if(match.status!=='not_found')return response({error:'Test address is already present, conflicts, or the customer scan was incomplete. No customer created. Use an unused address you control.'},422);
   // Permanently reserve BEFORE the first external write. Unique business ID
   // prevents duplicate creation on concurrent clicks or lost HTTP responses.
   try{
    const rows=await db('/scheduled_booking_tests',{method:'POST',prefer:'return=representation',body:{
     business_id:id,run_id:plan.runId,credential_hash:boundHash,property_hash:plan.propertyHash,customer_name:plan.name,
     state:'customer_attempted',jobs:plan.jobs
    }});
    run=rows?.[0];
    if(!run||run.run_id!==plan.runId||run.state!=='customer_attempted')throw Error('No claim');
   }catch{return response({error:'Reservation not confirmed. Refresh the ledger; never repeat a possibly attempted request.'},409);}
   const mayWrite=async()=>{
    const current=await keyRow(id);
    const currentRun=await getRun(id);
    return !connectorReady&&current?.verification_status==='verified'&&credentialHash(current)===boundHash&&currentRun?.run_id===run.run_id&&currentRun.revision===run.revision&&currentRun.state==='customer_attempted';
   };
   let customerId=null;
   try{
    const writer=productionSqueegee(key,{mayWrite});
    customerId=await writer.createCustomer(plan.customerPayload);
    if(!UUID.test(customerId||''))throw Error('No customer ID');
    const customer=await writer.getCustomer(customerId);
    if(!dedicatedCustomerMatches(customer,run)||jobBaseline(customer).length!==0)throw Error('Customer readback not verified');
    return result(await transition(id,run,{state:'ready',customer_id:customerId}),201);
   }catch{
    return result(await markReview(id,run,'customer_uncertain','customer_write_or_readback_uncertain',customerId?{customer_id:customerId}:{}),202);
   }
  }
  if(!run)return response({error:'Create the dedicated test customer first.'},404);
  if(body.action==='move_pending_dates'){
   if(body.confirmation!==RESCHEDULE_ACK||body.runId!==run.run_id||body.revision!==run.revision)return response({error:'Refresh this exact test before changing pending dates.'},409);
   let jobs;
   try{jobs=movePendingTestDates(run);}catch(e){return response({error:e.message},422);}
   try{knownTestJobs(await productionSqueegee(key).getCustomer(run.customer_id),run);}catch{return result(await markReview(id,run,'review','dedicated_customer_or_baseline_changed'),202);}
   return result(await transition(id,run,{jobs}));
  }
  if(body.action==='create_job'){
   if(body.confirmation!==JOB_ACK||body.acknowledged!==true||body.runId!==run.run_id||body.revision!==run.revision)return response({error:'Confirm this exact current test step.'},409);
   const job=nextScheduledJob(run);
   if(!job)return response({error:'No next job is available. Inspect the previous result; no automatic retries.'},409);
   // Do not schedule a test too close to today, even if a run is resumed later.
   const min=new Date(Date.parse(ukToday()+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
   if(job.firstCleaningDate<min)return response({error:'Test date is too close or passed. Move untouched pending dates forward, or clean up the test manually.'},422);
   const [services,jobGroups]=await Promise.all([getSqueegeeServices(key),groups(key)]);
   if(!services.some(s=>s.id.toLowerCase()===job.serviceId)||!jobGroups.some(g=>g.id.toLowerCase()===job.jobGroup))return response({error:'The selected service or group is no longer available.'},422);
   const reader=productionSqueegee(key);
   let before;
   try{before=knownTestJobs(await reader.getCustomer(run.customer_id),run);}
   catch{return result(await markReview(id,run,'review','dedicated_customer_or_baseline_changed'),202);}
   const payload=scheduledTestPayload(job,run.run_id);
   // Compare-and-set before transmission, exact current revision only.
   try{run=await transition(id,run,{state:'job_attempted',jobs:markJob(run,job.ordinal,{status:'attempted'})});}
   catch{return response({error:'Test step already reserved or changed. Refresh; do not retry a write.'},409);}
   const mayWrite=async()=>{
    const current=await keyRow(id),currentRun=await getRun(id);
    return !connectorReady&&current?.verification_status==='verified'&&credentialHash(current)===boundHash&&currentRun?.run_id===run.run_id&&currentRun.revision===run.revision&&currentRun.state==='job_attempted';
   };
   let jobId=null;
   try{
    const writer=productionSqueegee(key,{mayWrite});
    const write=await writer.createJob(run.customer_id,payload);
    jobId=await readNewTestJob(writer,run,job,before,write);
    if(!jobId)throw Error('No unique new job');
    return result(await transition(id,run,{state:'job_visible',jobs:markJob(run,job.ordinal,{status:'visible',externalJobId:jobId})}),201);
   }catch{return result(await markReview(id,run,'review','job_write_or_readback_uncertain',{jobs:markJob(run,job.ordinal,{status:'uncertain',...(jobId?{externalJobId:jobId}:{})})}),202);}
  }
  if(body.action==='observe'){
   if(body.runId!==run.run_id||body.revision!==run.revision)return response({error:'Refresh the current visible job first.'},409);
   const job=observationJob(run);
   if(!job)return response({error:'No visible test job to inspect.'},409);
   let observed;
   try{observed=verifyObservation(job,body);}catch(e){return response({error:e.message},422);}
   const reader=productionSqueegee(key);
   try{knownTestJobs(await reader.getCustomer(run.customer_id),run);}catch{return result(await markReview(id,run,'review','dedicated_customer_or_baseline_changed'),202);}
   const jobs=markJob(run,job.ordinal,{status:observed.verified?'verified':'mismatch',observation:observed.observation,mismatches:observed.mismatches,...(job.observation?{previousObservations:[...(job.previousObservations||[]),{...job.observation,mismatches:job.mismatches||[]}].slice(-20)}:{})});
   return result(await transition(id,run,{jobs,state:observed.verified?(jobs.every(j=>j.status==='verified')?'completed':'ready'):'review',
    failure_code:observed.verified?null:'manual_schedule_mismatch'}));
  }
  if(body.action==='cleanup'){
   if(body.confirmation!==CLEANUP_ACK||body.acknowledged!==true||body.runId!==run.run_id||body.revision!==run.revision||!['completed','review','customer_uncertain'].includes(run.state))return response({error:'Confirm manual cleanup of this exact completed or held test.'},409);
   // Owner attestation only. This is not proof that Squeegee deleted anything.
   return result(await transition(id,run,{cleanup_confirmed_at:new Date().toISOString()}));
  }
  return response({error:'Invalid action.'},400);
 }catch{
  // Never return or log API secrets, customer records, addresses or upstream errors.
  return response({error:'Scheduled test unavailable. Refresh its status before taking further action; never repeat an uncertain write.'},503);
 }
};
export const config={path:'/api/scheduled-booking-test',method:['GET','POST'],rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:12}};
