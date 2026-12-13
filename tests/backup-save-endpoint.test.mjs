import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import admin from '../netlify/functions/admin.mjs';
import {defaultSettings} from '../lib/core.mjs';
import {ukBookingToday} from '../assets/booking-date.js';
import {mondayOf} from '../assets/backup-round-analysis.js';
const owner='11111111-1111-4111-8111-111111111111',business='22222222-2222-4222-8222-222222222222',group='33333333-3333-4333-8333-333333333333';
test('an authenticated owner cannot re-save stale detector results, and no write occurs',async()=>{
 const oldFetch=globalThis.fetch,env={...process.env};
 const day=ukBookingToday();
 const schedule={mode:'backup',detectorVersion:2,backupAsOf:day,anchorMonday:mondayOf(day),cycleWeeks:4,delayDays:1,rounds:[{week:1,day:0,sector:'BT20 4',groupId:group,label:'Round',evidence:5}]};
 const settings={...defaultSettings,schedule};
 let writes=0;
 const json=data=>Response.json(data);
 process.env.SUPABASE_URL='https://database.example.invalid';
 process.env.SUPABASE_PUBLISHABLE_KEY='synthetic';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic';
 globalThis.fetch=async(url,opts={})=>{
  const u=new URL(url);
  if((opts.method||'GET')!=='GET'){writes++;throw Error('Unexpected database write');}
  if(u.pathname==='/auth/v1/user')return json({id:owner});
  if(u.pathname.endsWith('/businesses')){assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);return json([{id:business,owner_id:owner}]);}
  if(u.pathname.endsWith('/form_settings'))return json([{settings}]);
  throw Error('Unexpected request');
 };
 try{
  const call=settings=>admin(new Request('https://example.invalid/api/admin',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:JSON.stringify({action:'save_settings',businessId:business,settings})}));
  const r=await call(settings);assert.equal(r.status,409);assert.equal((await r.json()).code,'backup_reanalysis_required');
  const {schedule:ignored,...without}=settings;
  assert.equal((await call(without)).status,409);
  assert.equal(writes,0);
 }finally{
  globalThis.fetch=oldFetch;for(const k of Object.keys(process.env))if(!Object.hasOwn(env,k))delete process.env[k];Object.assign(process.env,env);
 }
});
test('approval button submits the actual settings form and the dashboard checks readback before success',()=>{
 const html=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8'),js=readFileSync(new URL('../assets/dashboard.js',import.meta.url),'utf8');
 assert.match(html,/id="backup-round-apply"[^>]*>Approve and save rounds/);
 assert.match(js,/requestSubmit\(el\('save-form-settings'\)\)/);
 assert.match(js,/if\(!backupSaveMatches\(requested,actual\)\)throw Error/);
 assert.match(js,/if\(backupAnalysisPending\)throw Error/);
});
