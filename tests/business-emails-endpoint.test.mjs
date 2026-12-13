import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultEmailSettings} from '../assets/email-templates.js';
import handler from '../netlify/functions/business-emails.mjs';
import {decrypt} from '../lib/server.mjs';
const userId='11111111-1111-4111-8111-111111111111',businessId='22222222-2222-4222-8222-222222222222',emailId='33333333-3333-4333-8333-333333333333';
test('owner endpoint stores encrypted credentials, exposes no secrets, and sends sample only to the authenticated account',async()=>{
 const originalFetch=globalThis.fetch,env={...process.env};
 const settings={...defaultEmailSettings('Example Cleaning'),fromEmail:'sender@example.com',notificationEmail:'owner@example.com',customerEnabled:true};
 let row=null,sendCount=0,owned=true,confirmed=true;
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status});
 process.env.SUPABASE_URL='https://database.example.invalid';
 process.env.SUPABASE_PUBLISHABLE_KEY='synthetic-publishable';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-service';
 process.env.BOOKING_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');
 globalThis.fetch=async(url,opts={})=>{
  const u=new URL(url),method=opts.method||'GET';
  if(u.hostname==='api.resend.com'){
   sendCount++;assert.equal(row.test_state,'attempted');
   const b=JSON.parse(opts.body);assert.deepEqual(b.to,['verified-owner@example.com']);assert.match(b.subject,/^\[TEST\]/);assert.equal(opts.headers.Authorization,'Bearer re_SYNTHETIC_TEST_KEY');
   return json({id:emailId});
  }
  assert.equal(u.hostname,'database.example.invalid');
  if(u.pathname==='/auth/v1/user')return json({id:userId,email:'verified-owner@example.com',email_confirmed_at:confirmed?'2026-01-01':null});
  if(u.pathname.endsWith('/businesses')){assert.equal(u.searchParams.get('owner_id'),'eq.'+userId);return json(owned?[{id:businessId,name:'Example Cleaning'}]:[]);}
  if(u.pathname.endsWith('/booking_email_deliveries'))return json([]);
  if(u.pathname.endsWith('/business_email_settings')){
   if(method==='GET')return json(row?[row]:[]);
   if(method==='POST'){row=JSON.parse(opts.body);return json([row]);}
   if(method==='PATCH'){
    if(u.searchParams.has('revision')&&u.searchParams.get('revision')!=='eq.'+row.revision)return json([]);
    if(u.searchParams.has('or')&&row.test_attempted_at)return json([]);
    row={...row,...JSON.parse(opts.body)};return json([row]);
   }
  }
  throw Error('unexpected request '+u.pathname);
 };
 const call=(body,token=true)=>handler(new Request('https://bookingkit.example.invalid/api/business-emails',{method:'POST',headers:token?{Authorization:'Bearer synthetic'}:{},body:JSON.stringify({businessId,...body})}));
 try{
  assert.equal((await call({action:'status'},false)).status,401);
  owned=false;assert.equal((await call({action:'status'})).status,404);owned=true;
  let r=await call({action:'status'});assert.equal(r.status,200);assert.equal((await r.json()).connected,false);
  r=await call({action:'save',revision:null,settings,apiKey:'re_SYNTHETIC_TEST_KEY'});
  assert.equal(r.status,200);const saved=await r.json();assert.equal(saved.connected,true);assert.equal(saved.testState,'untested');
  assert.ok(!JSON.stringify(saved).includes('cipher_text'));assert.ok(!JSON.stringify(saved).includes('re_SYNTHETIC_TEST_KEY'));assert.notEqual(row.cipher_text,'re_SYNTHETIC_TEST_KEY');assert.equal(await decrypt(row),'re_SYNTHETIC_TEST_KEY');
  assert.equal((await call({action:'save',revision:null,settings})).status,409);
  confirmed=false;assert.equal((await call({action:'test',revision:saved.revision,kind:'customer',confirmation:'SEND SAMPLE EMAIL'})).status,422);confirmed=true;
  assert.equal(sendCount,0);
  r=await call({action:'test',revision:saved.revision,kind:'customer',confirmation:'SEND SAMPLE EMAIL',recipient:'arbitrary@example.com'});
  assert.equal(r.status,200);assert.equal((await r.json()).outcome,'accepted');assert.equal(sendCount,1);
  assert.equal((await call({action:'test',revision:saved.revision,kind:'customer',confirmation:'SEND SAMPLE EMAIL'})).status,409);assert.equal(sendCount,1);
  r=await call({action:'disconnect',revision:saved.revision});assert.equal(r.status,200);const disconnected=await r.json();assert.equal(disconnected.connected,false);assert.equal(disconnected.settings.customerEnabled,false);
 }finally{
  globalThis.fetch=originalFetch;for(const k of Object.keys(process.env))if(!Object.hasOwn(env,k))delete process.env[k];Object.assign(process.env,env);
 }
});
