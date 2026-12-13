import { emptyDateBounds,ukBookingToday,validateNextEmptyDate } from './booking-date.js';
import {postcodeSector,backupFresh,mondayOf,slotFor,MAX_BACKUP_RULES,MIN_EVIDENCE,validDate,BACKUP_DETECTOR_VERSION,backupEvidenceWindowStart,townKey,areaRuleKey,townLabel} from './backup-round-analysis.js?v=local-towns-v5';
export const WEEKDAYS=Object.freeze(['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']);
const DAY=86400000, UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dateMs=value=>{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Enter a valid date.');
 const d=new Date(value+'T12:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)throw Error('Enter a valid date.');
 return d.getTime();
};
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const dayIndex=ms=>(new Date(ms).getUTCDay()+6)%7;
const monday=ms=>ms-dayIndex(ms)*DAY;
export function normaliseSchedule(input){
 if(input==null||input.mode==='manual')return {mode:'manual'};
 if(typeof input!=='object'||!['rounds','backup'].includes(input.mode))throw Error('Choose a scheduling method.');
 const cycleWeeks=input.cycleWeeks,delayDays=input.delayDays;
 if(!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Choose a cycle of 1–8 weeks.');
 if(!Number.isInteger(delayDays)||delayDays<0||delayDays>6)throw Error('Choose 0–6 days after bin collection.');
 const collectionCycleWeeks=input.collectionCycleWeeks??0;
 if(!Number.isInteger(collectionCycleWeeks)||collectionCycleWeeks<0||collectionCycleWeeks>8)throw Error('Choose a bin collection cycle of 1–8 weeks, or use the next reported collection only.');
 const backup=input.mode==='backup';
 const areaMode=backup?(input.areaMode??'postcode'):null;
 if(backup&&!['postcode','town'].includes(areaMode))throw Error('Choose postcode or town matching.');
 const anchorMonday=cycleWeeks===1&&!backup?null:input.anchorMonday;
 if((cycleWeeks>1||backup)&&dayIndex(dateMs(anchorMonday))!==0)throw Error('The first day of week 1 must be a Monday.');
 if(!Array.isArray(input.rounds)||input.rounds.length<1||input.rounds.length>(backup?MAX_BACKUP_RULES:cycleWeeks*7))throw Error('Assign at least one cleaning day to a Squeegee round.');
 const seen=new Set();
 const rounds=input.rounds.map(r=>{
  if(!r||!Number.isInteger(r.week)||r.week<1||r.week>cycleWeeks||!Number.isInteger(r.day)||r.day<0||r.day>6||!UUID.test(r.groupId||''))throw Error('Choose a valid Squeegee round for each cleaning day.');
  const sector=backup&&areaMode==='postcode'&&typeof r.sector==='string'&&/^[A-Z]{1,2}\d[A-Z\d]? \d$/.test(r.sector)?r.sector:null;
  const town=backup&&areaMode==='town'?townKey(r.town):null;
  if(backup&&(!(sector||town)||areaMode==='town'&&r.sector!=null||areaMode==='postcode'&&r.town!=null||!Number.isSafeInteger(r.evidence)||r.evidence<MIN_EVIDENCE||r.evidence>1000000))throw Error('Invalid detected area rule.');
  const key=(sector||town||'')+':'+r.week+':'+r.day;
  if(seen.has(key))throw Error('Only one round per area and cleaning day is supported.');
  seen.add(key);
  return {week:r.week,day:r.day,groupId:r.groupId.toLowerCase(),label:typeof r.label==='string'?r.label.trim().slice(0,100):'',...(backup?{...(town?{town}:{sector}),evidence:r.evidence}:{})};
 }).sort((a,b)=>a.week-b.week||a.day-b.day);
 const raw=input.blockedDates??[];
 if(!Array.isArray(raw)||raw.length>100)throw Error('Enter up to 100 unavailable cleaning dates.');
 const blockedDates=[...new Set(raw.map(d=>iso(dateMs(d))))].sort();
 if(backup&&(!validDate(input.backupAsOf)||mondayOf(input.backupAsOf)!==anchorMonday))throw Error('Invalid backup date or rota anchor.');
 return {mode:input.mode,cycleWeeks,delayDays,...(collectionCycleWeeks?{collectionCycleWeeks}:{}),anchorMonday,allowSameDay:input.allowSameDay===true,rounds,blockedDates,...(backup?{backupAsOf:input.backupAsOf,...([2,3,4,BACKUP_DETECTOR_VERSION].includes(input.detectorVersion)?{detectorVersion:input.detectorVersion}:{}),...(input.detectorVersion===BACKUP_DETECTOR_VERSION||input.areaMode!=null?{areaMode}:{})}:{})};
}
// Old rules remain readable, but cannot be saved as a new approved rota.
export const BACKUP_REANALYSIS_MESSAGE='These backup rules were detected by an older version. Reopen Scheduling, detect rounds again, then press Approve and save rounds.';
export function assertCurrentBackupSchedule(schedule,today=ukBookingToday()){
 if(schedule?.mode!=='backup')return;
 if(schedule.detectorVersion!==BACKUP_DETECTOR_VERSION)throw Error(BACKUP_REANALYSIS_MESSAGE);
 if(!backupFresh(schedule.backupAsOf,today))throw Error('Choose a fresh Squeegee backup from the last 28 days before saving rounds.');
}
export function validateBackupProposal(proposal,cycleWeeks,today=ukBookingToday(),areaMode='postcode'){
 if(proposal?.detectorVersion!==BACKUP_DETECTOR_VERSION)throw Error('The backup reader is outdated. Refresh the dashboard and detect rounds again.');
 if(proposal.areaMode!==areaMode||proposal.cycleWeeks!==cycleWeeks||!backupFresh(proposal.asOf,today)||
    proposal.windowStart!==backupEvidenceWindowStart(proposal.asOf,cycleWeeks)||
    proposal.anchorMonday!==mondayOf(proposal.asOf)||!Array.isArray(proposal.rules))throw Error('The detected evidence period does not match your configured rota. Detect rounds again.');
 return proposal;
}
function backupComparable(input){
 const s=normaliseSchedule(input);
 if(s.mode!=='backup')return null;
 return JSON.stringify({...s,areaMode:s.areaMode??'postcode',rounds:s.rounds.map(({label,...r})=>r).sort((a,b)=>areaRuleKey(a).localeCompare(areaRuleKey(b))||a.week-b.week||a.day-b.day||a.groupId.localeCompare(b.groupId))});
}
export function backupSaveMatches(requested,saved){
 try{return requested?.mode==='backup'&&backupComparable(requested)===backupComparable(saved);}
 catch{return false;}
}
// Expose only explicitly approved town labels, not round IDs, date
// patterns, evidence counts or addresses.
export function approvedTownOptions(schedule){
 try{
  const s=normaliseSchedule(schedule);
  return s.mode==='backup'&&s.areaMode==='town'?[...new Set(s.rounds.map(r=>townLabel(r.town)))].filter(Boolean).sort((a,b)=>a.localeCompare(b)):[];
 }catch{return [];}
}
export function bindCurrentRounds(schedule,groups){
 const s=normaliseSchedule(schedule);
 if(s.mode==='manual')return s;
 const byId=new Map(groups.map(g=>[g.id.toLowerCase(),g.description]));
 return {...s,rounds:s.rounds.map(r=>{
  if(!byId.has(r.groupId))throw Error('A selected round is no longer in this Squeegee account. Reload the rounds.');
  return {...r,label:byId.get(r.groupId)};
 })};
}
// Plans are not independent verification of Squeegee appointment creation.
export function calculateSchedule(schedule,nextEmptyDate,groups,{today=ukBookingToday(),postcode,sector,town,acceptCandidate}={}){
 const s=normaliseSchedule(schedule);
 const held=reason=>({verified:false,reason});
 if(s.mode==='manual')return held('schedule_not_configured');
 if(s.mode==='backup'&&s.detectorVersion!==BACKUP_DETECTOR_VERSION)return held('backup_reanalysis_required');
 if(s.mode==='backup'&&!backupFresh(s.backupAsOf,today))return held('backup_stale');
 const townMode=s.mode==='backup'&&s.areaMode==='town';
 const area=s.mode==='backup'?(townMode?townKey(town):postcode!=null?postcodeSector(postcode):typeof sector==='string'&&/^[A-Z]{1,2}\d[A-Z\d]? \d$/.test(sector)?sector:null):null;
 if(s.mode==='backup'&&!area)return held(townMode?'town_not_matched':'postcode_not_matched');
 const collection=dateMs(validateNextEmptyDate(nextEmptyDate,today));
 const last=dateMs(emptyDateBounds(today).max);
 const interval=(s.collectionCycleWeeks||0)*7*DAY;
 // With no declared collection cycle, preserve the exact reported-date
 // behavior. Otherwise only check subsequent actual collection weekdays,
 // never arbitrary rota days when the bin might be full.
 const missing=s.mode==='backup'?'no_detected_area_round':'no_round_for_cleaning_day';
 let firstHeld=null;
 for(let emptying=collection;emptying+s.delayDays*DAY<=last;emptying+=interval||last-collection+DAY){
  const date=emptying+s.delayDays*DAY,cleaningDate=iso(date);
  let reason=null;
  if(cleaningDate===today&&!s.allowSameDay)reason='same_day_booking_review';
  else if(s.blockedDates.includes(cleaningDate))reason='unavailable_cleaning_date';
  else if(s.cycleWeeks>1&&monday(date)<dateMs(s.anchorMonday))reason='before_cycle_start';
  if(reason){firstHeld??=reason;continue;}
  const week=s.mode==='backup'?slotFor(cleaningDate,s.anchorMonday,s.cycleWeeks).week:s.cycleWeeks===1?1:((Math.round((monday(date)-dateMs(s.anchorMonday))/(7*DAY))%s.cycleWeeks)+1);
  const round=s.rounds.find(r=>r.week===week&&r.day===dayIndex(date)&&(s.mode!=='backup'||areaRuleKey(r)===area));
  if(!round)continue;
  const current=groups?.find(g=>g.id.toLowerCase()===round.groupId);
  if(!current)return held('round_not_verified_in_account');
  const candidate={verified:false,date:cleaningDate,jobGroup:round.groupId,groupLabel:current.description,week,...(area?(townMode?{town:area}:{sector:area}):{}),...(emptying!==collection?{matchedEmptyDate:iso(emptying)}:{}),reason:'proposed_schedule_only'};
  if(acceptCandidate&&!acceptCandidate(candidate)){
   if(!interval)return {...candidate,reason:'recurrence_round_conflict'};
   firstHeld??='recurrence_round_conflict';continue;
  }
  return candidate;
 }
 if(collection+s.delayDays*DAY>last)return held('outside_booking_window');
 return held(firstHeld||(interval?'no_matching_collection_round':missing));
}
export const SCHEDULE_REASONS=Object.freeze({
 backup_reanalysis_required:'Reanalyse your backup using the improved round-cycle detector',backup_stale:'Refresh the Squeegee backup (older than 28 days)',postcode_not_matched:'Enter a valid UK postcode',town_not_matched:'Choose a town covered by this business',no_matching_collection_round:'No suitable cleaning round matches the bin collection cycle within the next 90 days — review required',no_detected_area_round:'No unambiguous round detected for this area and date — review required',
 schedule_not_configured:'Scheduling rules not set up',outside_booking_window:'Cleaning date outside the booking window',
 same_day_booking_review:'Same-day bookings are not enabled',unavailable_cleaning_date:'Cleaning date is blocked',
 before_cycle_start:'Date is before the configured rota',no_round_for_cleaning_day:'No round mapped for that cleaning day',
 round_not_verified_in_account:'Round could not be verified in Squeegee',recurrence_round_conflict:'The repeat frequency does not fit this round cycle',cadence_not_verified:'This frequency has not yet been verified for automatic scheduling',proposed_schedule_only:'Proposed only — not a confirmed appointment'
});
