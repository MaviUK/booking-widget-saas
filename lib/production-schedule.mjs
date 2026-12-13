import { calculateSchedule,normaliseSchedule,bindCurrentRounds } from '../assets/scheduling.js';
import {backupFresh,BACKUP_DETECTOR_VERSION} from '../assets/backup-round-analysis.js';
import { readFrequency } from '../assets/frequency.js';

// A platform release decision, never writable by a business or browser.
// Set only in a later reviewed release after the dedicated Squeegee test run
// confirms one-off, 4-week recurrence, duplicate bins and differing dates.
// Business owners do NOT have to repeat the platform integration tests.
export const VERIFIED_SCHEDULE_CONTRACT = null;
export const TESTED_SCHEDULE_BASIS = 'tested_squeegee_api_contract';
const cadenceKey=s=>s.frequencyType==='adhoc'?'adhoc':s.frequencyType+':'+s.frequencyInterval;
export function supportsCadence(service,contract=VERIFIED_SCHEDULE_CONTRACT){
 if(contract?.verified!==true||!Array.isArray(contract.cadences))return false;
 try{return contract.cadences.includes(cadenceKey(readFrequency(service)));}catch{return false;}
}
export function scheduleCompatibility(settings,contract=VERIFIED_SCHEDULE_CONTRACT){
 try{
  const schedule=normaliseSchedule(settings?.schedule);
  return (schedule.mode==='rounds'||schedule.mode==='backup'&&schedule.detectorVersion===BACKUP_DETECTOR_VERSION&&backupFresh(schedule.backupAsOf))&&Array.isArray(settings.services)&&settings.services.length>0&&
   settings.services.every(s=>supportsCadence(s,contract));
 }catch{return false;}
}
export function recurrenceFitsRound(schedule,proposed,service){
 const cadence=readFrequency(service);
 if(cadence.frequencyType==='adhoc')return true;
 // The job has one fixed Squeegee group. It must remain valid on every
 // reachable week of the configured rotation, not just the first visit.
 const weeks=cadence.frequencyType==='weeks'?cadence.frequencyInterval:
   cadence.frequencyType==='days'&&cadence.frequencyInterval%7===0?cadence.frequencyInterval/7:null;
 if(!Number.isInteger(weeks)||weeks<1)return false;
 const day=(new Date(proposed.date+'T12:00:00Z').getUTCDay()+6)%7;
 let week=proposed.week;
 const seen=new Set();
 while(!seen.has(week)){
  seen.add(week);
  if(!schedule.rounds.some(r=>r.week===week&&r.day===day&&r.groupId===proposed.jobGroup&&(schedule.mode!=='backup'||(schedule.areaMode==='town'?r.town===proposed.town:r.sector===proposed.sector))))return false;
  week=(week-1+weeks)%schedule.cycleWeeks+1;
 }
 return true;
}
export function createScheduleResolver(settings,groups,{contract=VERIFIED_SCHEDULE_CONTRACT,allowWritePlan=false,today}={}){
 const schedule=normaliseSchedule(settings?.schedule);
 return ({service,nextEmptyDate,booking})=>{
  const p=calculateSchedule(schedule,nextEmptyDate,groups,{...(today?{today}:{}),postcode:booking?.postcode,sector:booking?.sector,town:booking?.town,acceptCandidate:p=>recurrenceFitsRound(schedule,p,service)});
  if(!p.date)return p;
  if(p.reason==='recurrence_round_conflict'||!recurrenceFitsRound(schedule,p,service))return {...p,verified:false,reason:'recurrence_round_conflict'};
  if(!allowWritePlan)return {...p,verified:false};
  if(!supportsCadence(service,contract))return {...p,verified:false,reason:'cadence_not_verified'};
  return {...p,verified:true,scheduleBasis:TESTED_SCHEDULE_BASIS};
 };
}
export function validateActivationMappings(settings,services,groups,contract=VERIFIED_SCHEDULE_CONTRACT){
 if(!scheduleCompatibility(settings,contract))throw Error('Scheduling rules or service frequencies are not ready for live booking.');
 const current=new Set(services.map(s=>String(s.id).toLowerCase()));
 if(settings.services.some(s=>!current.has(String(s.squeegeeServiceId||'').toLowerCase())))throw Error('Reload your Squeegee service mappings.');
 bindCurrentRounds(settings.schedule,groups);
 return true;
}
