// Extract only coarse UK postcode sectors and schedule evidence from a .sqg
// backup. All customer/job identities exist only in the isolated local worker.
import {ukBookingToday} from './booking-date.js';
export const MAX_BACKUP_RULES=300,MAX_BACKUP_AGE_DAYS=28,MIN_EVIDENCE=3;
export const BACKUP_DETECTOR_VERSION=3,MIN_ROUND_SHARE=0.75;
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
function groupReference(job){
 const raw=[job.jobGroup,job.jobGroupId].filter(v=>v!=null&&v!=='');
 const ids=raw.map(v=>id(typeof v==='string'?v:v?._id||v?.id));
 const valid=[...new Set(ids.filter(Boolean))];
 return {group:valid.length===1&&ids.every(Boolean)?valid[0]:null,conflict:valid.length>1};
}
function sectorFor(row){
 const a=row.address;
 const explicit=typeof a==='object'&&a?postcodeSector(a.postcode||a.postCode||''):null;
 const address=postcodeSector(typeof a==='string'?a:a?.addressDescription||a?.text||'');
 return explicit&&address&&explicit!==address?null:explicit||address||postcodeSector(row.postcode||'');
}
export function backupEvidenceWindowStart(asOf,cycleWeeks){
 if(!validDate(asOf)||!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Invalid backup evidence window.');
 return iso(ms(asOf)-(cycleWeeks*7-1)*DAY);
}
export function makeRoundState(asOf,cycleWeeks,today=ukBookingToday()){
 if(!backupFresh(asOf,today))throw Error('Choose a Squeegee backup from the past 28 days.');
 if(!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Choose a valid rota cycle.');
 return {asOf,cycleWeeks,anchorMonday:mondayOf(asOf),windowStart:backupEvidenceWindowStart(asOf,cycleWeeks),olderOccurrences:0,customers:new Set(),jobs:new Map(),occurrences:new Map(),conflictingJobs:new Set(),records:0,activeCustomers:0,missingPostcodes:0,unsupportedJobs:0,activeJobs:0,weeklyJobs:0,missingGroupJobs:0,invalidIdentityJobs:0,missingSectorJobs:0,recentOccurrences:0,occurrenceIdentityRejected:0,liveResolved:0,liveConflicts:0};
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
   s.activeJobs++;
   const job=id(j._id),reference=groupReference(j),group=reference.group,interval=j.frequencyInterval;
   // Confirmed .sqg enum: frequencyType 2 represents weeks.
   // Only weekly intervals that divide or are multiples of the chosen cycle
   // are meaningful evidence of a fixed repeating weekly rota.
   if(j.frequencyType!==2||!Number.isInteger(interval)||interval<1||interval>8||(s.cycleWeeks%interval!==0&&interval%s.cycleWeeks!==0)){s.unsupportedJobs++;continue;}
   s.weeklyJobs++;
   if(!job||id(key)!==job||id(j.customerId)!==customer){s.invalidIdentityJobs++;s.unsupportedJobs++;continue;}
   if(!sector)s.missingSectorJobs++; // Still valuable for learning the group-wide rota.
   if(s.jobs.has(job)||reference.conflict){s.conflictingJobs.add(job);continue;}
   if(!group)s.missingGroupJobs++;
   s.jobs.set(job,{customer,sector,group,interval});
  }
  return;
 }
 if(row.resourceType!=='joboccurrences')return;
 if(row.status!==1&&row.status!==2)return;
 const jobIds=[row.jobId,row.job?._id,row.job?.id].filter(v=>v!=null&&v!=='').map(id);
 const job=jobIds.length&&jobIds.every(v=>v&&v===jobIds[0])?jobIds[0]:null,customer=id(row.customerId);
 const date=typeof row.isoDueDate==='string'?row.isoDueDate.slice(0,10):'';
 // Use scheduled due date rather than completion date (which may be shifted).
 if(!job||!customer||!validDate(date)||date>s.asOf)return;
 // Exactly one configured rota cycle, including the backup date. Older
 // dates never vote for the current rota, even when they agree with it.
 if(date<s.windowStart){s.olderOccurrences++;return;}
 // Older backups use a standalone occurrence UUID.
 if(typeof row._id!=='string'||(!id(row._id)&&row._id.toLowerCase()!==job+date)){s.occurrenceIdentityRejected++;return;}
 s.recentOccurrences++;
 const previous=s.occurrences.get(job)||new Map();
 // Bound memory: only one rota cycle of dated evidence.
 if(previous.has(date)&&previous.get(date)!==customer){s.conflictingJobs.add(job);return;}
 previous.set(date,customer);s.occurrences.set(job,previous);
}
// Exact customer/job identity only. Contradictory assignments are held.
export function reconcileLiveGroups(s,assignments){
 const live=new Map(),conflicts=new Set();
 for(const a of assignments){
  const job=id(a?.jobId),customer=id(a?.customerId),group=id(a?.groupId);
  if(!job||!customer||!group)continue;
  const prev=live.get(job);
  if(prev&&(prev.customer!==customer||prev.group!==group))conflicts.add(job);
  else live.set(job,{customer,group});
 }
 for(const [job,j] of s.jobs){
  const a=live.get(job);
  if(conflicts.has(job)||a&&(a.customer!==j.customer||j.group&&a.group!==j.group)){
   s.conflictingJobs.add(job);s.liveConflicts++;continue;
  }
  if(!j.group&&a){j.group=a.group;s.liveResolved++;}
 }
}
// A phase represents the repeating cleaning slots implied by an active
// job's cadence, NOT the council's bin collection frequency. For example,
// a two-weekly job can legitimately occupy two weeks of a four-week rota.
function recurringPattern(date,interval,anchor,cycle){
 const phase=slotFor(date,anchor,cycle),weeks=new Set();
 let week=phase.week;
 while(!weeks.has(week)){weeks.add(week);week=(week-1+interval)%cycle+1;}
 const sorted=[...weeks].sort((a,b)=>a-b);
 return {key:phase.day+':'+sorted.join(','),day:phase.day,weeks:sorted};
}
function addToSet(map,key,value){
 if(!map.has(key))map.set(key,new Set());
 map.get(key).add(value);
}
// Learn the normal rota globally by Squeegee group ID, then classify areas.
// A customer with several bins contributes at most one vote to a group's
// phase. Tied/contradictory customer votes count in the denominator but
// cannot establish a pattern. No group-name or sequential-round assumption.
export function finishRoundAnalysis(s,groups){
 if(!s.records||!s.activeCustomers)throw Error('No active Squeegee customer records were found.');
 const known=new Map(groups.filter(g=>id(g.id)).map(g=>[g.id.toLowerCase(),String(g.description||'').slice(0,100)]));
 const roundEvidence=new Map(),cells=new Map(),uncertainCells=new Set(),roundPatterns=[];
 let matchedJobs=0,unknownGroups=0,unreliableJobs=0,unresolvedGroups=0,noDates=0;
 let uncertainRounds=0,ignoredExceptionVisits=0,outsideCycleJobs=0,ambiguousJobPatterns=0;
 // Stage one: collect independent recurring-phase evidence across ALL areas.
 for(const [job,j] of s.jobs){
  if(s.conflictingJobs.has(job)){unreliableJobs++;continue;}
  if(!j.group){unresolvedGroups++;continue;}
  if(!known.has(j.group)){unknownGroups++;continue;}
  const dates=[...(s.occurrences.get(job)||new Map())].filter(([,customer])=>customer===j.customer).map(([date])=>date).sort();
  if(!dates.length){noDates++;unreliableJobs++;continue;}
  const recentEnough=date=>date>=s.windowStart&&date<=s.asOf&&ms(s.asOf)-ms(date)<=(j.interval*7+7)*DAY;
  if(!recentEnough(dates.at(-1))){unreliableJobs++;continue;}
  const patterns=new Map();
  for(const date of dates){
   const p=recurringPattern(date,j.interval,s.anchorMonday,s.cycleWeeks);
   if(!patterns.has(p.key))patterns.set(p.key,{...p,dates:[]});
   patterns.get(p.key).dates.push(date);
  }
  const ranked=[...patterns.values()].sort((a,b)=>b.dates.length-a.dates.length||a.key.localeCompare(b.key));
  // Use only votes within the selected cycle. Tied job phases abstain;
  // a single visit can vote but never establishes a group on its own.
  const first=ranked[0],preferred=first.dates.length>dates.length/2&&recentEnough(first.dates.at(-1))?first.key:null;
  if(!preferred)ambiguousJobPatterns++;
  if(!roundEvidence.has(j.group))roundEvidence.set(j.group,{jobs:[],customers:new Set(),votes:new Map(),patterns:new Map()});
  const e=roundEvidence.get(j.group);
  e.customers.add(j.customer);
  if(preferred)addToSet(e.votes,j.customer,preferred);
  for(const p of patterns.values())e.patterns.set(p.key,{key:p.key,day:p.day,weeks:p.weeks});
  e.jobs.push({job:j,patterns,recentEnough});
 }
 // Stage two: establish a strong normal phase per group, then use only
 // evidence aligned with that phase for postcode-sector coverage.
 for(const [group,e] of roundEvidence){
  const support=new Map();
  for(const [,votes] of e.votes){
   if(votes.size!==1)continue;
   const key=[...votes][0];support.set(key,(support.get(key)||0)+1);
  }
  const ranked=[...support].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const [key,votes]=ranked[0]||[null,0];
  const total=e.customers.size,share=total?votes/total:0;
  const normal=key&&votes>=MIN_EVIDENCE&&share>=MIN_ROUND_SHARE&&(!ranked[1]||ranked[1][1]<votes)?e.patterns.get(key):null;
  const info={groupId:group,label:known.get(group),status:normal?'detected':'review',customers:total,support:votes,share:Math.round(share*100),exceptionVisits:0};
  if(!normal){
   uncertainRounds++;unreliableJobs+=e.jobs.length;
   // A sparse/ambiguous group might legitimately serve the same area
   // at this time. It cannot create a rule, but blocks a conflicting
   // confident group from being assigned there automatically.
   for(const {job:j,patterns,recentEnough} of e.jobs){
    if(!j.sector)continue;
    for(const p of patterns.values()){
     if(!recentEnough(p.dates.at(-1)))continue;
     for(const week of p.weeks)uncertainCells.add(j.sector+'|'+week+'|'+p.day);
    }
   }
   roundPatterns.push(info);continue;
  }
  info.weeks=normal.weeks;info.day=normal.day;
  for(const {job:j,patterns,recentEnough} of e.jobs){
   const aligned=patterns.get(normal.key);
   // Visits outside the established pattern never generate a second rule.
   // A job with only exceptions, incompatible cadence, or stale aligned
   // dates cannot prove that this postcode sector has normal service.
   const exceptions=[...patterns.values()].filter(p=>p.key!==normal.key).reduce((n,p)=>n+p.dates.length,0);
   ignoredExceptionVisits+=exceptions;info.exceptionVisits+=exceptions;
   if(!aligned||!recentEnough(aligned.dates.at(-1))){
    outsideCycleJobs++;unreliableJobs++;continue;
   }
   matchedJobs++;
   if(!j.sector)continue;
   for(const week of normal.weeks){
    const cellKey=j.sector+'|'+week+'|'+normal.day;
    if(!cells.has(cellKey))cells.set(cellKey,{sector:j.sector,week,day:normal.day,groups:new Map()});
    addToSet(cells.get(cellKey).groups,group,j.customer);
   }
  }
  roundPatterns.push(info);
 }
 const rules=[];let ambiguous=0,lowEvidence=0;
 for(const [cellKey,cell] of cells){
  if(cell.groups.size!==1||uncertainCells.has(cellKey)){ambiguous++;continue;}
  const [[group,customers]]=cell.groups;
  if(customers.size<MIN_EVIDENCE){lowEvidence++;continue;}
  rules.push({sector:cell.sector,week:cell.week,day:cell.day,groupId:group,label:known.get(group),evidence:customers.size});
 }
 rules.sort((a,b)=>a.sector.localeCompare(b.sector)||a.week-b.week||a.day-b.day||a.groupId.localeCompare(b.groupId));
 roundPatterns.sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true})||a.groupId.localeCompare(b.groupId));
 if(rules.length>MAX_BACKUP_RULES)throw Error('More than 300 reliable area/day rules were found. This version needs a smaller coverage configuration.');
 return {detectorVersion:BACKUP_DETECTOR_VERSION,asOf:s.asOf,windowStart:s.windowStart,cycleWeeks:s.cycleWeeks,anchorMonday:s.anchorMonday,rules,roundPatterns,summary:{activeCustomers:s.activeCustomers,missingPostcodes:s.missingPostcodes,eligibleJobs:s.jobs.size,matchedJobs,unknownGroups,unreliableJobs,unsupportedJobs:s.unsupportedJobs,activeJobs:s.activeJobs,weeklyJobs:s.weeklyJobs,missingGroupJobs:s.missingGroupJobs,invalidIdentityJobs:s.invalidIdentityJobs,missingSectorJobs:s.missingSectorJobs,recentOccurrences:s.recentOccurrences,olderOccurrences:s.olderOccurrences,occurrenceIdentityRejected:s.occurrenceIdentityRejected,liveResolved:s.liveResolved,liveConflicts:s.liveConflicts,unresolvedGroups,noDates,ambiguous,lowEvidence,normalRounds:roundPatterns.length-uncertainRounds,uncertainRounds,uncertainAreaSlots:uncertainCells.size,ignoredExceptionVisits,outsideCycleJobs,ambiguousJobPatterns}};
}
