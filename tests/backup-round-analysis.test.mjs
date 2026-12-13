import test from 'node:test';
import assert from 'node:assert/strict';
import {townKey,townForAddress,townLabel,makeRoundState,acceptRoundRecord,finishRoundAnalysis,postcodeSector,backupFresh,slotFor,reconcileLiveGroups} from '../assets/backup-round-analysis.js';
import {normaliseSchedule,calculateSchedule,bindCurrentRounds,assertCurrentBackupSchedule,validateBackupProposal,backupSaveMatches} from '../assets/scheduling.js';
import {createScheduleResolver} from '../lib/production-schedule.mjs';
import {defaultSettings,normaliseSettings,publicSettings} from '../lib/core.mjs';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const groups=[{id:id(1),description:'Round 01'},{id:id(2),description:'Round 02'}];
const asOf='2026-12-12',today='2026-12-13';
function seed(s,n,postcode='BT20 4AA',group=id(1),patch={},dates=['2026-11-09','2026-12-07']){
 const customer=id(100+n),job=id(200+n);
 const j={_id:job,customerId:customer,jobGroup:group,frequencyType:2,frequencyInterval:4,...patch};
 acceptRoundRecord(s,{resourceType:'customers',_id:customer,state:'active',name:'PRIVATE PERSON',email:'private@example.invalid',address:{addressDescription:'12 Private Street '+postcode},jobs:{[job]:j}});
 for(const date of dates)acceptRoundRecord(s,{resourceType:'joboccurrences',_id:job+date,customerId:customer,jobId:job,status:1,isoDueDate:date,isoCompletedDate:'2026-12-08',notes:'PRIVATE'});
 return {customer,job};
}
const state=()=>makeRoundState(asOf,4,today);
function proposal(){
 const s=state();for(let n=1;n<=3;n++)seed(s,n);for(let n=4;n<=6;n++)seed(s,n,'BT21 0AB',id(2));
 return finishRoundAnalysis(s,groups);
}
const policy=p=>normaliseSchedule({mode:'backup',areaMode:p.areaMode,detectorVersion:p.detectorVersion,backupAsOf:p.asOf,cycleWeeks:p.cycleWeeks,anchorMonday:p.anchorMonday,delayDays:0,rounds:p.rules,allowSameDay:true,blockedDates:[]});
test('same weekday can map to different rounds by postcode sector without retaining customer data',()=>{
 const p=proposal();
 assert.equal(p.rules.length,2);assert.equal(p.rules[0].sector,'BT20 4');assert.equal(p.rules[0].evidence,3);assert.equal(p.rules[0].day,0);assert.equal(p.rules[0].week,1);
 assert.equal(p.rules[1].groupId,id(2));assert.equal(p.summary.matchedJobs,6);
 for(const privateValue of ['PRIVATE PERSON','Private Street','private@example.invalid','BT20 4AA',id(101),id(201)])assert.ok(!JSON.stringify(p).includes(privateValue));
 const s=policy(p);
 assert.equal(calculateSchedule(s,'2027-01-04',groups,{today,postcode:'BT20 4BB'}).jobGroup,id(1));
 assert.equal(calculateSchedule(s,'2027-01-04',groups,{today,postcode:'BT21 0BB'}).jobGroup,id(2));
 assert.equal(calculateSchedule(s,'2027-01-04',groups,{today,postcode:'BT19 1AA'}).reason,'no_detected_area_round');
 assert.equal(calculateSchedule(s,'2027-01-05',groups,{today,postcode:'BT20 4AA'}).reason,'no_detected_area_round');
});
test('conflicting groups, low evidence, unknown groups and shifted dates do not produce a confident rule',()=>{
 const s=state();for(let n=1;n<=3;n++)seed(s,n);
 seed(s,4,'BT20 4BB',id(2));seed(s,5,'BT19 1AA');seed(s,6,'BT23 4AA',id(99));
 seed(s,7,'BT22 1AA',id(1),{},['2026-11-09','2026-12-08']);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,0);assert.equal(p.summary.uncertainRounds,1);assert.equal(p.summary.ambiguous,1);assert.equal(p.summary.lowEvidence,1);assert.equal(p.summary.unknownGroups,1);assert.equal(p.summary.unreliableJobs,2);
});
test('multiple bins from the same property count as one customer, and inactive jobs do not vote',()=>{
 const s=state(),customer=id(101);
 const jobs=Object.fromEntries([1,2,3].map(n=>[id(201+n),{_id:id(201+n),customerId:customer,jobGroup:id(1),frequencyType:2,frequencyInterval:4}]));
 acceptRoundRecord(s,{resourceType:'customers',_id:customer,state:'active',address:'12 Example Road BT20 4AA',jobs});
 for(const job of Object.keys(jobs))acceptRoundRecord(s,{resourceType:'joboccurrences',_id:job+'2026-12-07',customerId:customer,jobId:job,status:1,isoDueDate:'2026-12-07'});
 seed(s,8,'BT20 4AA',id(1),{state:'inactive'});
 assert.equal(finishRoundAnalysis(s,groups).rules.length,0);
});
test('freshness, postcode validation and date rotation are deterministic',()=>{
 assert.equal(postcodeSector('19 Test Road bt20 4aa'),'BT20 4');assert.equal(postcodeSector('SW1A1AA'),'SW1A 1');assert.equal(postcodeSector('BT20 4AA BT20 4BB'),null);
 assert.equal(backupFresh(asOf,'2027-01-09'),true);assert.equal(backupFresh(asOf,'2027-01-10'),false);assert.equal(backupFresh(asOf,'2026-12-11'),false);
 assert.deepEqual(slotFor('2026-11-09','2026-12-07',4),{week:1,day:0});
 const s=policy(proposal());assert.equal(calculateSchedule(s,'2027-01-11',groups,{today:'2027-01-10',postcode:'BT20 4AA'}).reason,'backup_stale');
});
test('approved aggregate rules are tenant checked and not exposed to public widgets',()=>{
 const s=policy(proposal());assert.throws(()=>bindCurrentRounds(s,groups.slice(0,1)),/no longer/);
 assert.throws(()=>normaliseSchedule({...s,rounds:[{...s.rounds[0],sector:'BT20 4AA'}]}));
 assert.throws(()=>normaliseSchedule({...s,rounds:[{...s.rounds[0],evidence:2}]}));
 assert.throws(()=>normaliseSchedule({...s,rounds:[s.rounds[0],{...s.rounds[0],groupId:id(2)}]}));
 const settings=normaliseSettings({...defaultSettings,schedule:s});
 assert.deepEqual(settings.schedule,s);assert.equal(publicSettings(settings).schedule,undefined);
});
test('booking planner uses postcode without allowing live writes; incompatible recurrence is held',()=>{
 const settings={schedule:policy(proposal())};
 const resolver=createScheduleResolver(settings,groups,{today,allowWritePlan:true});
 const r=resolver({service:{cadence:'four_weekly'},nextEmptyDate:'2027-01-04',booking:{postcode:'BT21 0AA'}});
 assert.equal(r.verified,false);assert.equal(r.jobGroup,id(2));assert.equal(r.reason,'cadence_not_verified');
 const weekly=resolver({service:{cadence:'weekly'},nextEmptyDate:'2027-01-04',booking:{postcode:'BT21 0AA'}});
 assert.equal(weekly.reason,'recurrence_round_conflict');assert.equal(weekly.verified,false);
});

