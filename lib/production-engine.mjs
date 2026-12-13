import { TESTED_SCHEDULE_BASIS } from './production-schedule.mjs';
import { createHash } from 'node:crypto';
import { readFrequency } from '../assets/frequency.js';
import { normaliseBookingRequest } from './core.mjs';
import { parseLookup, propertyKey } from './customer-match.mjs';
import { validateTestDate } from './booking-dry-run.mjs';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => Object.assign(new Error(code), {code});
const requireId = id => { if (!UUID.test(id || '')) throw fail('invalid_external_id'); return id.toLowerCase(); };

export function identityFor(booking) {
  const lookup = parseLookup(booking);
  const property = propertyKey(lookup.addressLine, lookup.postcode);
  let phone = lookup.phone.replace(/[^\d+]/g,'');
  if (phone.startsWith('+44')) phone = '0'+phone.slice(3);
  else if (phone.startsWith('0044')) phone = '0'+phone.slice(4);
  return {lookup, property:hash(property), identities:[
    ...(lookup.email ? [hash(['email',lookup.email.toLowerCase()])] : []),
    ...(phone ? [hash(['phone',phone])] : [])
  ]};
}

// The server-owned resolver can propose a schedule; verification is separate.
// Emptying date is an input, never itself proof of a cleaning date.
export async function planProductionBooking(raw, settings, catalogue, resolveSchedule, options = {}) {
  const booking = normaliseBookingRequest(raw, settings, options);
  const identity = identityFor(booking);
  const currentIds = new Set(catalogue.map(s=>String(s.id).toLowerCase()));
  const jobs = [];
  for (const item of booking.items) {
    const service = settings.services.find(s=>s.id===item.serviceId);
    const serviceId = requireId(service?.squeegeeServiceId);
    if (!currentIds.has(serviceId)) throw fail('stale_service_mapping');
    const cadence = readFrequency(service);
    const proposed = typeof resolveSchedule === 'function'
      ? await resolveSchedule({booking,service,nextEmptyDate:item.nextEmptyDate}) : null;
    let date = null, group = null;
    if (proposed?.verified === true) {
      date = validateTestDate(proposed.date);
      if (date < item.nextEmptyDate) throw fail('clean_before_emptying');
      if (proposed.jobGroup != null) group = requireId(proposed.jobGroup);
      else if (proposed.noGroupVerified !== true) throw fail('job_group_unverified');
    }
    // The public API documents dayOfMonth, not the designer's "months".
    // Hold monthly until Stage 5 explicitly verifies this account's semantics.
    const monthlyVerified = cadence.frequencyType !== 'months' || proposed?.monthlyDayOfMonthVerified === true;
    const frequencyType = cadence.frequencyType === 'months' ? 'dayOfMonth' : cadence.frequencyType;
    for (let i=0;i<item.quantity;i++) jobs.push({
      ordinal:jobs.length+1, serviceId, websiteServiceId:service.id, name:service.name,
      group:service.group || null, size:service.subgroup || null,
      pricePence:item.unitPricePence, frequencyType, frequencyInterval:cadence.frequencyInterval,
      nextEmptyDate:item.nextEmptyDate, firstCleaningDate:date, jobGroup:group,
      ...(proposed&&proposed.verified!==true?{proposedCleaningDate:proposed.date||null,proposedRound:proposed.groupLabel||null,scheduleReason:proposed.reason||'schedule_not_configured'}:{}),
      ...(date&&proposed?.scheduleBasis===TESTED_SCHEDULE_BASIS?{scheduleBasis:TESTED_SCHEDULE_BASIS}:{}),
      ready:!!date && monthlyVerified
    });
  }
  // Ignore ordering, browser refs, spelling and contact changes for duplicate
  // protection. Same property + mapped service/date multiset is one booking.
  const selections=jobs.map(j=>JSON.stringify([j.serviceId,j.nextEmptyDate])).sort();
  return {booking,identity,jobs,fingerprint:hash([identity.property,selections]),
    ready:jobs.every(j=>j.ready)};
}

export function customerPayload(booking, reference) {
  const {lookup}=identityFor(booking);
  const address=lookup.addressLine + (lookup.addressLine.toUpperCase().replace(/\s/g,'').includes(lookup.postcode.replace(/\s/g,''))?'':', '+lookup.postcode);
  if (lookup.customerName.length<3 || lookup.customerName.length>52 || address.length>100) throw fail('customer_fields_outside_api_limits');
  return {name:lookup.customerName,address:{text:address},reference,
    ...(lookup.email?{email:lookup.email}:{}),...(lookup.phone?{phone:lookup.phone}:{}),
    ...(booking.notes?{notes:booking.notes}:{})};
}
export function jobPayload(job, reference) {
  if (!job.ready || !job.firstCleaningDate) throw fail('schedule_unverified');
  return {services:[requireId(job.serviceId)],price:job.pricePence/100,
    frequencyType:job.frequencyType,
    ...(job.frequencyInterval==null?{}:{frequencyInterval:job.frequencyInterval}),
    date:job.firstCleaningDate,firstAppointment:{tags:[],initialDate:job.firstCleaningDate},
    ...(job.jobGroup?{jobGroup:requireId(job.jobGroup)}:{}),tags:[],
    notes:'BookingKit '+reference+' / bin '+job.ordinal+' / '+job.name+' / emptying '+job.nextEmptyDate};
}

