import test from 'node:test';
import assert from 'node:assert/strict';
import { dryRunSummary, validateTestDate, ukToday } from '../lib/booking-dry-run.mjs';

// Keep preview fixtures relative to the current UK date; explicit boundary tests remain fixed.
const futureDate = new Date(Date.parse(ukToday()+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
const service = {
  id: 'standard-clean', name: 'Standard clean',
  pricePence: 1500, cadence: 'one_off',
  squeegeeServiceId: '11111111-1111-4111-8111-111111111111'
};
const match = {
  status: 'matched',
  pagesScanned: 19,
  jobCheck: { status: 'no_exact_duplicate', jobsInspected: 0 }
};

test('dry run keeps Squeegee writes disabled even for a matched customer with zero jobs', () => {
  const r = dryRunSummary({ service, scheduledDate: futureDate, match, subscriptionActive: true });
  assert.equal(r.simulationOnly, true);
  assert.equal(r.approvedToWrite, false);
  assert.equal(r.status, 'review_required');
  assert.equal(r.service.pricePence, 1500);
  assert.equal(r.service.frequencyType, 'adhoc');
  assert.equal(r.service.frequencyInterval, null);
  assert.equal(r.match.pagesScanned, 19);
  assert.equal(r.match.jobsInspected, 0);
  assert.ok(r.warnings.includes('other_service_variants_not_checked'));
  assert.ok(r.warnings.includes('date_and_round_not_independently_verified'));
  assert.ok(!JSON.stringify(r).includes('11111111-1111'));
});

test('four-weekly and weekly frequencies are derived only from saved service', () => {
  let r = dryRunSummary({
    service: { ...service, cadence: 'four_weekly', pricePence: 500 },
    scheduledDate: futureDate, match
  });
  assert.equal(r.service.frequencyType, 'weeks');
  assert.equal(r.service.frequencyInterval, 4);
  assert.equal(r.service.pricePence, 500);
  r = dryRunSummary({
    service: { ...service, cadence: 'weekly' }, scheduledDate: futureDate, match
  });
  assert.equal(r.service.frequencyInterval, 1);
});

test('exact duplicate always holds, never green-lights a write', () => {
  const result = dryRunSummary({
    service,
    scheduledDate: futureDate,
    match: { ...match, jobCheck: { status: 'duplicate' } },
    subscriptionActive: true
  });
  assert.equal(result.status, 'held');
  assert.ok(result.warnings.includes('existing_service_duplicate'));
  assert.equal(result.approvedToWrite, false);
});

test('unknown customer status and unreadable jobs hold for manual review', () => {
  for (const status of ['needs_review', 'not_found', 'reactivation_required']) {
    const result = dryRunSummary({
      service, scheduledDate: futureDate, match: { status, jobCheck: undefined }
    });
    assert.equal(result.status, 'held');
    assert.equal(result.approvedToWrite, false);
  }
  const badJobs = dryRunSummary({
    service, scheduledDate: futureDate,
    match: { ...match, jobCheck: { status: 'unknown' } }
  });
  assert.ok(badJobs.warnings.includes('existing_jobs_unverified'));
});

test('unpaid subscription is flagged and does not bypass the write block', () => {
  const r = dryRunSummary({ service, scheduledDate: futureDate, match });
  assert.ok(r.warnings.includes('subscription_not_active'));
  assert.ok(r.warnings.includes('squeegee_booking_writes_disabled'));
  assert.equal(r.approvedToWrite, false);
});

test('date must be real, not past, not over 90 days away', () => {
  for (const date of ['2026-02-30', '2026-11-27', '2027-05-01', 'next Tuesday', '2026-12-04T10:00Z']) {
    assert.throws(() => validateTestDate(date, '2026-11-28'));
  }
  assert.equal(validateTestDate('2026-11-28', '2026-11-28'), '2026-11-28');
  assert.equal(validateTestDate('2026-12-04', '2026-11-28'), '2026-12-04');
});

test('invalid mapped service or price is rejected before a dry-run summary', () => {
  assert.throws(() => dryRunSummary({
    service: { ...service, squeegeeServiceId: 'untrusted-id' },
    scheduledDate: futureDate, match
  }), /mapping/);
  assert.throws(() => dryRunSummary({
    service: { ...service, pricePence: -1 },
    scheduledDate: futureDate, match
  }), /price/);
});

test('UK date formatting stays in Europe/London through summer/winter switches', () => {
  assert.equal(ukToday(new Date('2026-03-29T23:30:00Z')), '2026-03-30');
  assert.equal(ukToday(new Date('2026-11-28T23:30:00Z')), '2026-11-28');
});


test('dry run includes exact whitelisted customer hold reason for a completed scan', () => {
  const r = dryRunSummary({
    service, scheduledDate: futureDate,
    match: { status: 'needs_review', reason: 'identity_conflict', pagesScanned: 19 }
  });
  assert.equal(r.status, 'held');
  assert.equal(r.match.reason, 'identity_conflict');
  assert.equal(r.match.pagesScanned, 19);
  assert.equal(r.match.jobCheck, 'not_checked');
  assert.equal(r.match.jobReason, 'not_checked');
  assert.equal(r.approvedToWrite, false);
});
test('a 19-page incomplete scan is distinguishable from a customer conflict', () => {
  const r = dryRunSummary({
    service, scheduledDate: futureDate,
    match: { status: 'needs_review', reason: 'scan_time_limit', pagesScanned: 19 }
  });
  assert.equal(r.match.reason, 'scan_time_limit');
  assert.equal(r.match.pagesScanned, 19);
  assert.equal(r.status, 'held');
});
test('job-check failure reason remains actionable but no existing customer details leak', () => {
  const r = dryRunSummary({
    service, scheduledDate: futureDate,
    match: { status: 'matched', reason: 'property_and_name', pagesScanned: 19,
      jobCheck: { status: 'unknown', reason: 'jobs_not_included' } }
  });
  assert.equal(r.match.reason, 'property_and_name');
  assert.equal(r.match.jobReason, 'jobs_not_included');
  assert.equal(r.approvedToWrite, false);
});
test('unrecognised or untrusted reason values cannot disclose personal data', () => {
  const r = dryRunSummary({
    service, scheduledDate: futureDate,
    match: { status: 'needs_review', pagesScanned: 19,
      reason: 'customer@example.test',
      jobCheck: { status: 'unknown', reason: 'secret-identifier' } }
  });
  assert.equal(r.match.reason, 'unknown_reason');
  assert.equal(r.match.jobReason, 'unknown_reason');
  assert.equal(JSON.stringify(r).includes('customer@example.test'), false);
  assert.equal(JSON.stringify(r).includes('secret-identifier'), false);
});
