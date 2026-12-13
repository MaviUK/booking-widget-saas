import { propertyKey, classifyCustomerMatch } from './customer-match.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = 'https://api02.sqgee.com/api/v3/public/customers/';

const unknown = (reason) => ({ status: 'unknown', reason });

/**
 * Only requests an already-matched customer's details (GET).
 * Never returns the raw customer, job records, service IDs or any PII.
 * A no-duplicate result applies to the EXACT mapped Squeegee service UUID;
 * it is not approval to create a job or evidence that different service UUIDs
 * (e.g., one-off vs regular for the same bin) do not overlap.
 */
export async function previewExistingJobs(apiKey, customerId, lookup, mappedServiceId, request = fetch) {
  if (!UUID.test(customerId || '') || !UUID.test(mappedServiceId || '')) {
    return unknown('invalid_customer_or_service_id');
  }
  let upstream;
  try {
    upstream = await request(BASE + customerId, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + apiKey.trim(), Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(7000)
    });
  } catch { return unknown('customer_lookup_unavailable'); }
  if (upstream.status === 401 || upstream.status === 403) return unknown('missing_view_customer_permission');
  if (!upstream.ok) return unknown('customer_lookup_unavailable');
  let payload;
  try { payload = await upstream.json(); } catch { return unknown('customer_lookup_invalid_response'); }
  const row = payload?.data;
  if (payload?.success !== true || !row || typeof row !== 'object') {
    return unknown('customer_lookup_invalid_response');
  }
  if (row._id !== customerId) return unknown('customer_id_mismatch');
  const address = row.address;
  const saved = propertyKey(address, null);
  const requested = propertyKey(lookup.addressLine, lookup.postcode);
  if (!saved || saved !== requested) return unknown('customer_address_changed');
  // Recheck customer status immediately before inspecting job services.
  if (row.status && !['active', 'enabled'].includes(String(row.status).toLowerCase())) {
    return unknown('customer_status_changed');
  }
  if(classifyCustomerMatch(lookup,[row]).status!=='matched')return unknown('customer_identity_changed');
  if (!Array.isArray(row.jobs)) return unknown('jobs_not_included');
  if (row.jobs.length > 500) return unknown('job_list_too_large');

  let jobCount = 0;
  for (const job of row.jobs) {
    if (!job || !Array.isArray(job.services)) return unknown('unreadable_job_services');
    jobCount++;
    for (const entry of job.services) {
      const id = typeof entry === 'string' ? entry
        : entry && typeof entry === 'object' && !Array.isArray(entry)
          ? entry._id ?? entry.id : null;
      if (entry && typeof entry === 'object' && entry._id && entry.id && entry._id !== entry.id) {
        return unknown('ambiguous_job_service_id');
      }
      if (typeof id !== 'string' || !UUID.test(id)) {
        return unknown('unreadable_job_services');
      }
      if (id.toLowerCase() === mappedServiceId.toLowerCase()) {
        return { status: 'duplicate', reason: 'same_squeegee_service_exists' };
      }
    }
  }
  return {
    status: 'no_exact_duplicate',
    reason: 'mapped_service_not_in_existing_jobs',
    jobsInspected: jobCount
  };
}
