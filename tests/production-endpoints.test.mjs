import test from 'node:test';
import assert from 'node:assert/strict';
import submit from '../netlify/functions/submit-booking.mjs';
import production from '../netlify/functions/production-booking.mjs';
import publicWidget from '../netlify/functions/public-widget.mjs';
import {productionSqueegee} from '../lib/production-squeegee.mjs';

const id='11111111-1111-4111-8111-111111111111';
const customerId='22222222-2222-4222-8222-222222222222';
const serviceId='33333333-3333-4333-8333-333333333333';
const origin='https://bookingkit.example.invalid';
const req=(path,body)=>new Request(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

test('public booking remains hard disabled even with a syntactically valid request',async()=>{
 const r=await submit(req('/api/submit-booking',{widgetId:id,clientRef:id,booking:{}}));
 assert.equal(r.status,403);assert.equal((await r.json()).error,'Bookings are currently unavailable');
});
test('production control, history and dry run all reject unsigned visitors',async()=>{
 for(const action of ['status','history','set_enabled','preview','form_preview']){
  const r=await production(req('/api/production-booking',{businessId:id,action,enabled:true}));
  assert.equal(r.status,401);
 }
 const r=await production(new Request(origin+'/api/production-booking?businessId='+id));
 assert.equal(r.status,401);
});
test('public widget rejects malformed identifiers without database access',async()=>{
 const r=await publicWidget(new Request(origin+'/api/public-widget?id=invalid'));
 assert.equal(r.status,404);
});
const lookup={customerName:'Synthetic Example',addressLine:'12 Example Road',postcode:'BT20 1AB',email:'fake@example.invalid',phone:'07700900123'};
const customer={_id:customerId,name:lookup.customerName,address:{addressDescription:'12 Example Rd BT20 1AB'},status:'active',email:lookup.email,phoneNumber:lookup.phone,jobs:[]};
const success=data=>({ok:true,status:200,json:async()=>({success:true,data})});
test('production matching reads all customer pages and uses private identity callback',async()=>{
 const calls=[];
 const adapter=productionSqueegee('fake',{request:async(url,options)=>{
  calls.push({url,method:options.method});
  assert.equal(options.method,'GET');
  return success({customers:[customer],hasMore:false,page:1});
 }});
 assert.deepEqual(await adapter.match(lookup),{status:'matched',customerId,reason:'property_and_name',pagesScanned:1});
 assert.equal(calls.length,1);
});
test('production matching accepts changed contact details only with a corroborating property identity and no other conflicting account',async()=>{
 const adapter=productionSqueegee('fake',{request:async()=>success({customers:[{...customer,email:'other@example.invalid'}],hasMore:false,page:1})});
 assert.deepEqual(await adapter.match(lookup),{status:'matched',customerId,reason:'property_and_name',pagesScanned:1});
 assert.deepEqual(await adapter.match({...lookup,customerName:'Partner'}),{status:'matched',customerId,reason:'property_and_phone',pagesScanned:1});
 assert.equal((await adapter.match({...lookup,customerName:'Partner',phone:'07700900999'})).status,'needs_review');
});
test('production adapter does not equate successful job POST with verified scheduling',async()=>{
 const calls=[];
 const jobId='44444444-4444-4444-8444-444444444444';
 const job={serviceId,pricePence:500,jobGroup:null,firstCleaningDate:'2026-12-01'};
 const adapter=productionSqueegee('fake',{mayWrite:async()=>true,request:async(url,options)=>{
  calls.push(options.method);
  if(options.method==='POST'){assert.ok(url.endsWith('/'+customerId+'/jobs'));return success(undefined);}
  return success({...customer,jobs:[{_id:jobId,services:[serviceId],price:5}]});
 }});
 const write=await adapter.createJob(customerId,{services:[serviceId],price:5});
 assert.deepEqual(await adapter.verifyJob(customerId,job,[],write),{jobId,scheduleVerified:false});
 assert.deepEqual(calls,['POST','GET']);
});

test('only tested contract permits acknowledgement of requested scheduling',async()=>{
 const jobId='44444444-4444-4444-8444-444444444444';
 const job={serviceId,pricePence:500,jobGroup:null,firstCleaningDate:'2026-12-15',frequencyType:'weeks',frequencyInterval:4,scheduleBasis:'tested_squeegee_api_contract'};
 const request=async()=>success({...customer,jobs:[{_id:jobId,services:[serviceId],price:5}]});
 const api=productionSqueegee('fake',{request,verifiedScheduleContract:{verified:true,cadences:['weeks:4']}});
 assert.deepEqual(await api.verifyJob(customerId,job,[],{success:true}),{jobId,scheduleVerified:false,scheduleAccepted:true});
 assert.deepEqual(await api.verifyJob(customerId,{...job,scheduleBasis:null},[],{success:true}),{jobId,scheduleVerified:false});
 assert.deepEqual(await api.verifyJob(customerId,job,[],{}),{jobId,scheduleVerified:false});
});

test('production matching preserves safe duplicate, moved-customer and inactive diagnostics',async()=>{
 for(const [customers,expected,reason] of [
  [[customer,{...customer,_id:serviceId}],'needs_review','multiple_customers_at_property'],
  [[{...customer,address:{addressDescription:'40 Example Road BT20 1AB'}}],'needs_review','possible_existing_identity'],
  [[{...customer,status:'inactive'}],'reactivation_required','inactive_existing_customer'],
  [[{...customer,_id:'invalid'}],'needs_review','incomplete_customer_record'],
  [[], 'not_found','complete_scan_no_match']
 ]){
  const api=productionSqueegee('fake',{request:async(_,opts)=>{assert.equal(opts.method,'GET');return success({customers,hasMore:false,page:1});}});
  const result=await api.match(lookup);
  assert.deepEqual(result,{status:expected,reason,pagesScanned:1});
  assert.ok(!JSON.stringify(result).includes(customer.email));
 }
});
test('production customer-list permission and upstream failure stay held with specific safe reasons',async()=>{
 for(const [status,reason] of [[403,'customer_list_permission_missing'],[401,'customer_key_rejected'],[429,'squeegee_rate_limited'],[503,'squeegee_unavailable']]){
  const api=productionSqueegee('fake',{request:async()=>({ok:false,status})});
  const result=await api.match(lookup);
  assert.equal(result.status,'needs_review');assert.equal(result.reason,reason);
 }
});
