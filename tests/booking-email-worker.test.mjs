import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverBookingEmail,drainBookingEmailQueue} from '../lib/booking-email-worker.mjs';
import {defaultEmailSettings} from '../assets/email-templates.js';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const item={id:id(1),business_id:id(2),booking_id:id(3),config_revision:id(4),kind:'customer'};
function fixture({bookingState='confirmed',jobState='verified',kind='customer',changed=false,outcome={state:'accepted',providerId:id(5)}}={}){
 let state='pending',sent=0,reads=0;const calls=[];
 const settings={...defaultEmailSettings('Example Cleaning'),fromEmail:'sender@example.com',notificationEmail:'owner@example.com',customerEnabled:true,businessEnabled:true,reviewEnabled:true};
 const cfg={cipher_text:'cipher',iv:'iv',settings};
 const request=async(path,opts={})=>{
  calls.push({path,opts});
  if(path.startsWith('/booking_email_deliveries?')){
   assert.ok(path.includes('business_id=eq.'+item.business_id));assert.ok(path.includes('id=eq.'+item.id));
   if(!path.endsWith('state=eq.'+state))return [];
   state=opts.body.state;return [{state}];
  }
  if(path.startsWith('/business_email_settings?')){assert.ok(path.includes('business_id=eq.'+item.business_id));assert.ok(path.includes('revision=eq.'+item.config_revision));reads++;return changed&&reads>1?[]:[cfg];}
  if(path.startsWith('/booking_requests?')){assert.ok(path.includes('business_id=eq.'+item.business_id));return [{state:bookingState,payload:{customerName:'Alex Example',email:'customer@example.com',postcode:'BT20 4AA',addressLine:'12 Example Road'},failure_code:'job_uncertain'}];}
  if(path.startsWith('/production_booking_jobs?')){assert.ok(path.includes('business_id=eq.'+item.business_id));return [{state:jobState,plan:{name:'Black bin',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:'2027-01-01'}}];}
  if(path.startsWith('/businesses?'))return [{name:'Example Cleaning'}];
  throw Error('Unexpected query '+path);
 };
 const send=async(key,settings,to,content,deliveryId)=>{assert.equal(state,'attempted');sent++;assert.equal(key,'synthetic');assert.equal(to,kind==='customer'?'customer@example.com':'owner@example.com');assert.equal(deliveryId,item.id);assert.match(content.html,/Black bin/);return outcome;};
 return {deliver:()=>deliverBookingEmail({...item,kind},{request,decryptKey:async()=> 'synthetic',send}),stats:()=>({state,sent,calls})};
}
test('successful job readback queues one customer email even with concurrent workers',async()=>{
 const f=fixture();const results=await Promise.all([f.deliver(),f.deliver()]);
 assert.ok(results.includes('accepted'));assert.ok(results.includes('already_claimed'));assert.equal(f.stats().sent,1);assert.equal(f.stats().state,'accepted');
 assert.equal(await f.deliver(),'already_claimed');assert.equal(f.stats().sent,1);
});
test('failed or partially written booking alerts the business, never customer confirmation',async()=>{
 const customer=fixture({bookingState:'failed',jobState:'held'});assert.equal(await customer.deliver(),'skipped');assert.equal(customer.stats().sent,0);
 const review=fixture({bookingState:'failed',jobState:'held',kind:'review'});assert.equal(await review.deliver(),'accepted');assert.equal(review.stats().sent,1);
 const incomplete=fixture({jobState:'attempted'});assert.equal(await incomplete.deliver(),'skipped');assert.equal(incomplete.stats().sent,0);
});
test('changed configuration and uncertain sends never lead to automatic resend',async()=>{
 const changed=fixture({changed:true});assert.equal(await changed.deliver(),'skipped');assert.equal(changed.stats().sent,0);
 const uncertain=fixture({outcome:{state:'uncertain',reason:'transport_uncertain'}});assert.equal(await uncertain.deliver(),'uncertain');assert.equal(await uncertain.deliver(),'already_claimed');assert.equal(uncertain.stats().sent,1);
});
test('worker reads only pending deliveries and batches four at most',async()=>{
 let seen=0;
 const result=await drainBookingEmailQueue({request:async path=>{assert.match(path,/state=eq.pending/);assert.match(path,/limit=4/);return [item,item];},deliver:async()=>{seen++;}});
 assert.equal(result,2);assert.equal(seen,2);
});
