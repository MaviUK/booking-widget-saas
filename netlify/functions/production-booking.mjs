import { createScheduleResolver, validateActivationMappings } from '../../lib/production-schedule.mjs';
import { db,getUser,getOwnerBusiness,readJSON,response,decrypt } from '../../lib/server.mjs';
import { productionContext,publicControlStatus } from '../../lib/production-runtime.mjs';
import { planProductionBooking, UUID } from '../../lib/production-engine.mjs';
import { getSqueegeeServices, getSqueegeeJobGroups } from '../../lib/squeegee.mjs';
import { productionSqueegee } from '../../lib/production-squeegee.mjs';
import {buildExistingTest,publicExistingOffer,existingTestRow,existingTestStatus,sendExistingTest,EXISTING_TEST_ACK} from '../../lib/existing-customer-test.mjs';
import {safeCustomerMatchReason} from '../../assets/customer-match-reasons.js';

export default async req=>{
  try{
    const user=await getUser(req);
    if(!user)return response({error:'Sign in as the business owner.'},401);
    const body=req.method==='GET'?{businessId:new URL(req.url).searchParams.get('businessId'),action:'status'}:await readJSON(req,24000);
    const business=await getOwnerBusiness(body?.businessId,user.id);
    if(!business)return response({error:'Business not found.'},404);
    const id=business.id;
    const context=await productionContext(id);
    if(body.action==='status')return response({controls:publicControlStatus(context)});
    if(body.action==='existing_test_status')return response({test:existingTestStatus(await existingTestRow(id)),publicWritesEnabled:false});
    if(body.action==='set_enabled'){
      if(typeof body.enabled!=='boolean')return response({error:'Invalid setting.'},400);
      let approval={};
      if(body.enabled){
        if(!context.canActivate)return response({error:'Automatic bookings remain locked until credentials, mappings and scheduling verification pass.'},422);
        const key=await decrypt(context.credential);
        const [services,groups]=await Promise.all([getSqueegeeServices(key),getSqueegeeJobGroups(key)]);
        try{validateActivationMappings(context.settings,services,groups);}catch(e){return response({error:e.message},422);}
        const fresh=await productionContext(id);
        if(!fresh.canActivate||fresh.configHash!==context.configHash)return response({error:'Settings changed. Review and enable the new revision.'},409);
        approval={verified_config_hash:context.configHash,verified_at:new Date().toISOString()};
      }
      await db('/production_booking_controls?on_conflict=business_id',{method:'POST',prefer:'resolution=merge-duplicates',
        body:{business_id:id,automatic_enabled:body.enabled,updated_at:new Date().toISOString(),...approval}});
      return response({controls:publicControlStatus(await productionContext(id))});
    }
    if(body.action==='history'){
      const rows=await db('/booking_requests?business_id=eq.'+id+'&engine_mode=eq.production&select=id,state,customer_state,external_customer_id,failure_code,created_at&order=created_at.desc&limit=30');
      const results=await Promise.all(rows.map(async row=>({
        reference:row.id,state:row.state,customerState:row.customer_state,customerId:row.external_customer_id,reason:row.failure_code,createdAt:row.created_at,
        jobs:await db('/production_booking_jobs?business_id=eq.'+id+'&booking_id=eq.'+row.id+'&select=ordinal,plan,state,external_job_id,failure_code&order=ordinal.asc')
      })));
      return response({bookings:results});
    }
    if(body.action==='preview'||body.action==='form_preview'||body.action==='existing_test_send'){
      if(body.action==='existing_test_send'){
        if(body.confirmation!==EXISTING_TEST_ACK||body.acknowledged!==true||!/^[a-f0-9]{64}$/.test(body.offerHash||''))return response({error:'Explicitly confirm the current real test job.'},422);
        const previous=await existingTestRow(id);
        if(previous)return response({error:'A real test already exists. Refresh its status; do not resend.',test:existingTestStatus(previous)},409);
      }
      if(!context.verified||!context.settings)return response({error:'Verify the Squeegee connection first.'},422);
      const key=await decrypt(context.credential);
      const catalogue=await getSqueegeeServices(key);
      let groups=[];
      if(context.scheduleConfigured){try{groups=await getSqueegeeJobGroups(key);}catch{/* unavailable groups are held, never guessed */}}
      const resolveSchedule=createScheduleResolver(context.settings,groups);
      let plan;
      try{plan=await planProductionBooking(body.booking,context.settings,catalogue,resolveSchedule,{preview:body.action==='preview'});}catch(err){return response({error:err?.message==='Accept the current terms and conditions before booking.'?'Accept the current terms and conditions. If they changed, refresh the form.':'Check the customer details, current service mappings, quantities and emptying dates.'},422);}
      // Use the same production matching and planning logic, but GET only.
      // No external record, booking reservation, or customer ID is returned.
      const api=productionSqueegee(key);
      const match=await api.match(plan.identity.lookup);
      let existingOverlap=null,matchStatus=match.status,matchReason=safeCustomerMatchReason(match.reason),reason,current=null;
      if(match.status==='matched'){
        try{
          current=await api.getCustomer(match.customerId);
          if(!api.matchesCustomer(current,plan.identity.lookup)){
            matchStatus='needs_review';matchReason=reason='customer_record_changed';
          }else existingOverlap=api.baseline(current).some(j=>j.services.some(s=>plan.jobs.some(p=>p.serviceId===s)));
        }catch{matchStatus='needs_review';matchReason=reason='existing_jobs_unverified';}
      }
      let existingTestOffer;
      if(body.action==='form_preview'||body.action==='existing_test_send'){
        const test=buildExistingTest({context,plan,resolveSchedule,match:{...match,status:matchStatus},current});
        if(body.action==='existing_test_send'){
          const {status,...result}=await sendExistingTest({id,context,test,body,key});
          return response({...result,publicWritesEnabled:false},status);
        }
        existingTestOffer=publicExistingOffer(test);
        if(test.offerHash){const previous=await existingTestRow(id);if(previous)existingTestOffer={message:'A real test already exists. Check its status before doing anything else.',test:existingTestStatus(previous)};}
      }
      // Preserve the schedule calculation even when identity/jobs require
      // review. These are separate checks and neither permits external writes.
      return response({simulationOnly:true,approvedToWrite:false,match:matchStatus,matchReason,
        ...(Number.isInteger(match.pagesScanned)&&match.pagesScanned>=0&&match.pagesScanned<=45?{pagesScanned:match.pagesScanned}:{}),
        ...(reason?{reason}:{}),existingOverlap,...(existingTestOffer?{existingTestOffer}:{}),
        jobs:plan.jobs.map(({serviceId,websiteServiceId,jobGroup,...j})=>j),totalPricePence:plan.booking.totalPricePence,controls:publicControlStatus(context)});
    }
    return response({error:'Invalid action.'},400);
  }catch{return response({error:'Production booking checks are temporarily unavailable.'},503);}
};
export const config={path:'/api/production-booking',method:['GET','POST'],rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:12}};