test('backup jobs without round IDs remain eligible and are reconciled only by exact current customer/job identity',()=>{
 const s=state(),live=[];
 for(let n=1;n<=3;n++){const a=seed(s,n,'BT20 4AA',null);live.push({jobId:a.job,customerId:a.customer,groupId:id(1)});}
 assert.equal(s.jobs.size,3);assert.equal(s.missingGroupJobs,3);assert.equal(finishRoundAnalysis(s,groups).rules.length,0);
 reconcileLiveGroups(s,live);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,1);assert.equal(p.summary.liveResolved,3);assert.equal(p.summary.unresolvedGroups,0);
 assert.equal(p.rules[0].groupId,id(1));assert.equal(p.rules[0].evidence,3);
});
test('live group disagreement or wrong customer is held, and alternative explicit round ID is supported',()=>{
 const s=state();
 const a=seed(s,1,'BT20 4AA',null,{jobGroupId:id(1)});
 seed(s,2,'BT20 4AA',id(1));const c=seed(s,3,'BT20 4AA',null);
 reconcileLiveGroups(s,[{jobId:a.job,customerId:a.customer,groupId:id(2)},{jobId:c.job,customerId:id(99),groupId:id(1)}]);
 assert.equal(s.liveConflicts,2);assert.equal(finishRoundAnalysis(s,groups).rules.length,0);
});
test('standalone occurrence UUID is accepted with the explicit stable job, customer and due date',()=>{
 const s=state();
 for(let n=1;n<=3;n++){
  const a=seed(s,n,'BT20 4AA',id(1),{},[]);
  acceptRoundRecord(s,{resourceType:'joboccurrences',_id:id(900+n),jobId:a.job,customerId:a.customer,status:1,isoDueDate:'2026-12-07'});
 }
 assert.equal(finishRoundAnalysis(s,groups).rules.length,1);
});

