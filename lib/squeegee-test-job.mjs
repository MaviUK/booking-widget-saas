/**
 * Explicit owner-approved Squeegee test job.
 * One post only, zero price, ad-hoc, deliberately UNSCHEDULED.
 * Never reuse this function for customer-facing bookings.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = 'https://api02.sqgee.com/api/v3/public/customers/';

export function buildUnscheduledTestJob(serviceId, attemptId) {
  if (!UUID.test(serviceId || '') || !UUID.test(attemptId || '')) throw new Error('Invalid test IDs');
  return {
    frequencyType: 'adhoc',
    services: [serviceId],
    price: 0,
    // No date or firstAppointment.initialDate or jobGroup: never enters a round.
    tags: [],
    firstAppointment: { tags: [] },
    notes: 'BOOKINGFORMSQUEEGEE API TEST ' + attemptId +
      ' - ZERO PRICE - DO NOT SCHEDULE, VISIT, CLEAN, INVOICE OR CHARGE. OWNER MUST REVIEW AND DELETE TEST JOB MANUALLY.'
  };
}

export async function postSingleTestJob(apiKey, customerId, job, request = fetch) {
  if (!UUID.test(customerId || '') || !apiKey || !job ||
      job.frequencyType !== 'adhoc' || job.price !== 0 ||
      job.date !== undefined || job.jobGroup !== undefined ||
      job.firstAppointment?.initialDate !== undefined ||
      job.services?.length !== 1 || !UUID.test(job.services[0] || '') ||
      !String(job.notes).includes('DO NOT SCHEDULE')) {
    throw new Error('Unsafe test job rejected');
  }
  // Exactly one POST. On timeout, 429, 5xx or any other uncertain outcome,
  // NEVER auto-repeat. The ledger must remain locked.
  const upstream = await request(BASE + customerId + '/jobs', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    redirect: 'error', cache: 'no-store',
    body: JSON.stringify(job),
    signal: AbortSignal.timeout(15000)
  });
  if (!upstream.ok) throw new Error('Squeegee job POST did not confirm success');
  const payload = await upstream.json();
  if (payload?.success !== true) throw new Error('Squeegee job response did not confirm success');
  return true;
}

export async function verifyPostedTestJob(apiKey, customerId, serviceId, request = fetch) {
  if (!UUID.test(customerId || '') || !UUID.test(serviceId || '')) return null;
  const upstream = await request(BASE + customerId, {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
    redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(7000)
  });
  if (!upstream.ok) return null;
  const payload = await upstream.json();
  const row = payload?.data;
  if (payload?.success !== true || row?._id !== customerId ||
      !Array.isArray(row.jobs) || row.jobs.length !== 1) return null;
  const job = row.jobs[0];
  if (!UUID.test(job?._id || '') || !Array.isArray(job.services) ||
      job.services.length !== 1 || job.price === undefined ||
      Number(job.price) !== 0) return null;
  const actualService = job.services[0];
  const id = typeof actualService === 'string' ? actualService :
    actualService?._id ?? actualService?.id;
  if (typeof id !== 'string' || id.toLowerCase() !== serviceId.toLowerCase()) return null;
  return job._id;
}