// Dependencies are server-only. Reserve and each attempted transition must be
// durable before an external write. No uncertain write is ever retried.
export async function executeProductionBooking({plan,clientRef,ledger,api,mayWrite}) {
  if (!UUID.test(clientRef || '') || !plan.ready || !(await mayWrite())) return {status:'held',reason:'production_or_schedule_unverified'};
  const claim=await ledger.reserve(plan,clientRef);
  if (claim.kind!=='reserved') return {status:claim.kind,reference:claim.id||null,state:claim.state||null};
  const reference=requireId(claim.id);
  let customerState='pending', customerId=null, written=0, attemptedJob=null, reason='booking_held', requestedSchedule=false;
  try {
    const match=await api.match(plan.identity.lookup);
    if (match.status==='matched') {
      customerId=requireId(match.customerId);
      const current=await api.getCustomer(customerId);
      if (!api.matchesCustomer(current,plan.identity.lookup)) throw fail('customer_conflict');
      // An existing job with an identical service may be an accidental repeat.
      // Identical bins IN THIS booking are allowed because only this baseline
      // is inspected for overlap; subsequent jobs use per-write new-ID checks.
      const before=api.baseline(current);
      if (before.some(j=>j.services.some(s=>plan.jobs.some(p=>p.serviceId===s)))) throw fail('existing_service_review');
      await ledger.customer(reference,'pending','matched',{external_customer_id:customerId});
      customerState='matched';
    } else if (match.status==='not_found') {
      const payload=customerPayload(plan.booking,reference);
      if (!(await mayWrite())) throw fail('production_disabled');
      await ledger.customer(reference,'pending','attempted');
      customerState='attempted';
      const id=await api.createCustomer(payload);
      customerId=requireId(id);
      const current=await api.getCustomer(customerId);
      if (!api.matchesCreatedCustomer(current,plan.identity.lookup) || api.baseline(current).length) throw fail('customer_uncertain');
      await ledger.customer(reference,'attempted','created',{external_customer_id:customerId});
      customerState='created';
    } else throw fail(match.status==='reactivation_required'?'inactive_customer':'customer_match_review');
    for (const job of plan.jobs) {
      const before=await api.getCustomer(customerId);
      if (!(customerState==='created'?api.matchesCreatedCustomer(before,plan.identity.lookup):api.matchesCustomer(before,plan.identity.lookup))) throw fail('customer_conflict');
      const baseline=api.baseline(before);
      const payload=jobPayload(job,reference);
      if (!(await mayWrite())) throw fail('production_disabled');
      await ledger.job(reference,job.ordinal,'pending','attempted');
      attemptedJob=job.ordinal;
      const write=await api.createJob(customerId,payload);
      const observed=await api.verifyJob(customerId,job,baseline,write);
      const acceptedSchedule=job.scheduleBasis===TESTED_SCHEDULE_BASIS&&observed?.scheduleAccepted===true;
      if (!observed?.jobId || (observed.scheduleVerified!==true&&!acceptedSchedule)) {
        if (observed?.jobId) await ledger.job(reference,job.ordinal,'attempted','uncertain',{
          external_job_id:requireId(observed.jobId),failure_code:'schedule_readback_unverified'});
        throw fail('job_uncertain');
      }
      // 'verified' means job existence/service/price/group were read back.
      // A tested contract can prove schedule submission, not each actual date.
      if(observed.scheduleVerified!==true)requestedSchedule=true;
      await ledger.job(reference,job.ordinal,'attempted','verified',{external_job_id:requireId(observed.jobId)});
      attemptedJob=null; written++;
    }
    await ledger.finish(reference,'confirmed',null);
    return {status:'confirmed',reference,verifiedJobs:written,scheduleStatus:requestedSchedule?'requested':'verified'};
  } catch (error) {
    reason=error?.code || 'booking_held';
    // Only fixed reason codes go to storage; no raw upstream errors.
    if (customerState==='attempted') {
      reason='customer_uncertain';
      try {await ledger.customer(reference,'attempted','uncertain',customerId?{external_customer_id:customerId}:{});} catch {}
    } else if (customerState==='pending') {
      try {await ledger.customer(reference,'pending','held');} catch {}
    }
    if (attemptedJob!==null) {
      reason='job_uncertain';
      try {await ledger.job(reference,attemptedJob,'attempted','uncertain',{failure_code:'write_or_readback_uncertain'});} catch {}
    }
    const safe=new Set(['customer_uncertain','job_uncertain','inactive_customer','customer_match_review','customer_conflict','existing_service_review','production_disabled','customer_fields_outside_api_limits','booking_held']);
    if (!safe.has(reason)) reason='booking_held';
    if (written && reason!=='job_uncertain') reason='partial_success';
    try {
      await ledger.holdPending(reference,reason);
      await ledger.finish(reference,'failed',reason);
    } catch {
      // An interrupted ledger stays processing and blocks any new write.
      return {status:'review',reference,reason:'ledger_uncertain',verifiedJobs:written};
    }
    return {status:'review',reference,reason,verifiedJobs:written};
  }
}