test('whole-round phase beats two-week catch-up visits without hard-coding group numbers',()=>{
 const s=state(),ordinary=['2026-10-26','2026-11-23'],catchup=['2026-11-09','2026-12-07'];
 // All three areas share the same group, but some customers were cleaned
 // two weeks later after a missed scheduled visit.
 for(let n=1;n<=20;n++)seed(s,n,'BT23 4AA',id(1),{},ordinary);
 for(let n=21;n<=23;n++)seed(s,n,'BT23 5AA',id(1),{},[...ordinary,'2026-12-07']);
 for(let n=24;n<=26;n++)seed(s,n,'BT23 7AA',id(1),{},catchup);
 for(let n=27;n<=32;n++)seed(s,n,'BT23 4AA',id(2));
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.detectorVersion,5);assert.equal(p.summary.normalRounds,2);
 assert.equal(p.summary.ignoredExceptionVisits,6);assert.equal(p.summary.outsideCycleJobs,3);
 const first=p.rules.filter(r=>r.groupId===id(1));
 assert.deepEqual(first.map(r=>[r.sector,r.week,r.day]),[['BT23 4',3,0],['BT23 5',3,0]]);
 assert.ok(!p.rules.some(r=>r.groupId===id(1)&&r.week===1));
 assert.ok(p.rules.some(r=>r.groupId===id(2)&&r.week===1&&r.sector==='BT23 4'));
});
test('two equally supported phases of the same group are held instead of guessing',()=>{
 const s=state();for(let n=1;n<=4;n++)seed(s,n,'BT20 4AA',id(1));
 for(let n=5;n<=8;n++)seed(s,n,'BT21 0AB',id(1),{},['2026-10-26','2026-11-23']);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,0);assert.equal(p.summary.uncertainRounds,1);
 assert.equal(p.roundPatterns[0].share,50);
});
test('genuinely two-weekly cleaning jobs can establish two valid slots within a four-week cycle',()=>{
 const s=state();for(let n=1;n<=3;n++)seed(s,n,'BT20 4AA',id(1),{frequencyInterval:2},['2026-11-09','2026-11-23','2026-12-07']);
 const p=finishRoundAnalysis(s,groups);
 assert.deepEqual(p.rules.map(r=>r.week),[1,3]);assert.equal(p.summary.ignoredExceptionVisits,0);
});
test('independently confident groups overlapping the same sector and slot remain ambiguous',()=>{
 const s=state();for(let n=1;n<=3;n++)seed(s,n,'BT20 4AA',id(1));
 for(let n=4;n<=6;n++)seed(s,n,'BT20 4AA',id(2));
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.summary.normalRounds,2);assert.equal(p.summary.ambiguous,1);assert.equal(p.rules.length,0);
});
test('an older approved detection is retained but cannot allocate a new booking before reanalysis',()=>{
 const current=policy(proposal()),{detectorVersion,...old}=current;
 const saved=normaliseSchedule(old);
 assert.equal(saved.rounds.length,current.rounds.length);
 assert.equal(calculateSchedule(saved,'2027-01-04',groups,{today,postcode:'BT20 4AA'}).reason,'backup_reanalysis_required');
 assert.equal(calculateSchedule(current,'2027-01-04',groups,{today,postcode:'BT20 4AA'}).jobGroup,id(1));
});

