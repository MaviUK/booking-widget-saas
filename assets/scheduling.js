import { emptyDateBounds,ukBookingToday,validateNextEmptyDate } from './booking-date.js';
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
 if(typeof input!=='object'||input.mode!=='rounds')throw Error('Choose a scheduling method.');
 const cycleWeeks=input.cycleWeeks,delayDays=input.delayDays;
 if(!Number.isInteger(cycleWeeks)||cycleWeeks<1||cycleWeeks>8)throw Error('Choose a cycle of 1–8 weeks.');
 if(!Number.isInteger(delayDays)||delayDays<0||delayDays>6)throw Error('Choose 0–6 days after bin collection.');
 const anchorMonday=cycleWeeks===1?null:input.anchorMonday;
 if(cycleWeeks>1&&dayIndex(dateMs(anchorMonday))!==0)throw Error('The first day of week 1 must be a Monday.');
 if(!Array.isArray(input.rounds)||input.rounds.length<1||input.rounds.length>cycleWeeks*7)throw Error('Assign at least one cleaning day to a Squeegee round.');
 const seen=new Set();
 const rounds=input.rounds.map(r=>{
  if(!r||!Number.isInteger(r.week)||r.week<1||r.week>cycleWeeks||!Number.isInteger(r.day)||r.day<0||r.day>6||!UUID.test(r.groupId||''))throw Error('Choose a valid Squeegee round for each cleaning day.');
  const key=r.week+':'+r.day;
  if(seen.has(key))throw Error('Only one round per cleaning day is supported.');
  seen.add(key);
  return {week:r.week,day:r.day,groupId:r.groupId.toLowerCase(),label:typeof r.label==='string'?r.label.trim().slice(0,100):''};
 }).sort((a,b)=>a.week-b.week||a.day-b.day);
 const raw=input.blockedDates??[];
 if(!Array.isArray(raw)||raw.length>100)throw Error('Enter up to 100 unavailable cleaning dates.');
 const blockedDates=[...new Set(raw.map(d=>iso(dateMs(d))))].sort();
 return {mode:'rounds',cycleWeeks,delayDays,anchorMonday,allowSameDay:input.allowSameDay===true,rounds,blockedDates};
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
export function calculateSchedule(schedule,nextEmptyDate,groups,{today=ukBookingToday()}={}){
 const s=normaliseSchedule(schedule);
 const held=reason=>({verified:false,reason});
 if(s.mode!=='rounds')return held('schedule_not_configured');
 const collection=dateMs(validateNextEmptyDate(nextEmptyDate,today));
 const date=collection+s.delayDays*DAY,cleaningDate=iso(date);
 if(cleaningDate>emptyDateBounds(today).max)return held('outside_booking_window');
 if(cleaningDate===today&&!s.allowSameDay)return held('same_day_booking_review');
 if(s.blockedDates.includes(cleaningDate))return held('unavailable_cleaning_date');
 if(s.cycleWeeks>1&&monday(date)<dateMs(s.anchorMonday))return held('before_cycle_start');
 const week=s.cycleWeeks===1?1:((Math.round((monday(date)-dateMs(s.anchorMonday))/(7*DAY))%s.cycleWeeks)+1);
 const round=s.rounds.find(r=>r.week===week&&r.day===dayIndex(date));
 if(!round)return held('no_round_for_cleaning_day');
 const current=groups?.find(g=>g.id.toLowerCase()===round.groupId);
 if(!current)return held('round_not_verified_in_account');
 return {verified:false,date:cleaningDate,jobGroup:round.groupId,groupLabel:current.description,week,reason:'proposed_schedule_only'};
}
export const SCHEDULE_REASONS=Object.freeze({
 schedule_not_configured:'Scheduling rules not set up',outside_booking_window:'Cleaning date outside the booking window',
 same_day_booking_review:'Same-day bookings are not enabled',unavailable_cleaning_date:'Cleaning date is blocked',
 before_cycle_start:'Date is before the configured rota',no_round_for_cleaning_day:'No round mapped for that cleaning day',
 round_not_verified_in_account:'Round could not be verified in Squeegee',recurrence_round_conflict:'The repeat frequency does not fit this round cycle',cadence_not_verified:'This frequency has not yet been verified for automatic scheduling',proposed_schedule_only:'Proposed only — not a confirmed appointment'
});
