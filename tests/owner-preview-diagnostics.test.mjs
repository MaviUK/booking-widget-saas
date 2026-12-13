import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../netlify/functions/production-booking.mjs';
import {encrypt} from '../lib/server.mjs';
import {normaliseSettings,defaultSettings} from '../lib/core.mjs';
import {ukBookingToday} from '../assets/booking-date.js';
import {mondayOf,BACKUP_DETECTOR_VERSION} from '../assets/backup-round-analysis.js';
import {previewResultLines} from '../assets/preview-bridge.js';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const [owner,business,serviceId,group,customerId]=[1,2,3,4,5].map(id);
test('authenticated form preview returns safe diagnostics and retains schedule',async()=>{
 const oldFetch=globalThis.fetch,env={...process.env};
 process.env.SUPABASE_URL='https://database.example.invalid';process.env.SUPABASE_PUBLISHABLE_KEY='synthetic';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic';process.env.BOOKING_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');
 try{
  const today=ukBookingToday(),day=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7;
  const settings=normaliseSettings({...defaultSettings,services:[{id:'black',name:'Black',cadence:'four_weekly',pricePence:500,squeegeeServiceId:serviceId}],schedule:{mode:'backup',detectorVersion:BACKUP_DETECTOR_VERSION,areaMode:'town',backupAsOf:today,anchorMonday:mondayOf(today),cycleWeeks:4,delayDays:0,allowSameDay:true,rounds:[{town:'Bangor',week:1,day,groupId:group,label:'02',evidence:3}]}});
  const contact={customerName:'Synthetic Person',addressLine:'12 Example Road',postcode:'BT20 1AB',town:'Bangor',email:'synthetic@example.invalid',phone:'07700900123'};
  const customer={_id:customerId,name:contact.customerName,address:{addressDescription:'12 Example Road, BT20 1AB'},email:'old@example.invalid',phoneNumber:contact.phone,status:'active',jobs:[]};
  const credential={...await encrypt('synthetic-squeegee-key'),verification_status:'verified',verified_at:'now'};
  let mode='contact',calls=[];
  globalThis.fetch=async(url,opts={})=>{
   const u=new URL(url),method=opts.method||'GET';calls.push({path:u.pathname,method});
   assert.equal(method,'GET','Preview must never write upstream');
   if(u.hostname==='database.example.invalid'){
    if(u.pathname==='/auth/v1/user')return Response.json({id:owner});
    if(u.pathname.endsWith('/businesses')){assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);return Response.json([{id:business,owner_id:owner}]);}
    if(u.pathname.endsWith('/form_settings'))return Response.json([{settings,updated_at:'now'}]);
    if(u.pathname.endsWith('/integration_credentials'))return Response.json([credential]);
    if(u.pathname.endsWith('/production_booking_controls'))return Response.json([]);
   }
   if(u.hostname==='api02.sqgee.com'){
    if(u.pathname.endsWith('/services'))return Response.json({success:true,data:[{id:serviceId,description:'Black'}]});
    if(u.pathname.endsWith('/job-groups'))return Response.json({success:true,data:[{id:group,description:'02'}]});
    if(u.pathname.endsWith('/customers')){
     const row=mode==='contact'?{...customer,name:'Partner'}:mode==='unconfirmed'?{...customer,name:'Other Resident',phoneNumber:'07700900999'}:mode==='conflict'?{...customer,name:'Partner'}:{...customer,email:contact.email};
     return Response.json({success:true,data:{customers:mode==='new'?[]:mode==='conflict'?[row,{...row,_id:id(6),address:{addressDescription:'40 Other Road BT20 1AB'},email:contact.email,phoneNumber:'07700900999'}]:[row],hasMore:false,page:1}});
    }
    if(u.pathname.endsWith('/customers/'+customerId))return Response.json({success:true,data:{...customer,...(mode==='contact'?{name:'Partner'}:{email:contact.email}),jobs:mode==='jobs'?null:[]}});
   }
   throw Error('Unexpected synthetic request');
  };
  const call=()=>handler(new Request('https://example.invalid/api/production-booking',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:JSON.stringify({action:'form_preview',businessId:business,booking:{...contact,items:[{serviceId:'black',quantity:1,nextEmptyDate:today}]}})}));
  for(const [m,status,reason] of [['contact','matched','property_and_phone'],['unconfirmed','needs_review','same_property_different_name'],['conflict','needs_review','identity_conflict'],['jobs','needs_review','existing_jobs_unverified'],['matched','matched','property_and_name'],['new','not_found','complete_scan_no_match']]){
   mode=m;const r=await call();assert.equal(r.status,200);const result=await r.json();
   assert.equal(result.match,status);assert.equal(result.matchReason,reason);assert.equal(result.pagesScanned,1);
   assert.equal(result.simulationOnly,true);assert.equal(result.approvedToWrite,false);assert.equal(result.controls.available,false);
   assert.equal(result.jobs.length,1);assert.equal(result.jobs[0].proposedCleaningDate,today);assert.equal(result.jobs[0].proposedRound,'02');assert.equal(result.totalPricePence,500);
   const output=JSON.stringify(result);
   for(const secret of [contact.email,contact.phone,contact.addressLine,customerId,group,'synthetic-squeegee-key','old@example.invalid'])assert.ok(!output.includes(secret));
   if(m==='contact')assert.match(previewResultLines(result).join(' '),/matches the house number, postcode and phone number/);
   if(m==='unconfirmed')assert.match(previewResultLines(result).join(' '),/none of the supplied name, email address or phone number/);
  }
  assert.ok(calls.length>0);
 }finally{
  globalThis.fetch=oldFetch;for(const k of Object.keys(process.env))if(!Object.hasOwn(env,k))delete process.env[k];Object.assign(process.env,env);
 }
});