test('jobs without a postcode still help establish the normal round but cannot create area rules',()=>{
 const s=state();
 for(let n=1;n<=4;n++)seed(s,n,'unknown postcode',id(1));
 for(let n=5;n<=7;n++)seed(s,n,'BT20 4AA',id(1));
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.summary.missingSectorJobs,4);assert.equal(p.roundPatterns[0].support,7);
 assert.equal(p.rules.length,1);assert.equal(p.rules[0].evidence,3);
});
test('several jobs for the same customer cannot outvote distinct customers with normal dates',()=>{
 const s=state();for(let n=1;n<=5;n++)seed(s,n,'BT20 4AA',id(1));
 const customer=id(199),jobs={};
 for(let n=1;n<=20;n++){
  const job=id(500+n);
  jobs[job]={_id:job,customerId:customer,jobGroup:id(1),frequencyType:2,frequencyInterval:4};
  for(const date of ['2026-10-26','2026-11-23'])acceptRoundRecord(s,{resourceType:'joboccurrences',_id:job+date,jobId:job,customerId:customer,status:1,isoDueDate:date});
 }
 acceptRoundRecord(s,{resourceType:'customers',_id:customer,state:'active',address:'12 Example Road BT20 4AA',jobs});
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.roundPatterns[0].support,5);assert.equal(p.roundPatterns[0].customers,6);
 assert.equal(p.rules.length,1);assert.equal(p.rules[0].week,1);assert.equal(p.rules[0].evidence,5);
});

test('four-week evidence uses exactly November 15 to December 12 and ignores old conflicting phases',()=>{
 const s=state();
 assert.equal(s.windowStart,'2026-11-15');
 // Older visits favoured week 1, but the latest complete cycle is week 3.
 for(let n=1;n<=6;n++)seed(s,n,'BT23 4AA',id(1),{},['2026-09-14','2026-10-12','2026-11-09','2026-11-23']);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.windowStart,'2026-11-15');assert.equal(p.summary.olderOccurrences,18);
 assert.equal(p.summary.recentOccurrences,6);assert.equal(p.rules.length,1);
 assert.equal(p.rules[0].week,3);assert.equal(p.rules[0].evidence,6);
 const schedule=policy(p);
 for(const d of ['2026-12-21','2027-01-18','2027-02-15'])assert.equal(calculateSchedule(schedule,d,groups,{today,postcode:'BT23 4AA'}).jobGroup,id(1));
 assert.equal(calculateSchedule(schedule,'2027-01-04',groups,{today,postcode:'BT23 4AA'}).reason,'no_detected_area_round');
});
test('evidence window is inclusive at both ends, excludes earlier and future visits, and follows configured cycle length',()=>{
 for(const cycle of [1,2,4,8]){
  const s=makeRoundState('2026-12-12',cycle,today);
  const start=s.windowStart,dayBefore=new Date(Date.parse(start+'T12:00:00Z')-86400000).toISOString().slice(0,10);
  seed(s,1,'BT20 4AA',id(1),{frequencyInterval:cycle},[dayBefore,start,'2026-12-12','2026-12-13']);
  assert.equal(s.olderOccurrences,1);assert.equal(s.recentOccurrences,2);
  assert.equal((Date.parse(s.asOf)-Date.parse(start))/86400000,cycle*7-1);
 }
});
test('old-only evidence cannot establish an area or round, and version 2 rules remain held',()=>{
 const s=state();for(let n=1;n<=5;n++)seed(s,n,'BT20 4AA',id(1),{},['2026-10-12','2026-11-09']);
 const p=finishRoundAnalysis(s,groups);assert.equal(p.rules.length,0);assert.equal(p.summary.noDates,5);
 const previous=normaliseSchedule({...policy(proposal()),detectorVersion:2});
 assert.equal(previous.detectorVersion,2);
 assert.equal(calculateSchedule(previous,'2027-01-04',groups,{today,postcode:'BT20 4AA'}).reason,'backup_reanalysis_required');
});

test('current backup approvals have an exact evidence window and old approvals cannot be saved',()=>{
 const p=proposal(),s=policy(p);
 assert.doesNotThrow(()=>validateBackupProposal(p,4,today));
 assert.doesNotThrow(()=>assertCurrentBackupSchedule(s,today));
 assert.throws(()=>validateBackupProposal({...p,detectorVersion:2},4,today),/outdated/);
 assert.throws(()=>validateBackupProposal({...p,windowStart:'2026-11-14'},4,today),/evidence period/);
 assert.throws(()=>validateBackupProposal(p,3,today),/evidence period/);
 assert.throws(()=>assertCurrentBackupSchedule({...s,detectorVersion:2},today),/older version/);
 assert.throws(()=>assertCurrentBackupSchedule(s,'2027-01-10'),/fresh/);
});
test('readback must match approved version, dates, round IDs, areas and evidence counts',()=>{
 const s=policy(proposal());
 assert.equal(backupSaveMatches(s,{...s,rounds:[...s.rounds].reverse().map(r=>({...r,label:'Renamed'}))}),true);
 assert.equal(backupSaveMatches(s,{...s,detectorVersion:2}),false);
 assert.equal(backupSaveMatches(s,{...s,rounds:s.rounds.slice(0,1)}),false);
 assert.equal(backupSaveMatches(s,{...s,delayDays:1}),false);
 assert.equal(backupSaveMatches(s,null),false);
});

