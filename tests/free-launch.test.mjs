import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ACCESS_MODE,defaultSettings} from '../lib/core.mjs';
import {getPublicBusiness} from '../lib/server.mjs';
import {productionContext,publicControlStatus} from '../lib/production-runtime.mjs';
import submit from '../netlify/functions/submit-booking.mjs';
const id='11111111-1111-4111-8111-111111111111';
test('free public business lookup never needs a subscription record',async()=>{
 const calls=[];
 const tenant=await getPublicBusiness(id,async path=>{
  calls.push(path);
  if(path.startsWith('/businesses?'))return [{id,public_id:id,name:'Example'}];
  if(path.startsWith('/form_settings?'))return [{settings:defaultSettings}];
  if(path.startsWith('/integration_credentials?'))return [{business_id:id}];
  throw Error('unexpected lookup '+path);
 });
 assert.equal(ACCESS_MODE,'free');
 assert.equal(tenant.accessMode,'free');assert.equal(tenant.connected,true);
 assert.ok(calls.every(p=>!p.includes('/subscriptions')));
 assert.equal(await getPublicBusiness(id,async()=>[]),null);
});
test('free production context reads no subscriptions and still fails closed',async()=>{
 const calls=[];
 const c=await productionContext(id,async path=>{
  calls.push(path);
  if(path.startsWith('/form_settings?'))return [{settings:{...defaultSettings,services:[{...defaultSettings.services[0],squeegeeServiceId:id}]},updated_at:'now'}];
  if(path.startsWith('/integration_credentials?'))return [{cipher_text:'fake',iv:'fake',verification_status:'verified',verified_at:'now'}];
  if(path.startsWith('/production_booking_controls?'))return [{automatic_enabled:true,verified_config_hash:'fake',verified_at:'now'}];
  throw Error('unexpected lookup '+path);
 });
 assert.equal(c.accessMode,'free');assert.equal(publicControlStatus(c).accessMode,'free');
 assert.equal(c.verified,true);assert.equal(c.mapped,true);
 assert.equal(c.available,false);assert.equal(c.canActivate,false);assert.equal(c.schedulingReady,false);
 assert.ok(calls.every(p=>!p.includes('/subscriptions')));
});
test('free signup and booking routes do not use dormant payment table or entitlement helper',()=>{
 for(const path of ['lib/server.mjs','lib/production-runtime.mjs','netlify/functions/admin.mjs','netlify/functions/booking-dry-run.mjs','netlify/functions/submit-booking.mjs','netlify/functions/public-widget.mjs']){
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.doesNotMatch(source,/['"`]\/subscriptions|\bentitled\(|tenant\.entitlement/);
 }
});
test('free launch does not unlock public booking writes',async()=>{
 const r=await submit(new Request('https://example.invalid/api/submit-booking',{method:'POST',body:JSON.stringify({widgetId:id,clientRef:id,booking:{}})}));
 assert.equal(r.status,403);
});
