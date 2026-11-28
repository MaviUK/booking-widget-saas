/**
 * Pure, side-effect-free booking preview. Prices, cadence and service mappings
 * come from the owner's persisted business settings, NEVER from browser input.
 *
 * Nothing here authorises writes to Squeegee or substitutes for an independently
 * verified cleaning schedule, job-group mapping and an atomic booking claim.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
      pagesScanned: Number.isInteger(match?.pagesScanned) ? match.pagesScanned : 0,
      jobCheck: exactCheck || 'not_checked',
      jobsInspected: Number.isInteger(match?.jobCheck?.jobsInspected)
        ? match.jobCheck.jobsInspected : null
    },
    warnings,
    approvedToWrite: false
  };
}
