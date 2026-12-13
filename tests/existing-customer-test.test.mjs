import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildExistingTest,publicExistingOffer,sendExistingTest,EXISTING_TEST_REF,EXISTING_TEST_KIND,EXISTING_TEST_ACK} from '../lib/existing-customer-test.mjs';
import {productionSqueegee} from '../lib/production-squeegee.mjs';
import handler from '../netlify/functions/production-booking.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const [biz,customerId,serviceId,groupId,ref,jobId,oldJob,oldService]=[1,2,3,4,5,6,7,8].map(id);
const today='2026-12-13',date='2027-01-12';
const lookup={customerName:'Synthetic Resident',addressLine:'12 Sample Road',postcode:'BT20 1AB',email:'test@example.invalid',phone:'07700900123'};
const customer={_id:customerId,name:'Partner',status:'active',address:{addressDescription:'12 Sample Rd, BT20 1AB'},email:'saved@example.invalid',phoneNumber:lookup.phone,jobs:[{_id:oldJob,services:[oldService],price:3}]};
const context={verified:true,available:false,control:{automatic_enabled:false},configHash:'hash',settings:{services:[{id:'black'}]}};
const plan={identity:{lookup},booking:lookup,jobs:[{websiteServiceId:'black',serviceId,name:'Black',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:date,proposedCleaningDate:date}]};
const resolveSchedule=()=>({reason:'proposed_schedule_only',date,groupLabel:'02',jobGroup:groupId});
const match={status:'matched',customerId};
const build=(patch={})=>buildExistingTest({context,plan,resolveSchedule,match,current:customer,today,...patch});
const selected=build();
function fixture({timeout=false,changed=false,wrongGroup=false,claimConflict=false}={}){
 let row=null,writes=[],jobs=structuredClone(customer.jobs),requests=[],contextCalls=0;
 const request=async(path,opts={})=>{
  requests.push({path,method:opts.method||'GET'});
  if(!opts.method)return row?[structuredClone(row)]:[];
  if(opts.method==='POST'){
   assert.equal(opts.body.business_id,biz);assert.equal(opts.body.client_ref,EXISTING_TEST_REF);assert.equal(opts.body.engine_mode,null);assert.equal(opts.body.payload.kind,EXISTING_TEST_KIND);
   assert.equal(JSON.stringify(opts.body).includes(lookup.email),false);assert.equal(JSON.stringify(opts.body).includes(lookup.addressLine),false);
   if(row||claimConflict)throw Error('Duplicate reservation');
   row={id:ref,...structuredClone(opts.body)};return [structuredClone(row)];
  }
  assert.equal(opts.method,'PATCH');assert.match(path,/state=eq.processing/);assert.equal(row.state,'processing');Object.assign(row,structuredClone(opts.body));return [structuredClone(row)];
 };
 const makeApi=(key,{mayWrite=async()=>false}={})=>productionSqueegee(key,{mayWrite,request:async(url,opts)=>{
  assert.ok(url.includes('/customers/'+customerId));
  if(opts.method==='GET')return Response.json({success:true,data:{...customer,jobs:changed?[...jobs,{_id:id(9),services:[oldService]}]:jobs}});
  assert.equal(opts.method,'POST');assert.ok(url.endsWith('/jobs'));assert.equal(row.state,'processing');
  const p=JSON.parse(opts.body);writes.push(p);
  if(timeout)throw Error('Connection lost');
  jobs.push({_id:jobId,services:p.services,jobGroup:wrongGroup?id(9):p.jobGroup,price:p.price});
  return Response.json({success:true,data:jobId});
 }});
 return {request,makeApi,getContext:async()=>{contextCalls++;return context;},inspect:()=>({row,writes,requests,contextCalls,jobs})};
}
const confirmBody={offerHash:selected.offerHash,confirmation:EXISTING_TEST_ACK,acknowledged:true};
const send=(f,body=confirmBody)=>sendExistingTest({id:biz,context,test:selected,body,key:'fake',...f});
test('one real test offer uses server-calculated mapped date, group, cadence and price; no private account data',()=>{
 assert.ok(selected.offerHash);assert.equal(selected.job.firstCleaningDate,date);assert.equal(selected.job.jobGroup,groupId);assert.equal(selected.job.pricePence,500);
 const out=JSON.stringify(publicExistingOffer(selected));
 for(const v of [customerId,groupId,serviceId,lookup.email,lookup.addressLine])assert.ok(!out.includes(v));
 assert.equal(build({match:{status:'not_found'}}).offerHash,undefined);
 assert.equal(build({plan:{...plan,jobs:[...plan.jobs,...plan.jobs]}}).offerHash,undefined);
 assert.equal(build({current:{...customer,jobs:[{_id:oldJob,services:[serviceId]}]}}).offerHash,undefined);
 assert.equal(build({current:{...customer,status:'inactive'}}).offerHash,undefined);
 assert.match(build({today:'2027-01-10'}).message,/seven days/);
 assert.equal(build({context:{...context,control:{automatic_enabled:true}}}).offerHash,undefined);
 assert.notEqual(build({context:{...context,configHash:'new'}}).offerHash,selected.offerHash);
});
test('explicit owner confirmation creates exactly one mapped job on existing customer, never creates or edits customer',async()=>{
 const f=fixture();const result=await send(f);
 assert.equal(result.status,201);assert.equal(result.test.state,'job_visible');assert.equal(result.test.jobId,jobId);
 const {writes,row}=f.inspect();assert.equal(writes.length,1);assert.deepEqual(writes[0].services,[serviceId]);assert.equal(writes[0].price,5);assert.equal(writes[0].date,date);assert.equal(writes[0].frequencyType,'weeks');assert.equal(writes[0].frequencyInterval,4);assert.equal(writes[0].jobGroup,groupId);assert.match(writes[0].notes,/TEST ONLY/);
 assert.equal(row.engine_mode,null);assert.equal(row.state,'confirmed');assert.equal((await send(f)).status,409);assert.equal(f.inspect().writes.length,1);
});
test('stale confirmation or competing reservation prevents any external write',async()=>{
 for(const [f,body] of [[fixture(),{...confirmBody,acknowledged:false}],[fixture(),{...confirmBody,offerHash:'wrong'}],[fixture({claimConflict:true}),confirmBody]]){
  const r=await send(f,body);assert.equal(r.status,409);assert.equal(f.inspect().writes.length,0);
 }
});
test('uncertain transmission or unexpected readback never repeats a test job',async()=>{
 for(const config of [{timeout:true},{wrongGroup:true},{changed:true}]){
  const f=fixture(config),r=await send(f);assert.equal(r.status,202);assert.equal(r.test.state,'review');
  const count=f.inspect().writes.length;assert.equal(count,config.changed?0:1);assert.equal((await send(f)).status,409);assert.equal(f.inspect().writes.length,count);
 }
});
test('owner real test actions reject anonymous users; preview messages cannot directly send jobs',async()=>{
 for(const action of ['existing_test_send','existing_test_status']){
  const r=await handler(new Request('https://example.invalid/api/production-booking',{method:'POST',body:JSON.stringify({businessId:biz,action})}));assert.equal(r.status,401);
 }
 const js=readFileSync(new URL('../assets/dashboard.js',import.meta.url),'utf8');
 assert.match(js,/el\('existing-test-send'\)\.addEventListener\('click'/);
 assert.match(js,/productionRequest\('existing_test_send'/);
 const bridge=js.slice(js.indexOf("window.addEventListener('message',async event=>"),js.indexOf("// Scheduling uses the same saved settings"));
 assert.doesNotMatch(bridge,/productionRequest\('existing_test_send'/);
 assert.match(bridge,/productionRequest\('form_preview'/);
});
