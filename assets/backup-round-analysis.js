// Extract only coarse UK postcode sectors and schedule evidence from a .sqg
// backup. All customer/job identities exist only in the isolated local worker.
import {ukBookingToday} from './booking-date.js';
export const MAX_BACKUP_RULES=300,MAX_BACKUP_AGE_DAYS=28,MIN_EVIDENCE=3;
const DAY=86400000,UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=v=>typeof v==='string'&&UUID.test(v)?v.toLowerCase():null;
export function validDate(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T12:00:00Z'))&&new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v;}
const ms=d=>Date.parse(d+'T12:00:00Z'),iso=n=>new Date(n).toISOString().slice(0,10);
const weekday=d=>(new Date(ms(d)).getUTCDay()+6)%7;
export const mondayOf=d=>{if(!validDate(d))throw Error('Invalid backup date.');return iso(ms(d)-weekday(d)*DAY);};
export const slotFor=(d,anchor,cycle)=>({week:((Math.round((ms(mondayOf(d))-ms(anchor))/(7*DAY))%cycle+cycle)%cycle)+1,day:weekday(d)});
export function postcodeSector(value){
 // Exactly one UK postcode in text. Never retain the full postcode or address.
 const matches=[...String(value||'').toUpperCase().matchAll(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/g)];
 const unique=[...new Set(matches.map(m=>m[1]+' '+m[2]))];
 return unique.length===1?unique[0].slice(0,-2):null;
}
export function backupFresh(asOf,today=ukBookingToday()){
 return validDate(asOf)&&validDate(today)&&ms(asOf)<=ms(today)&&(ms(today)-ms(asOf))/DAY<=MAX_BACKUP_AGE_DAYS;
}
function groupId(job){return id(typeof job.jobGroup==='string'?job.jobGroup:job.jobGroup?._id||job.jobGroup?.id);}
function sectorFor(row){
 const a=row.address;
 const explicit=typeof a==='object'&&a?postcodeSector(a.postcode||a.postCode||''):null;
 const address=postcodeSector(typeof a==='string'?a:a?.addressDescription||a?.text||'');
 return explicit&&address&&explicit!==address?null:explicit||address||postcodeSector(row.postcode||'');
}
export function makeRoundState(asOf,cycleWeeks,today=ukBookingToday()){
 if(!backupFresh(asOf,today))throw Error('Choose a Squeegee backup from the past 28 days.');
 if(!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Choose a valid rota cycle.');
 return {asOf,cycleWeeks,anchorMonday:mondayOf(asOf),customers:new Set(),jobs:new Map(),occurrences:new Map(),conflictingJobs:new Set(),records:0,activeCustomers:0,missingPostcodes:0,unsupportedJobs:0};
}
export function acceptRoundRecord(s,row){
 if(!row||typeof row!=='object')throw Error('Invalid backup record.');
 s.records++;
 if(s.records>2500000)throw Error('Backup contains too many records.');
 if(row._deleted)return;
 if(row.resourceType==='customers'){
  if(row.state!=='active')return;
  const customer=id(row._id);
  if(!customer||s.customers.has(customer))throw Error('Duplicate or invalid active customer record.');
  s.customers.add(customer);s.activeCustomers++;
  const sector=sectorFor(row);
  if(!sector)s.missingPostcodes++;
  if(!row.jobs||typeof row.jobs!=='object'||Array.isArray(row.jobs)){s.unsupportedJobs++;return;}
  for(const [key,j] of Object.entries(row.jobs)){
   if(!j||j._deleted||j.isQuote||(j.state!=null&&j.state!=='active'))continue;
   const job=id(j._id),group=groupId(j),interval=j.frequencyInterval;
   // Confirmed .sqg enum: frequencyType 2 represents weeks.
   // Only weekly intervals that divide or are multiples of the chosen cycle
   // are meaningful evidence of a fixed repeating weekly rota.
   if(!sector||!job||id(key)!==job||id(j.customerId)!==customer||!group||j.frequencyType!==2||!Number.isInteger(interval)||interval<1||interval>8||(s.cycleWeeks%interval!==0&&interval%s.cycleWeeks!==0)){s.unsupportedJobs++;continue;}
   if(s.jobs.has(job)){s.conflictingJobs.add(job);continue;}
   s.jobs.set(job,{customer,sector,group,interval});
  }
  return;
 }
 if(row.resourceType!=='joboccurrences')return;
 if(row.status!==1&&row.status!==2)return;
 const job=id(row.jobId||row.job?._id||row.job?.id),customer=id(row.customerId);
 const date=typeof row.isoDueDate==='string'?row.isoDueDate.slice(0,10):'';
 // Use scheduled due date rather than completion date (which may be shifted).
 if(!job||!customer||!validDate(date)||date>s.asOf||ms(s.asOf)-ms(date)>84*DAY)return;
 if(typeof row._id!=='string'||row._id.toLowerCase()!==job+date)return;
 const previous=s.occurrences.get(job)||new Map();
 // Bound memory: only 12 weeks of dated evidence, not all historic visits.
 if(previous.has(date)&&previous.get(date)!==customer){s.conflictingJobs.add(job);return;}
 previous.set(date,customer);s.occurrences.set(job,previous);
}
export function finishRoundAnalysis(s,groups){
 if(!s.records||!s.activeCustomers)throw Error('No active Squeegee customer records were found.');
 const known=new Map(groups.filter(g=>id(g.id)).map(g=>[g.id.toLowerCase(),String(g.description||'').slice(0,100)]));
 const cells=new Map();let matchedJobs=0,unknownGroups=0,unreliableJobs=0;
 for(const [job,j] of s.jobs){
  if(!known.has(j.group)){unknownGroups++;continue;}
  if(s.conflictingJobs.has(job)){unreliableJobs++;continue;}
  const dates=[...(s.occurrences.get(job)||new Map())].filter(([,customer])=>customer===j.customer).map(([date])=>date).sort();
  if(!dates.length){unreliableJobs++;continue;}
  const recent=dates.at(-1);
  // Recent scheduled visits only. At least one cycle and a week of allowance.
  if(ms(s.asOf)-ms(recent)>(j.interval*7+7)*DAY){unreliableJobs++;continue;}
  const phase=slotFor(recent,s.anchorMonday,s.cycleWeeks);
  // Ignore holiday moves/isolated odd dates only when there is enough other
  // consistent evidence. Single recent dates can contribute to a cell, but
  // multiple distinct customers are required before that cell is suggested.
  const consistent=dates.filter(d=>(ms(recent)-ms(d))%(j.interval*7*DAY)===0);
  if(consistent.length/dates.length<0.75){unreliableJobs++;continue;}
  matchedJobs++;
  const stride=j.interval;
  let week=phase.week;const seen=new Set();
  while(!seen.has(week)){
   seen.add(week);
   const key=j.sector+'|'+week+'|'+phase.day;
   if(!cells.has(key))cells.set(key,{sector:j.sector,week,day:phase.day,groups:new Map()});
   const cell=cells.get(key);
   if(!cell.groups.has(j.group))cell.groups.set(j.group,new Set());
   cell.groups.get(j.group).add(j.customer);
   week=(week-1+stride)%s.cycleWeeks+1;
  }
 }
 const rules=[];let ambiguous=0,lowEvidence=0;
 for(const cell of cells.values()){
  // Even a minority second group is a conflict, not a majority-vote guess.
  if(cell.groups.size!==1){ambiguous++;continue;}
  const [[group,customers]]=cell.groups;
  if(customers.size<MIN_EVIDENCE){lowEvidence++;continue;}
  rules.push({sector:cell.sector,week:cell.week,day:cell.day,groupId:group,label:known.get(group),evidence:customers.size});
 }
 rules.sort((a,b)=>a.sector.localeCompare(b.sector)||a.week-b.week||a.day-b.day||a.groupId.localeCompare(b.groupId));
 if(rules.length>MAX_BACKUP_RULES)throw Error('More than 300 reliable area/day rules were found. This version needs a smaller coverage configuration.');
 return {asOf:s.asOf,cycleWeeks:s.cycleWeeks,anchorMonday:s.anchorMonday,rules,summary:{activeCustomers:s.activeCustomers,missingPostcodes:s.missingPostcodes,eligibleJobs:s.jobs.size,matchedJobs,unknownGroups,unreliableJobs,unsupportedJobs:s.unsupportedJobs,ambiguous,lowEvidence}};
}
