/**
 * Pure, side-effect-free booking preview. Prices, cadence and service mappings
 * come from the owner's persisted business settings, NEVER from browser input.
 *
 * Nothing here authorises writes to Squeegee or substitutes for an independently
 * verified cleaning schedule, job-group mapping and an atomic booking claim.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only return known, PII-free diagnostic codes from matching. Never expose
// identifiers, contact details or untrusted upstream reason text.
const SAFE_MATCH_REASONS = new Set([
  'property_and_name', 'multiple_customers_at_property',
  'same_property_different_name', 'identity_conflict',
  'possible_existing_identity', 'incomplete_customer_record',
  'unrecognised_customer_status', 'inactive_existing_customer',
  'complete_scan_no_match', 'invalid_property',
  'scan_time_limit', 'scan_page_limit',
  'squeegee_temporarily_unavailable', 'squeegee_rate_limited',
  'squeegee_unavailable', 'unexpected_response',
  'unexpected_page_shape', 'missing_pagination_token',
  'pagination_token_changed', 'unexpected_empty_page',
  'too_many_candidates', 'malformed_customer_records'
]);
const SAFE_JOB_REASONS = new Set([
  'same_squeegee_service_exists', 'mapped_service_not_in_existing_jobs',
  'invalid_customer_or_service_id', 'customer_lookup_unavailable',
  'missing_view_customer_permission', 'customer_lookup_invalid_response',
  'customer_id_mismatch', 'customer_address_changed',
  'customer_status_changed', 'jobs_not_included', 'job_list_too_large',
  'unreadable_job_services', 'ambiguous_job_service_id',
  'ambiguous_matched_customer'
]);

function safeReason(value, allowed) {
  return typeof value === 'string' && allowed.has(value) ? value : 'unknown_reason';
}


export function ukToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const x = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return x.year + '-' + x.month + '-' + x.day;
}

export function validateTestDate(date, today = ukToday()) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Select a valid initial cleaning date.');
  }
  const a = new Date(date + 'T12:00:00Z');
  if (!Number.isFinite(a.getTime()) || a.toISOString().slice(0, 10) !== date) {
    throw new Error('Enter a real calendar date.');
  }
  const days = (Date.parse(date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000;
  if (!Number.isInteger(days) || days < 0 || days > 90) {
    throw new Error('Choose a date from today through the next 90 days.');
  }
  return date;
}

export function dryRunSummary({ service, scheduledDate, match, subscriptionActive = false }) {
  if (!service || !UUID.test(service.squeegeeServiceId || '') ||
      !Number.isSafeInteger(service.pricePence) || service.pricePence < 0) {
    throw new Error('The selected service needs a verified Squeegee mapping and price.');
  }
  const cadenceMap = {
    one_off: { frequencyType: 'adhoc', frequencyInterval: null },
    weekly: { frequencyType: 'weeks', frequencyInterval: 1 },
    four_weekly: { frequencyType: 'weeks', frequencyInterval: 4 }
  };
  const cadence = cadenceMap[service.cadence];
  if (!cadence) throw new Error('Unsupported booking frequency.');
  const date = validateTestDate(scheduledDate);
  const found = match?.status === 'matched';
  const exactCheck = match?.jobCheck?.status;
  const warnings = [];
  if (!found) warnings.push('customer_match_not_confirmed');
  if (found && exactCheck === 'duplicate') warnings.push('existing_service_duplicate');
  else if (found && exactCheck !== 'no_exact_duplicate') warnings.push('existing_jobs_unverified');
  if (exactCheck === 'no_exact_duplicate') warnings.push('other_service_variants_not_checked');
  warnings.push('date_and_round_not_independently_verified');
  warnings.push('no_atomic_booking_reservation');
  if (!subscriptionActive) warnings.push('subscription_not_active');
  warnings.push('squeegee_booking_writes_disabled');
  return {
    simulationOnly: true,
    status: found && exactCheck === 'no_exact_duplicate' ? 'review_required' : 'held',
    service: {
      name: service.name,
      pricePence: service.pricePence,
      cadence: service.cadence,
      firstAppointmentDate: date,
      frequencyType: cadence.frequencyType,
      frequencyInterval: cadence.frequencyInterval
    },
    match: {
      status: match?.status || 'needs_review',
      reason: safeReason(match?.reason, SAFE_MATCH_REASONS),
      pagesScanned: Number.isInteger(match?.pagesScanned) ? match.pagesScanned : 0,
      jobCheck: exactCheck || 'not_checked',
      jobReason: exactCheck
        ? safeReason(match?.jobCheck?.reason, SAFE_JOB_REASONS)
        : 'not_checked',
      jobsInspected: Number.isInteger(match?.jobCheck?.jobsInspected)
        ? match.jobCheck.jobsInspected : null
    },
    warnings,
    approvedToWrite: false
  };
}
