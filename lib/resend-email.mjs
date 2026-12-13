import {singleEmail} from '../assets/email-templates.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validResendKey(key){return typeof key==='string'&&/^re_[A-Za-z0-9_-]{8,250}$/.test(key);}
export async function sendResendEmail(key,config,to,content,id,{request=fetch}={}){
 if(!validResendKey(key)||!singleEmail(to)||!singleEmail(config.fromEmail)||!UUID.test(id||''))
  return {state:'failed',reason:'invalid_email_configuration'};
 let r;
 try{
  r=await request('https://api.resend.com/emails',{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'bookingkit/'+id},
   body:JSON.stringify({from:config.fromName+' <'+config.fromEmail+'>',to:[to],subject:content.subject,html:content.html})});
 }catch{return {state:'uncertain',reason:'transport_uncertain'};}
 // Do not log response text, which may contain customer addresses or secrets.
 if(!r.ok)return {state:r.status>=500||r.status===409?'uncertain':'failed',reason:r.status===429?'provider_rate_limited':r.status===401||r.status===403?'provider_key_or_domain_rejected':'provider_rejected'};
 try{
  const body=await r.json();
  return UUID.test(body?.id||'')?{state:'accepted',providerId:body.id}:{state:'uncertain',reason:'provider_response_uncertain'};
 }catch{return {state:'uncertain',reason:'provider_response_uncertain'};}
}
