import { db } from './server.mjs';
import { UUID } from './production-engine.mjs';
export function productionLedger(businessId,request=db){
  if(!UUID.test(businessId||''))throw new Error('invalid business');
  const bookings='/booking_requests?business_id=eq.'+businessId;
  const jobs='/production_booking_jobs?business_id=eq.'+businessId;
  const checkId=id=>{if(!UUID.test(id||''))throw new Error('invalid booking');return id;};
  const patch=async(path,body)=>request(path,{method:'PATCH',prefer:'return=representation',body:{...body,updated_at:new Date().toISOString()}});
  const one=async(path,body)=>{const rows=await patch(path,body);if(rows?.length!==1)throw new Error('ledger transition not confirmed');return rows[0];};
  return {
    reserve:(p,clientRef)=>request('/rpc/reserve_production_booking',{method:'POST',body:{
      p_business:businessId,p_client:clientRef,p_hash:p.fingerprint,p_property:p.identity.property,p_identity:p.identity.identities,p_payload:p.booking,p_jobs:p.jobs
    }}),
    customer:(id,from,to,extra={})=>one(bookings+'&id=eq.'+checkId(id)+'&state=eq.processing&customer_state=eq.'+from,{...extra,customer_state:to}),
    job:(id,n,from,to,extra={})=>one(jobs+'&booking_id=eq.'+checkId(id)+'&ordinal=eq.'+n+'&state=eq.'+from,{...extra,state:to}),
    holdPending:(id,reason)=>patch(jobs+'&booking_id=eq.'+checkId(id)+'&state=eq.pending',{state:'held',failure_code:reason}),
    finish:(id,state,reason)=>one(bookings+'&id=eq.'+checkId(id)+'&state=eq.processing',{state,failure_code:reason,external_reference:id})
  };
}
