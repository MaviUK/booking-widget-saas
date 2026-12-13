import {normaliseSchedule,approvedTownOptions} from '../assets/scheduling.js';
import {townKey} from '../assets/backup-round-analysis.js';
import {MAX_BOOKING_LINES} from '../assets/booking-cart.js';
import {ukBookingToday,validateNextEmptyDate} from '../assets/booking-date.js';
import {createScheduleResolver} from './production-schedule.mjs';
export function estimateCleaningDates(settings,input,{today=ukBookingToday()}={}){
 if(!input||!Array.isArray(input.items)||!input.items.length||input.items.length>MAX_BOOKING_LINES)throw Error('Choose a valid set of bins.');
 const schedule=normaliseSchedule(settings?.schedule),services=new Map((settings?.services||[]).map(s=>[s.id,s]));
 const townMode=schedule.mode==='backup'&&schedule.areaMode==='town';
 const area=townMode?townKey(input.town):null;
 const sector=schedule.mode==='backup'&&!townMode&&typeof input.sector==='string'&&/^[A-Z]{1,2}\d[A-Z\d]? \d$/.test(input.sector)?input.sector:null;
 const allowedTown=!townMode||approvedTownOptions(schedule).map(townKey).includes(area);
 const groups=(schedule.rounds||[]).map(r=>({id:r.groupId,description:r.label}));
 const resolve=createScheduleResolver(settings,groups,{today});
 return {estimatedOnly:true,items:input.items.map(item=>{
  if(typeof item?.serviceId!=='string'||!services.has(item.serviceId))throw Error('Choose an available service.');
  const nextEmptyDate=validateNextEmptyDate(item.nextEmptyDate,today);
  const key={serviceId:item.serviceId,nextEmptyDate};
  if(!allowedTown)return {...key,date:null,reason:'town_not_matched'};
  const p=resolve({service:services.get(item.serviceId),nextEmptyDate,booking:{town:area,sector}});
  // The current Squeegee catalogue and customer match are independently
  // checked on booking submission; these are saved-rota estimates only.
  return {...key,date:p.reason==='proposed_schedule_only'?p.date:null,reason:p.reason,...(p.reason==='proposed_schedule_only'&&p.matchedEmptyDate?{matchedEmptyDate:p.matchedEmptyDate}:{})};
 })};
}
