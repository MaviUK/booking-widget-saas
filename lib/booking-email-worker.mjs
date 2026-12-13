import { db,decrypt } from './server.mjs';
import { EMAIL_FLAGS,normaliseEmailSettings,emailData,renderEmail,singleEmail } from '../assets/email-templates.js';
import { sendResendEmail } from './resend-email.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Consume only durable booking notifications. No Squeegee access or job writer.
export async function deliverBookingEmail(item,{request=db,decryptKey=decrypt,send=sendResendEmail}={}){
 if(!UUID.test(item?.id||'')||!UUID.test(item.business_id||'')||!UUID.test(item.booking_id||'')||!UUID.test(item.config_revision||'')||!Object.hasOwn(EMAIL_FLAGS,item.kind))return 'invalid';
 const path='/booking_email_deliveries?business_id=eq.'+item.business_id+'&id=eq.'+item.id;
 const change=(from,body)=>request(path+'&state=eq.'+from,{method:'PATCH',prefer:'return=representation',body:{...body,updated_at:new Date().toISOString()}});
 const skip=async reason=>{await change('pending',{state:'skipped',failure_code:reason});return 'skipped';};
 const configPath='/business_email_settings?business_id=eq.'+item.business_id+'&revision=eq.'+item.config_revision+'&test_state=eq.accepted';
 const [configs,bookings,jobRows,businesses]=await Promise.all([
  request(configPath),
  request('/booking_requests?business_id=eq.'+item.business_id+'&id=eq.'+item.booking_id+'&engine_mode=eq.production&select=state,payload,failure_code'),
  request('/production_booking_jobs?business_id=eq.'+item.business_id+'&booking_id=eq.'+item.booking_id+'&select=plan,state&order=ordinal.asc'),
  request('/businesses?id=eq.'+item.business_id+'&select=name')
 ]);
 const cfg=configs?.[0],booking=bookings?.[0],business=businesses?.[0];
 if(!cfg?.cipher_text||!booking||!business)return skip('configuration_changed_or_booking_missing');
 let settings;
 try{settings=normaliseEmailSettings(cfg.settings);}catch{return skip('invalid_email_configuration');}
 if(!settings[EMAIL_FLAGS[item.kind]])return skip('notification_disabled');
 if(booking.state!==(item.kind==='review'?'failed':'confirmed'))return skip('booking_state_changed');
 if(item.kind!=='review'&&(!jobRows?.length||jobRows.some(j=>j.state!=='verified')))return skip('job_readback_incomplete');
 const to=singleEmail(item.kind==='customer'?booking.payload.email:settings.notificationEmail);
 if(!to)return skip('recipient_missing_or_invalid');
 let content,key;
 try{
  const jobs=(jobRows||[]).map(j=>j.plan);
  content=renderEmail(settings.templates[item.kind],emailData(business.name,booking.payload,jobs,item.kind,item.booking_id,booking.failure_code));
  key=await decryptKey(cfg);
 }catch{return skip('email_preparation_failed');}
 // Reserve the exact delivery before transmission. Overlapping cron runs
 // cannot send the same email. A timeout never triggers an automatic retry.
 const claimed=await change('pending',{state:'attempted'});
 if(claimed?.length!==1)return 'already_claimed';
 let outcome;
 try{
  const fresh=(await request(configPath))?.[0];
  outcome=fresh?.cipher_text&&fresh.cipher_text===cfg.cipher_text?await send(key,settings,to,content,item.id):{state:'skipped',reason:'configuration_changed'};
 }catch{outcome={state:'uncertain',reason:'send_state_uncertain'};}
 await change('attempted',{state:outcome.state,provider_id:outcome.providerId||null,failure_code:outcome.reason||null});
 return outcome.state;
}
export async function drainBookingEmailQueue({request=db,deliver=deliverBookingEmail}={}){
 const items=await request('/booking_email_deliveries?state=eq.pending&select=id,business_id,booking_id,config_revision,kind&order=created_at.asc&limit=6');
 // Two at a time, with spacing to avoid bursting through a provider's limit.
 const results=[];
 for(let i=0;i<(items||[]).length;i+=2){
  results.push(...await Promise.allSettled(items.slice(i,i+2).map(item=>deliver(item))));
  if(i+2<items.length)await new Promise(resolve=>setTimeout(resolve,600));
 }
 return results.length;
}