test('native round objects and recurring dates override a two-week catch-up without any historical evidence',()=>{
 const s=state();
 for(let n=1;n<=4;n++)seed(s,n,'BT23 4AA',null,{rounds:[{_id:id(1),description:'Round 01'}],date:'2026-10-26',frequencyDayOfWeek:1},n===4?[]:['2026-12-07']);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,1);assert.equal(p.rules[0].week,3);assert.equal(p.rules[0].evidence,4);
 assert.equal(p.summary.configuredJobs,4);assert.equal(p.summary.historyFallbackJobs,0);assert.equal(p.summary.ignoredHistoricalVisits,3);
 assert.equal(p.summary.liveResolved,0);assert.equal(p.roundPatterns[0].source,'current_jobs');
});
test('current configured round dates cannot be overruled by historical-only customers',()=>{
 const s=state();
 for(let n=1;n<=3;n++)seed(s,n,'BT23 4AA',null,{rounds:[{_id:id(1)}],date:'2026-11-23'},[]);
 for(let n=4;n<=12;n++)seed(s,n,'BT23 4AA',id(1),{},['2026-12-07']);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,1);assert.equal(p.rules[0].week,3);assert.equal(p.rules[0].evidence,3);
 assert.equal(p.summary.historyFallbackJobs,9);
});
test('contradictory configured dates, weekdays and multiple round IDs do not create rules',()=>{
 const s=state();
 for(let n=1;n<=3;n++)seed(s,n,'BT23 4AA',id(1),{date:'2026-11-23',frequencyDayOfWeek:2},['2026-12-07']);
 for(let n=4;n<=6;n++)seed(s,n,'BT23 4AA',id(1),{rounds:[{_id:id(2)}],date:'2026-11-23'},[]);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,0);assert.equal(p.summary.configurationConflicts,3);
});
test('town parsing recognises structured towns and separates postal towns from administrative areas',()=>{
 assert.equal(townForAddress({town:'Newtownards'}),'newtownards');
 assert.equal(townForAddress({addressDescription:'12 Example Road, Bangor, County Down, BT20 4AA, UK'}),'bangor');
 assert.equal(townForAddress({addressDescription:'12 Example Road, Donaghadee, Ards and North Down, BT21 0AB'}),'donaghadee');
 assert.equal(townForAddress('12 Example Road, County Down, BT20 4AA'),null);
 assert.equal(townForAddress('12 Example Road Bangor BT20 4AA'),null);
 assert.equal(townForAddress('12 Example Road, Example Street, BT20 4AA'),null);
 assert.equal(townKey('12 Example Road'),null);assert.equal(townLabel('newtownards'),'Newtownards');
});
test('town mode uses actual service location, matches town rather than postcode and exposes only approved town names',()=>{
 const s=makeRoundState(asOf,4,today,'town');
 for(let n=1;n<=3;n++)seed(s,n,'BT20 4AA',null,{rounds:[{_id:id(1)}],date:'2026-12-07',location:{addressDescription:'12 Synthetic Road, Bangor, County Down, BT20 4AA'}},[]);
 for(let n=4;n<=6;n++)seed(s,n,'BT20 4AA',null,{rounds:[{_id:id(2)}],date:'2026-11-23',location:{addressDescription:'12 Synthetic Road, Newtownards, Ards and North Down, BT23 4AA'}},[]);
 const p=finishRoundAnalysis(s,groups),schedule=policy(p);
 assert.equal(p.areaMode,'town');assert.equal(p.rules.length,2);
 assert.deepEqual(p.rules.map(r=>r.town),['bangor','newtownards']);assert.ok(p.rules.every(r=>!r.sector));
 assert.equal(validateBackupProposal(p,4,today,'town'),p);
 assert.throws(()=>validateBackupProposal(p,4,today,'postcode'),/evidence period/);
 assert.equal(calculateSchedule(schedule,'2027-01-04',groups,{today,postcode:'BT20 4AA',town:'BANGOR'}).jobGroup,id(1));
 assert.equal(calculateSchedule(schedule,'2027-01-04',groups,{today,postcode:'BT20 4AA',town:'Newtownards'}).reason,'no_detected_area_round');
 assert.equal(calculateSchedule(schedule,'2027-01-04',groups,{today,postcode:'BT20 4AA'}).reason,'town_not_matched');
 const settings=normaliseSettings({...defaultSettings,schedule});
 const pub=publicSettings(settings);assert.deepEqual(pub.townOptions,['Bangor','Newtownards']);assert.equal(pub.schedule,undefined);
 assert.ok(!JSON.stringify(pub).includes(id(1)));assert.ok(!JSON.stringify(p).includes('Synthetic Road'));
});
test('town matching holds when distinct rounds overlap the same town and weekday',()=>{
 const s=makeRoundState(asOf,4,today,'town');
 for(let n=1;n<=6;n++)seed(s,n,'BT20 4AA',n<4?id(1):id(2),{date:'2026-12-07',location:{town:'Bangor'}},[]);
 const p=finishRoundAnalysis(s,groups);
 assert.equal(p.rules.length,0);assert.equal(p.summary.ambiguous,1);
});

