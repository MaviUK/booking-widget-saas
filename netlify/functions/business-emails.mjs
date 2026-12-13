import { randomUUID } from 'node:crypto';
import { db,decrypt,encrypt,getUser,getOwnerBusiness,readJSON,response } from '../../lib/server.mjs';
import { EMAIL_KINDS,defaultEmailSettings,normaliseEmailSettings,sampleEmailData,renderEmail,singleEmail } from '../../assets/email-templates.js';
import { validResendKey,sendResendEmail } from '../../lib/resend-email.mjs';

const path=id=>'/business_email_settings?business_id=eq.'+id;
const rowFor=async id=>(await db(path(id)))?.[0]||null;
function safe(row,business,user){
 return {settings:row?.settings||defaultEmailSettings(business.name),revision:row?.revision||null,connected:!!row?.cipher_text,testState:row?.test_state||'untested',verifiedAt:row?.verified_at||null,testAttemptedAt:row?.test_attempted_at||null,testRecipient:singleEmail(user.email)};
}
export default async req=>{
 try{
  const user=await getUser(req);if(!user)return response({error:'Sign in as the business owner.'},401);
  const body=await readJSON(req,240000);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body?.businessId||''))return response({error:'Business not found.'},404);
  const business=await getOwnerBusiness(body.businessId,user.id);
  if(!business)return response({error:'Business not found.'},404);
  const id=business.id,row=await rowFor(id);
  if(body.action==='status'){
   const deliveries=await db('/booking_email_deliveries?business_id=eq.'+id+'&select=booking_id,kind,state,provider_id,failure_code,created_at,updated_at&order=created_at.desc&limit=30');
   return response({...safe(row,business,user),deliveries});
  }
  if(body.action==='save'||body.action==='disconnect'){
   if((body.revision??null)!==(row?.revision??null))return response({error:'Email settings changed. Reload before saving.'},409);
   if(body.action==='disconnect'&&!row)return response(safe(null,business,user));
   let settings;
   try{settings=normaliseEmailSettings(body.action==='disconnect'?row.settings:body.settings);}catch(e){return response({error:e.message},400);}
   const key=typeof body.apiKey==='string'?body.apiKey.trim():'';
   if(key&&!validResendKey(key))return response({error:'Enter a valid Resend API key.'},400);
   if(body.action==='disconnect'){
    settings.customerEnabled=settings.businessEnabled=settings.reviewEnabled=false;
   }
   const revision=randomUUID();
   const encrypted=body.action==='disconnect'?{cipher_text:null,iv:null}:key?await encrypt(key):{cipher_text:row?.cipher_text||null,iv:row?.iv||null};
   if(Object.values({customer:settings.customerEnabled,business:settings.businessEnabled,review:settings.reviewEnabled}).some(Boolean)&&!encrypted.cipher_text)return response({error:'Save a Resend key before enabling automatic emails.'},400);
   const keepVerified=!!encrypted.cipher_text&&!key&&row?.test_state==='accepted'&&row.settings.fromEmail===settings.fromEmail&&row.settings.fromName===settings.fromName;
   const patch={revision,settings,...encrypted,test_state:keepVerified?'accepted':'untested',verified_at:keepVerified?row.verified_at:null,test_id:null,updated_at:new Date().toISOString()};
   let result;
   try{result=await db(row?path(id)+'&revision=eq.'+row.revision:'/business_email_settings',{method:row?'PATCH':'POST',prefer:'return=representation',body:{...patch,...(!row?{business_id:id}:{})}});}
   catch{return response({error:'Email settings could not be saved. Reload before trying again.'},409);}
   if(result?.length!==1)return response({error:'Email settings changed. Reload before saving.'},409);
   return response(safe(result[0],business,user));
  }
  if(body.action==='test'){
   if(globalThis.Netlify?.context?.deploy?.context&&globalThis.Netlify.context.deploy.context!=='production')return response({error:'Send tests from the published BookingKit dashboard.'},403);
   if(body.confirmation!=='SEND SAMPLE EMAIL'||!EMAIL_KINDS.includes(body.kind)||!row?.cipher_text||row.revision!==body.revision)return response({error:'Save the current email settings and choose a template first.'},422);
   // The only test recipient is the authenticated account's confirmed email.
   const recipient=singleEmail(user.email);
   if(!recipient||!user.email_confirmed_at)return response({error:'Confirm your account email address before sending a test.'},422);
   const settings=normaliseEmailSettings(row.settings);
   if(!settings.fromEmail)return response({error:'Save your verified sender address first.'},422);
   const testId=randomUUID(),now=new Date(),cutoff=new Date(now.getTime()-120000).toISOString();
   const claimed=await db(path(id)+'&revision=eq.'+row.revision+'&or=(test_attempted_at.is.null,test_attempted_at.lt.'+encodeURIComponent(cutoff)+')',{method:'PATCH',prefer:'return=representation',body:{test_id:testId,test_attempted_at:now.toISOString(),test_state:'attempted',verified_at:null,updated_at:now.toISOString()}});
   if(claimed?.length!==1)return response({error:'A test was recently attempted. Check your inbox and wait two minutes before sending a new sample.'},409);
   let outcome;
   try{
    const content=renderEmail(settings.templates[body.kind],sampleEmailData(business.name,body.kind));
    content.subject='[TEST] '+content.subject;
    outcome=await sendResendEmail(await decrypt(row),settings,recipient,content,testId);
   }catch{outcome={state:'uncertain',reason:'test_uncertain'};}
   const saved=await db(path(id)+'&revision=eq.'+row.revision+'&test_id=eq.'+testId+'&test_state=eq.attempted',{method:'PATCH',prefer:'return=representation',body:{test_state:outcome.state,verified_at:outcome.state==='accepted'?new Date().toISOString():null,updated_at:new Date().toISOString()}});
   if(saved?.length!==1)return response({error:'Settings changed during the test. Check your inbox and reload.'},409);
   return response({...safe(saved[0],business,user),outcome:outcome.state,reason:outcome.reason||null});
  }
  return response({error:'Unknown email settings action.'},400);
 }catch{return response({error:'Email settings temporarily unavailable. No uncertain send will be retried automatically.'},503);}
};
export const config={path:'/api/business-emails',method:'POST',rateLimit:{action:'rate_limit',aggregateBy:'ip',windowSize:60,windowLimit:20}};
