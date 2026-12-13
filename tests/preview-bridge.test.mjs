import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PREVIEW_REQUEST,PREVIEW_RESULT,isPreviewFrameMessage,isPreviewResultMessage,previewResultLines} from '../assets/preview-bridge.js';
const origin='https://bookingkit.example.invalid',frame={},widgetId='11111111-1111-4111-8111-111111111111',requestId='22222222-2222-4222-8222-222222222222';
const data={type:PREVIEW_REQUEST,requestId,widgetId,booking:{items:[]}},context={origin,frame,widgetId,active:true};
test('preview bridge accepts only exact signed-in active frame and widget; never a caller-selected business',()=>{
 const event={origin,source:frame,data};
 assert.equal(isPreviewFrameMessage(event,context),true);
 for(const patch of [{origin:'https://evil.invalid'},{source:{}},{data:{...data,widgetId:'other'}},{data:{...data,type:'create_job'}},{data:{...data,requestId:'bad'}},{data:{...data,booking:null}}])
  assert.equal(isPreviewFrameMessage({...event,...patch},context),false);
 assert.equal(isPreviewFrameMessage(event,{...context,active:false}),false);
});
test('iframe accepts only matching result from same-origin dashboard',()=>{
 const event={origin,source:frame,data:{type:PREVIEW_RESULT,requestId,widgetId}};
 const ctx={origin,parent:frame,requestId,widgetId};
 assert.equal(isPreviewResultMessage(event,ctx),true);
 assert.equal(isPreviewResultMessage({...event,origin:'https://evil.invalid'},ctx),false);
 assert.equal(isPreviewResultMessage({...event,source:{}},ctx),false);
 assert.equal(isPreviewResultMessage({...event,data:{...event.data,requestId:'old'}},ctx),false);
});
test('read-only result lists separate bin jobs and never calls an unverified plan confirmed',()=>{
 const j={name:'Black',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:'2026-12-19',firstCleaningDate:null};
 const result={simulationOnly:true,approvedToWrite:false,match:'not_found',jobs:[{...j,ordinal:1},{...j,ordinal:2}],totalPricePence:1000};
 const lines=previewResultLines(result);
 assert.match(lines.join(' '),/New customer would be created/);
 assert.match(lines.join(' '),/Bin 2: Black/);
 assert.match(lines.join(' '),/£10.00/);
 assert.match(lines.join(' '),/First cleaning dates still need/);
 assert.match(lines.join(' '),/No customers, jobs, emails or charges created/);
 assert.throws(()=>previewResultLines({...result,approvedToWrite:true}));
});
test('owner preview uses a distinct read-only route and never sends auth to iframe',()=>{
 const dash=readFileSync(new URL('../assets/dashboard.js',import.meta.url),'utf8');
 const widget=readFileSync(new URL('../assets/widget.js',import.meta.url),'utf8');
 const frame=readFileSync(new URL('../netlify/functions/widget-frame.mjs',import.meta.url),'utf8');
 assert.match(dash,/productionRequest\('form_preview',\{booking\},businessId\)/);
 assert.match(dash,/preview=1/);
 assert.match(widget,/if\(previewOnly\)\{\s*const result=await submitOwnerPreview/);
 assert.match(frame,/params.get\('preview'\)==='1'/);
 assert.doesNotMatch(widget,/Authorization|accessToken/);
});

test('customer-form preview clearly labels the proposed date and round',()=>{
 const r={simulationOnly:true,approvedToWrite:false,match:'not_found',jobs:[{ordinal:1,name:'Black',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:'2027-01-04',firstCleaningDate:null,proposedCleaningDate:'2027-01-05',proposedRound:'06'}],totalPricePence:500};
 const text=previewResultLines(r).join(' ');
 assert.match(text,/proposed clean 2027-01-05/);assert.match(text,/round 06/);assert.match(text,/not confirmed in Squeegee/);
 const held=previewResultLines({...r,jobs:[{...r.jobs[0],proposedCleaningDate:null,scheduleReason:'unavailable_cleaning_date'}]}).join(' ');
 assert.match(held,/Cleaning date is blocked/);
});

test('owner form preview shows the actual safe match reason and pages checked without losing the proposed clean',()=>{
 const r={simulationOnly:true,approvedToWrite:false,match:'needs_review',matchReason:'customer_contact_mismatch',pagesScanned:17,jobs:[{ordinal:1,name:'Black',pricePence:500,frequencyType:'weeks',frequencyInterval:4,nextEmptyDate:'2026-12-15',proposedCleaningDate:'2026-12-15',proposedRound:'02',scheduleReason:'proposed_schedule_only'}],totalPricePence:500};
 const lines=previewResultLines(r).join(' ');
 assert.match(lines,/email address or phone number differs/);assert.match(lines,/Customer pages checked: 17/);assert.match(lines,/proposed clean 2026-12-15/);
 assert.match(previewResultLines({...r,matchReason:'scan_time_limit'}).join(' '),/time limit/);
 assert.match(previewResultLines({...r,matchReason:'raw private data'}).join(' '),/exact lookup reason was unavailable/);
 assert.doesNotMatch(previewResultLines({...r,matchReason:'raw private data'}).join(' '),/raw private data/);
});
