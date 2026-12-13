import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SETUP_STEPS,setupKey,previewKey,previewOutcome,setupProgress} from '../assets/onboarding.js';
import {defaultSettings} from '../lib/core.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const today='2026-12-13';
const service={...defaultSettings.services[0],squeegeeServiceId:id(2)};
const manual={mode:'rounds',cycleWeeks:1,anchorMonday:null,delayDays:0,allowSameDay:false,blockedDates:[],rounds:[{week:1,day:0,groupId:id(3),label:'Round 1'}]};
const complete={id:id(1),connected:true,verificationStatus:'verified',verifiedAt:'2026-12-12T12:00:00Z',settings:{...defaultSettings,services:[service],schedule:manual,allowedOrigins:['https://business.example.com']}};
const simulated={simulationOnly:true,approvedToWrite:false,match:'not_found',existingOverlap:null,jobs:[{proposedCleaningDate:'2026-12-14',proposedRound:'Round 1',scheduleReason:'proposed_schedule_only'}]};
const preview={key:previewKey(complete),outcome:'tested'};
test('new business starts with five incomplete steps and no activation permission',()=>{
 const b={id:id(1),settings:defaultSettings,connected:false};
 const p=setupProgress(b,{today});
 assert.equal(p.done,0);assert.equal(p.total,5);assert.equal(p.nextTab,'connection');assert.equal(p.configurationComplete,false);assert.equal(p.launch,'unknown');
 assert.deepEqual(SETUP_STEPS.map(s=>s.tab),['connection','services','scheduling','preview','website']);
});
test('only verified connection and every mapped service count as done',()=>{
 let b={...complete,verificationStatus:'untested',verifiedAt:null};
 let p=setupProgress(b,{today});
 assert.equal(p.steps[0].done,false);assert.equal(p.nextTab,'connection');
 b={...complete,settings:{...complete.settings,services:[service,defaultSettings.services[0]]}};
 p=setupProgress(b,{today});
 assert.equal(p.steps[1].done,false);assert.equal(p.nextTab,'services');
});
test('backup expiry and invalid rota require fresh setup',()=>{
 const schedule={mode:'backup',detectorVersion:3,cycleWeeks:4,anchorMonday:'2026-11-09',backupAsOf:'2026-11-12',delayDays:0,allowSameDay:false,blockedDates:[],rounds:[{week:1,day:0,groupId:id(3),label:'Round 1',sector:'BT20 4',evidence:3}]};
 const b={...complete,settings:{...complete.settings,schedule}};
 assert.equal(setupProgress(b,{today:'2026-12-10'}).steps[2].done,true);
 const p=setupProgress(b,{today});assert.equal(p.steps[2].done,false);assert.match(p.steps[2].detail,/expired/);
 assert.equal(setupProgress({...b,settings:{...b.settings,schedule:{...schedule,rounds:[]}}},{today}).steps[2].done,false);
});
test('preview counts only a real read-only plan with a safe match and proposed dates',()=>{
 assert.equal(previewOutcome(simulated),'tested');
 assert.equal(previewOutcome({...simulated,match:'matched',existingOverlap:false}),'tested');
 for(const result of [
 {...simulated,match:'matched',existingOverlap:true},{...simulated,match:'needs_review'},{...simulated,match:'reactivation_required'},
 {...simulated,approvedToWrite:true},{...simulated,jobs:[]},
 {...simulated,jobs:[{...simulated.jobs[0],scheduleReason:'recurrence_round_conflict'}]},
 {...simulated,jobs:[{...simulated.jobs[0],proposedCleaningDate:null}]}
 ])assert.equal(previewOutcome(result),'review');
});
test('preview evidence is specific to the saved business and configuration',()=>{
 assert.equal(setupProgress(complete,{preview,today}).steps[3].done,true);
 const changedWebsite={...complete,settings:{...complete.settings,allowedOrigins:['https://new.example.com']}};
 assert.equal(setupProgress(changedWebsite,{preview,today}).steps[3].done,true);
 assert.notEqual(setupKey(changedWebsite),setupKey(complete));
 for(const b of [{...complete,id:id(9)},{...complete,verifiedAt:'2026-12-13T12:00:00Z'},{...complete,settings:{...complete.settings,heading:'Updated'}},{...complete,settings:{...complete.settings,schedule:{...manual,delayDays:1}}}]){
  assert.equal(setupProgress(b,{preview,today}).steps[3].done,false);
 }
 assert.equal(setupProgress(complete,{preview:{...preview,outcome:'review'},today}).steps[3].done,false);
});
test('setup completion cannot enable bookings or claim an embed is installed',()=>{
 const p=setupProgress(complete,{preview,today,controls:{platformReady:false,contractReady:false,canActivate:false,available:false}});
 assert.equal(p.configurationComplete,true);assert.equal(p.done,5);assert.equal(p.launch,'platform_pending');
 assert.match(p.steps[4].detail,/install code separately/);
 assert.equal(setupProgress(complete,{preview,today,dirty:true}).configurationComplete,false);
 assert.equal(setupProgress(complete,{preview,today,controls:{canActivate:true,available:false}}).launch,'eligible');
 assert.equal(setupProgress(complete,{preview,today,controls:{canActivate:true,available:true}}).launch,'active');
});
test('launch controls appear once in overview; advanced diagnostics and email settings remain separate',()=>{
 const html=readFileSync(new URL('../dashboard.html',import.meta.url),'utf8');
 const overview=html.slice(html.indexOf('id="pane-overview"'),html.indexOf('<form id="settings-form"'));
 for(const id of ['production-enabled','production-disable','production-status','onboarding-steps'])assert.ok(overview.includes('id="'+id+'"'));
 assert.equal((html.match(/id="production-enabled"/g)||[]).length,1);
 assert.match(html,/id="production-enabled" type="checkbox" disabled/);
 assert.match(html,/id="scheduled-test-panel"/);assert.match(html,/id="email-settings-form"/);assert.match(html,/id="backup-round-file"/);
});

test('legacy backup rules prompt reanalysis without erasing the approved settings',()=>{
 const schedule={mode:'backup',cycleWeeks:4,anchorMonday:'2026-12-07',backupAsOf:'2026-12-12',delayDays:0,rounds:[{week:1,day:0,groupId:id(3),sector:'BT20 4',evidence:3}]};
 const b={...complete,settings:{...complete.settings,schedule}};
 const p=setupProgress(b,{today});
 assert.equal(p.steps[2].done,false);assert.match(p.steps[2].detail,/Reanalyse/);
 assert.equal(setupProgress({...b,settings:{...b.settings,schedule:{...schedule,detectorVersion:3}}},{today}).steps[2].done,true);
});