test('specific villages are not swallowed by their larger postal towns',()=>{
 assert.equal(townForAddress('12 Example Road, Comber, Newtownards, County Down, BT23 5AA'),'comber');
 assert.equal(townForAddress('12 Example Road, Millisle, Newtownards, Ards and North Down, BT22 2AA'),'millisle');
 assert.equal(townForAddress('12 Example Road, Portaferry, Newtownards, BT22 1AA'),'portaferry');
 assert.equal(townForAddress('12 Example Road, Groomsport, Bangor, BT19 6AA'),'groomsport');
 assert.equal(townForAddress({village:'Carrowdore',postTown:'Newtownards'}),'carrowdore');
 assert.equal(townForAddress('12, Unclear, Newtownards, BT23 4AA'),null);
 assert.equal(townForAddress('12 Example Road, Comber BT23 5AA'),'comber');
});
test('one round and day retains every distinct local town, and shows sparse towns separately',()=>{
 const s=makeRoundState(asOf,4,today,'town');
 const places=['Comber','Newtownards','Millisle'];
 for(let i=0;i<places.length;i++)for(let n=1;n<=3;n++){
  const t=places[i];seed(s,i*3+n,'BT23 4AA',id(1),{date:'2026-12-07',location:{addressDescription:'12 Synthetic Road, '+t+(t==='Newtownards'?'':', Newtownards')+', County Down, BT23 4AA'}},[]);
 }
 seed(s,10,'BT23 4AA',id(1),{date:'2026-12-07',location:{addressDescription:'12 Synthetic Road, Carrowdore, Newtownards, BT23 4AA'}},[]);
 const p=finishRoundAnalysis(s,groups);
 assert.deepEqual(p.rules.map(r=>r.town),['comber','millisle','newtownards']);
 assert.ok(p.rules.every(r=>r.week===1&&r.day===0&&r.groupId===id(1)&&r.evidence===3));
 assert.equal(p.reviewAreasTotal,1);assert.deepEqual(p.reviewAreas,[{town:'carrowdore',week:1,day:0,reason:'low_evidence',candidates:[{label:'Round 01',evidence:1}]}]);
 const schedule=policy(p);
 for(const t of places)assert.equal(calculateSchedule(schedule,'2027-01-04',groups,{today,town:t,postcode:'BT23 4AA'}).jobGroup,id(1));
 assert.equal(calculateSchedule(schedule,'2027-01-04',groups,{today,town:'Carrowdore',postcode:'BT23 4AA'}).reason,'no_detected_area_round');
 assert.deepEqual(publicSettings(normaliseSettings({...defaultSettings,schedule})).townOptions,['Comber','Millisle','Newtownards']);
 assert.ok(!JSON.stringify(p).includes('Synthetic Road'));
});
test('legacy town allocations remain readable but require a fresh detection',()=>{
 const s=makeRoundState(asOf,4,today,'town');
 for(let n=1;n<=3;n++)seed(s,n,'BT23 4AA',id(1),{date:'2026-12-07',location:{town:'Comber'}},[]);
 const p=finishRoundAnalysis(s,groups),old=normaliseSchedule({...policy(p),detectorVersion:4});
 assert.equal(old.detectorVersion,4);assert.equal(old.rounds[0].town,'comber');
 assert.throws(()=>assertCurrentBackupSchedule(old,today),/older version/);
});
