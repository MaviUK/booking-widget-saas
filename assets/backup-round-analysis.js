// Extract only coarse UK postcode sectors or reviewed town names and schedule evidence from a .sqg
// backup. All customer/job identities exist only in the isolated local worker.
import {ukBookingToday} from './booking-date.js';
export const MAX_BACKUP_RULES=300,MAX_BACKUP_AGE_DAYS=28,MIN_EVIDENCE=3;
export const BACKUP_DETECTOR_VERSION=5,MIN_ROUND_SHARE=0.75;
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
// Native .sqg customer jobs contain a rounds array (one round object).
// Some exports or API-shaped jobs instead contain jobGroup/jobGroupId.
function groupReference(job){
 if(job.rounds!=null&&(!Array.isArray(job.rounds)||job.rounds.length>1))return {group:null,conflict:true};
 const raw=[job.jobGroup,job.jobGroupId,...(job.rounds||[])].filter(v=>v!=null&&v!=='');
 if(job.rounds?.length===1&&!job.rounds[0])return {group:null,conflict:true};
 const ids=raw.map(v=>id(typeof v==='string'?v:v?._id||v?.id));
 const valid=[...new Set(ids.filter(Boolean))];
 return {group:valid.length===1&&ids.every(Boolean)?valid[0]:null,conflict:valid.length>1||valid.length===1&&!ids.every(Boolean)};
}
function sectorFor(row){
 const a=row.address;
 const explicit=typeof a==='object'&&a?postcodeSector(a.postcode||a.postCode||''):null;
 const address=postcodeSector(typeof a==='string'?a:a?.addressDescription||a?.text||'');
 return explicit&&address&&explicit!==address?null:explicit||address||postcodeSector(row.postcode||'');
}
// UK administrative suffixes are not a town. Keep the parser deliberately
// conservative; free-text addresses without a clearly separated locality
// are held. No raw address, coordinates or house/street name is returned.
const ADMIN=/^(?:county\b.*|co\.?\s+.*|(?:.*\s)?(?:borough|council|district|city council|county council)|united kingdom|uk|great britain|england|scotland|wales|northern ireland|ireland|ards and north down|antrim and newtownabbey|armagh city banbridge and craigavon|causeway coast and glens|derry city and strabane|fermanagh and omagh|lisburn and castlereagh|mid and east antrim|mid ulster|newry mourne and down)$/i;
const STREET_SUFFIX=/\b(?:road|rd|street|st|avenue|ave|lane|ln|drive|dr|crescent|close|court|gardens|grove|way|place|terrace|park|square|view|mews|walk|heights|rise|house|cottage|flat|apartment|unit|estate|business park)$/i;
export function townKey(value){
 if(typeof value!=='string')return null;
 const t=value.normalize('NFC').replace(/[’‘]/g,"'").trim().replace(/\s+/g,' ');
 if(t.length<2||t.length>60||!(/^[\p{L}][\p{L}\p{M} '\-]*$/u.test(t))||ADMIN.test(t)||STREET_SUFFIX.test(t))return null;
 return t.toLocaleLowerCase('en-GB');
}
export function townLabel(value){
 const t=townKey(value);
 return t?t.replace(/(^|[ \-'])\p{L}/gu,x=>x.toLocaleUpperCase('en-GB')):'';
}
export function townForAddress(address){
 if(address&&typeof address==='object'){
  for(const k of ['village','locality','town','city','postTown','postalTown']){
   const t=townKey(address[k]);if(t)return t;
  }
 }
 const text=typeof address==='string'?address:address?.addressDescription||address?.text||'';
 if(typeof text!=='string'||!/[,\n]/.test(text))return null;
 // Drop the postcode and any country suffix; remove recognised county/
 // council components. Require an identifiable preceding street component.
 const before=text.replace(/\b(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b[\s\S]*$/i,'');
 const parts=before.split(/[,\n]/).map(p=>p.trim()).filter(Boolean);
 while(parts.length&&ADMIN.test(parts.at(-1)))parts.pop();
 // A UK service address may contain both the actual village/town and
 // a larger postal town, e.g. "12 Sample Road, Comber, Newtownards".
 // The first clearly separated locality AFTER the street is the service
 // area; using the last component collapses nearby towns into one.
 // Do not guess when a house number is the only identifiable street cue.
 let street=-1;
 for(let i=0;i<parts.length;i++){
  const p=parts[i];
  if(/\d/.test(p)&&/\p{L}/u.test(p)||STREET_SUFFIX.test(p))street=i;
 }
 if(street<0||street>=parts.length-1)return null;
 const localities=parts.slice(street+1).filter(p=>!ADMIN.test(p));
 return localities.length?townKey(localities[0]):null;
}
export function areaRuleKey(rule){return rule?.town??rule?.sector??'';}
export function backupEvidenceWindowStart(asOf,cycleWeeks){
 if(!validDate(asOf)||!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Invalid backup evidence window.');
 return iso(ms(asOf)-(cycleWeeks*7-1)*DAY);
}
export function makeRoundState(asOf,cycleWeeks,today=ukBookingToday(),areaMode='postcode'){
 if(!backupFresh(asOf,today))throw Error('Choose a Squeegee backup from the past 28 days.');
 if(!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Choose a valid rota cycle.');
 if(!['postcode','town'].includes(areaMode))throw Error('Choose postcode or town matching.');
 return {asOf,cycleWeeks,areaMode,anchorMonday:mondayOf(asOf),windowStart:backupEvidenceWindowStart(asOf,cycleWeeks),olderOccurrences:0,customers:new Set(),jobs:new Map(),occurrences:new Map(),conflictingJobs:new Set(),records:0,activeCustomers:0,missingPostcodes:0,missingTowns:0,missingAreaJobs:0,unsupportedJobs:0,activeJobs:0,weeklyJobs:0,missingGroupJobs:0,invalidIdentityJobs:0,missingSectorJobs:0,recentOccurrences:0,occurrenceIdentityRejected:0,liveResolved:0,liveConflicts:0};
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
  const sector=sectorFor(row),town=townForAddress(row.address);
  if(!sector)s.missingPostcodes++;
  if(!town)s.missingTowns++;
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
   // The job's service location wins over a separate billing address.
   const location=j.location,hasLocation=typeof location==='string'?!!location.trim():!!location&&(!!location.addressDescription||!!location.text||!!location.postcode||!!location.postCode||!!location.town||!!location.city||!!location.postTown||!!location.postalTown||!!location.locality||!!location.village);
   const jobSector=hasLocation?sectorFor({address:location}):sector;
   const jobTown=hasLocation?townForAddress(location):town;
   const area=s.areaMode==='town'?jobTown:jobSector;
   if(!jobSector)s.missingSectorJobs++;
   if(!area)s.missingAreaJobs++;
   if(s.jobs.has(job)||reference.conflict){s.conflictingJobs.add(job);continue;}
   if(!group)s.missingGroupJobs++;
   // A native date-only field is the current weekly recurrence anchor.
   // Old anchors remain valid: the weekly interval determines future phase.
   // Do not silently trust inconsistent configured weekdays.
   const date=validDate(j.date)?j.date:null;
   const day=j.frequencyDayOfWeek;
   const weekdayMatches=date&&(day==null||day===weekday(date)+1||day===0&&weekday(date)===6);
   s.jobs.set(job,{customer,area,group,interval,date,configurationConflict:!!date&&!weekdayMatches});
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
// Current recurring job definitions are authoritative. History is used
// only where the recurring date is absent. One distinct customer per vote;
// conflicting groups/areas are held rather than inferred from labels.
export function finishRoundAnalysis(s,groups){
 if(!s.records||!s.activeCustomers)throw Error('No active Squeegee customer records were found.');
 const known=new Map(groups.filter(g=>id(g.id)).map(g=>[g.id.toLowerCase(),String(g.description||'').slice(0,100)]));
 const roundEvidence=new Map(),cells=new Map(),uncertainCells=new Map(),roundPatterns=[];
 let matchedJobs=0,unknownGroups=0,unreliableJobs=0,unresolvedGroups=0,noDates=0;
 let uncertainRounds=0,ignoredExceptionVisits=0,outsideCycleJobs=0,ambiguousJobPatterns=0;
 let configuredJobs=0,historyFallbackJobs=0,configurationConflicts=0,ignoredHistoricalVisits=0;
 for(const [job,j] of s.jobs){
  if(s.conflictingJobs.has(job)){unreliableJobs++;continue;}
  if(!j.group){unresolvedGroups++;continue;}
  if(!known.has(j.group)){unknownGroups++;continue;}
  const history=[...(s.occurrences.get(job)||new Map())].filter(([,customer])=>customer===j.customer).map(([date])=>date).sort();
  const configured=!!j.date;
  if(configured){configuredJobs++;ignoredHistoricalVisits+=history.length;}
  else if(history.length)historyFallbackJobs++;
  const dates=configured?[j.date]:history;
  if(!dates.length){noDates++;unreliableJobs++;continue;}
  // A valid current job date is not constrained to the historical window:
  // it may be the original anchor or the next scheduled clean.
  const recentEnough=date=>configured?validDate(date)&&ms(date)<=ms(s.asOf)+j.interval*7*DAY:date>=s.windowStart&&date<=s.asOf&&ms(s.asOf)-ms(date)<=(j.interval*7+7)*DAY;
  const patterns=new Map();
  for(const date of dates){
   const p=recurringPattern(date,j.interval,s.anchorMonday,s.cycleWeeks);
   if(!patterns.has(p.key))patterns.set(p.key,{...p,dates:[]});
   patterns.get(p.key).dates.push(date);
  }
  const ranked=[...patterns.values()].sort((a,b)=>b.dates.length-a.dates.length||a.key.localeCompare(b.key));
  const first=ranked[0],usable=!j.configurationConflict&&recentEnough(dates.at(-1));
  const preferred=usable&&first.dates.length>dates.length/2&&recentEnough(first.dates.at(-1))?first.key:null;
  if(j.configurationConflict)configurationConflicts++;
  if(!preferred)ambiguousJobPatterns++;
  if(!roundEvidence.has(j.group))roundEvidence.set(j.group,{jobs:[],customers:new Set(),primaryCustomers:new Set(),primaryVotes:new Map(),fallbackVotes:new Map(),patterns:new Map()});
  const e=roundEvidence.get(j.group);
  e.customers.add(j.customer);
  if(configured){
   e.primaryCustomers.add(j.customer);
   addToSet(e.primaryVotes,j.customer,preferred||'conflict');
  }else if(preferred)addToSet(e.fallbackVotes,j.customer,preferred);
  for(const p of patterns.values())e.patterns.set(p.key,{key:p.key,day:p.day,weeks:p.weeks});
  e.jobs.push({job:j,patterns,recentEnough,configured,usable});
 }
 for(const [group,e] of roundEvidence){
  const primaryOnly=e.primaryCustomers.size>=MIN_EVIDENCE;
  const support=new Map();
  for(const customer of e.customers){
   const votes=e.primaryCustomers.has(customer)?e.primaryVotes.get(customer):primaryOnly?null:e.fallbackVotes.get(customer);
   if(votes?.size!==1)continue;
   const key=[...votes][0];if(key==='conflict')continue;
   support.set(key,(support.get(key)||0)+1);
  }
  const ranked=[...support].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const [key,votes]=ranked[0]||[null,0];
  const total=primaryOnly?e.primaryCustomers.size:e.customers.size,share=total?votes/total:0;
  // Sparse current evidence can be supplemented only by aligned fallback
  // votes. Historical visits must never overrule even a small current anchor.
  const sparsePrimaryAgrees=primaryOnly||[...e.primaryVotes.values()].every(v=>v.size===1&&v.has(key));
  const normal=key&&votes>=MIN_EVIDENCE&&share>=MIN_ROUND_SHARE&&sparsePrimaryAgrees&&(!ranked[1]||ranked[1][1]<votes)?e.patterns.get(key):null;
  const info={groupId:group,label:known.get(group),status:normal?'detected':'review',customers:total,support:votes,share:Math.round(share*100),source:primaryOnly?'current_jobs':e.primaryCustomers.size?'current_and_history':'recent_history',exceptionVisits:0};
  if(!normal){
   uncertainRounds++;unreliableJobs+=e.jobs.length;
   for(const {job:j,patterns,recentEnough} of e.jobs){
    if(!j.area)continue;
    for(const p of patterns.values()){
     if(!recentEnough(p.dates.at(-1)))continue;
     for(const week of p.weeks){
      const cellKey=j.area+'|'+week+'|'+p.day;
      if(!uncertainCells.has(cellKey))uncertainCells.set(cellKey,{area:j.area,week,day:p.day,groups:new Map()});
      addToSet(uncertainCells.get(cellKey).groups,group,j.customer);
     }
    }
   }
   roundPatterns.push(info);continue;
  }
  info.weeks=normal.weeks;info.day=normal.day;
  for(const {job:j,patterns,recentEnough,configured,usable} of e.jobs){
   const aligned=patterns.get(normal.key);
   const exceptions=configured?0:[...patterns.values()].filter(p=>p.key!==normal.key).reduce((n,p)=>n+p.dates.length,0);
   ignoredExceptionVisits+=exceptions;info.exceptionVisits+=exceptions;
   if(!usable||!aligned||!recentEnough(aligned.dates.at(-1))){
    outsideCycleJobs++;unreliableJobs++;continue;
   }
   matchedJobs++;
   if(!j.area)continue;
   for(const week of normal.weeks){
    const cellKey=j.area+'|'+week+'|'+normal.day;
    if(!cells.has(cellKey))cells.set(cellKey,{area:j.area,week,day:normal.day,groups:new Map()});
    addToSet(cells.get(cellKey).groups,group,j.customer);
   }
  }
  roundPatterns.push(info);
 }
 const rules=[],reviewAreas=[];let ambiguous=0,lowEvidence=0;
 const areaField=s.areaMode==='town'?'town':'sector';
 function hold(cell,reason,other){
  const candidates=new Map();
  for(const source of [cell,other]){
   if(!source)continue;
   for(const [group,customers] of source.groups)for(const customer of customers)addToSet(candidates,group,customer);
  }
  reviewAreas.push({[areaField]:cell.area,week:cell.week,day:cell.day,reason,candidates:[...candidates].map(([group,customers])=>({label:known.get(group),evidence:customers.size})).sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}))});
 }
 for(const [cellKey,cell] of cells){
  if(cell.groups.size!==1||uncertainCells.has(cellKey)){
   ambiguous++;hold(cell,'conflicting_rounds',uncertainCells.get(cellKey));continue;
  }
  const [[group,customers]]=cell.groups;
  if(customers.size<MIN_EVIDENCE){lowEvidence++;hold(cell,'low_evidence');continue;}
  rules.push({[areaField]:cell.area,week:cell.week,day:cell.day,groupId:group,label:known.get(group),evidence:customers.size});
 }
 for(const [key,cell] of uncertainCells)if(!cells.has(key))hold(cell,'uncertain_round');
 const byArea=(a,b)=>areaRuleKey(a).localeCompare(areaRuleKey(b))||a.week-b.week||a.day-b.day;
 rules.sort((a,b)=>byArea(a,b)||a.groupId.localeCompare(b.groupId));
 reviewAreas.sort((a,b)=>a.week-b.week||a.day-b.day||areaRuleKey(a).localeCompare(areaRuleKey(b)));
 roundPatterns.sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true})||a.groupId.localeCompare(b.groupId));
 if(rules.length>MAX_BACKUP_RULES)throw Error('More than 300 reliable area/day rules were found. This version needs a smaller coverage configuration.');
 return {detectorVersion:BACKUP_DETECTOR_VERSION,areaMode:s.areaMode,asOf:s.asOf,windowStart:s.windowStart,cycleWeeks:s.cycleWeeks,anchorMonday:s.anchorMonday,rules,roundPatterns,reviewAreas:reviewAreas.slice(0,MAX_BACKUP_RULES),reviewAreasTotal:reviewAreas.length,summary:{activeCustomers:s.activeCustomers,missingPostcodes:s.missingPostcodes,missingTowns:s.missingTowns,missingAreaJobs:s.missingAreaJobs,eligibleJobs:s.jobs.size,matchedJobs,unknownGroups,unreliableJobs,unsupportedJobs:s.unsupportedJobs,activeJobs:s.activeJobs,weeklyJobs:s.weeklyJobs,missingGroupJobs:s.missingGroupJobs,invalidIdentityJobs:s.invalidIdentityJobs,missingSectorJobs:s.missingSectorJobs,recentOccurrences:s.recentOccurrences,olderOccurrences:s.olderOccurrences,occurrenceIdentityRejected:s.occurrenceIdentityRejected,liveResolved:s.liveResolved,liveConflicts:s.liveConflicts,unresolvedGroups,noDates,ambiguous,lowEvidence,normalRounds:roundPatterns.length-uncertainRounds,uncertainRounds,uncertainAreaSlots:uncertainCells.size,ignoredExceptionVisits,outsideCycleJobs,ambiguousJobPatterns,configuredJobs,historyFallbackJobs,configurationConflicts,ignoredHistoricalVisits}};
}
