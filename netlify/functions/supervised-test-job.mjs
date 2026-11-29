import { getUser, getOwnerBusiness, db, decrypt, readJSON, response } from '../../lib/server.mjs';
import { normaliseBooking } from '../../lib/core.mjs';
import { getSqueegeeServices } from '../../lib/squeegee.mjs';
import { previewCustomerMatch } from '../../lib/squeegee-customers.mjs';
import { validateTestDate, ukToday } from '../../lib/booking-dry-run.mjs';
import { buildUnscheduledTestJob, postSingleTestJob, verifyPostedTestJob } from '../../lib/squeegee-test-job.mjs';

/**
 * A BUSINESS OWNER can explicitly request ONE zero-price, UNSCHEDULED Squeegee
 * test job on a verified existing customer. This does NOT enable public booking
 * POSTs or normal recurring/dated scheduling. The permanent, per-business
 * Postgres uniqueness constraint prevents a second test.
 *
 * All customer information stays in memory for this request. Squeegee receives
 * one existing-customer job POST only AFTER a complete customer scan, a
 * zero-job inspection, and a successful permanent ledger reservation.
 */
export default async (req) => {
  try {
    const user = await getUser(req);
    if (!user) return response({ error: 'Sign in as the business owner.' }, 401);
    if (req.method !== 'POST' && req.method !== 'GET') return response({ error: 'Method not allowed.' }, 405);
    let body;
    if (req.method === 'GET') {
      const id = new URL(req.url).searchParams.get('businessId');
      const business = await getOwnerBusiness(id, user.id);
      if (!business) return response({ error: 'Business not found.' }, 404);
      const rows = await db('/supervised_test_jobs?business_id=eq.' + business.id +
        '&select=status,created_at,updated_at,external_job_id,failure_code,attempted_at');
      return response({ test: rows?.[0] || null });
    }
    try { body = await readJSON(req, 3600); }
    catch { return response({ error: 'Invalid test request.' }, 400); }

    if (body?.confirmation !== 'CREATE UNSCHEDULED TEST JOB' || body?.acknowledged !== true) {
      return response({ error: 'Confirm that a real, unscheduled £0 test job will be created in Squeegee.' }, 400);
    }
    const business = await getOwnerBusiness(body?.businessId, user.id);
    if (!business) return response({ error: 'Business not found.' }, 404);
    const previous = await db('/supervised_test_jobs?business_id=eq.' + business.id + '&select=status');
    if (previous?.length) {
      return response({ error: 'A test has already been reserved for this business. Check its status; no automatic retry is allowed.' }, 409);
    }

    const [forms, keys] = await Promise.all([
      db('/form_settings?business_id=eq.' + business.id + '&select=settings'),
      db('/integration_credentials?business_id=eq.' + business.id + '&select=cipher_text,iv,verification_status')
    ]);
    const settings = forms?.[0]?.settings;
    if (!settings?.services || !keys?.length || keys[0].verification_status !== 'verified') {
      return response({ error: 'The form and verified Squeegee connection are required.' }, 422);
    }
    let booking, proposedDate;
    try {
      booking = normaliseBooking(body.booking, settings);
      // This test job deliberately has NO appointment date. Record the
      // owner's optional preview date (or today) for audit only; never pass
      // this value to the Squeegee job-creation payload.
      proposedDate = validateTestDate(body.proposedDate || ukToday());
    } catch (error) { return response({ error: error.message }, 400); }
    const service = settings.services.find(s => s.id === booking.serviceId);
    if (!service || service.cadence !== 'one_off' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(service.squeegeeServiceId || '')) {
      return response({ error: 'For this first test, choose a mapped one-off service.' }, 422);
    }

    const apiKey = await decrypt(keys[0]);
    const catalog = await getSqueegeeServices(apiKey);
    if (!catalog.some(s => s.id.toLowerCase() === service.squeegeeServiceId.toLowerCase())) {
      return response({ error: 'The mapped service is no longer in Squeegee.' }, 422);
    }

    let customerId = null;
    const result = await previewCustomerMatch(apiKey, {
      customerName: booking.customerName,
      addressLine: booking.addressLine,
      postcode: booking.postcode,
      email: booking.email,
      phone: booking.phone
    }, fetch, {
      mappedServiceId: service.squeegeeServiceId,
      onConfirmedCustomer: id => { customerId = id; }
    });
    if (result.status !== 'matched' || result.jobCheck?.status !== 'no_exact_duplicate' ||
        result.jobCheck.jobsInspected !== 0 || !customerId) {
      return response({
        error: 'Test blocked: the customer must be unambiguously matched with zero existing jobs. No changes made.',
        reason: result.reason || 'needs_review'
      }, 422);
    }

    // Atomic UNIQUE(business_id) reservation: at most ONE attempt, including
    // concurrent requests or calls from multiple mobile browser tabs.
    let claim;
    try {
      const rows = await db('/supervised_test_jobs?select=attempt_id,status', {
        method: 'POST', prefer: 'return=representation',
        body: {
          business_id: business.id,
          service_id: booking.serviceId,
          scheduled_date: proposedDate,
          status: 'reserved'
        }
      });
      claim = rows?.[0];
    } catch {
      return response({ error: 'A test was already reserved or the reservation failed. Check status before doing anything else.' }, 409);
    }
    if (!claim?.attempt_id || claim.status !== 'reserved') {
      return response({ error: 'Could not confirm the test reservation. No job was sent.' }, 503);
    }

    const ledgerUrl = '/supervised_test_jobs?business_id=eq.' + business.id +
      '&attempt_id=eq.' + claim.attempt_id;
    const mark = async (status, extras = {}) => db(ledgerUrl, {
      method: 'PATCH', prefer: 'return=representation',
      body: { status, updated_at: new Date().toISOString(), ...extras }
    });
    try {
      // Mark "attempted" BEFORE transmitting. A crash cannot cause an
      // automatic replay of a possibly-sent POST.
      const transitions = await db(ledgerUrl + '&status=eq.reserved', {
        method: 'PATCH', prefer: 'return=representation',
        body: {
          status: 'post_attempted',
          attempted_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        }
      });
      if (transitions?.length !== 1) {
        return response({ status: 'uncertain', message: 'Test reservation changed unexpectedly. No job was sent.' }, 503);
      }
      const payload = buildUnscheduledTestJob(service.squeegeeServiceId, claim.attempt_id);
      await postSingleTestJob(apiKey, customerId, payload);
      // Verify a newly visible, zero-price, exact-service job; do not assume
      // Squeegee's success response contains a job ID.
      let jobId = await verifyPostedTestJob(apiKey, customerId, service.squeegeeServiceId);
      if (!jobId) {
        await new Promise(resolve => setTimeout(resolve, 1200));
        jobId = await verifyPostedTestJob(apiKey, customerId, service.squeegeeServiceId);
      }
      if (!jobId) {
        await mark('uncertain', { failure_code: 'job_not_visible_after_post' });
        return response({
          status: 'uncertain',
          message: 'One Squeegee job POST was sent, but the job could not be independently confirmed. Check Squeegee manually. Do not retry.'
        }, 202);
      }
      await mark('verified', { external_job_id: jobId });
      return response({
        status: 'verified',
        message: 'A single £0 unscheduled test job was created and verified in Squeegee. It must not be visited, cleaned or invoiced.',
        jobId
      });
    } catch {
      // Even a timeout or 500 might have created the Squeegee job. Fail
      // closed and leave the reservation permanently occupied.
      try { await mark('uncertain', { failure_code: 'post_or_verification_uncertain' }); }
      catch { /* existing reserved claim still prevents a retry */ }
      return response({
        status: 'uncertain',
        message: 'The test outcome is uncertain. Check the existing customer in Squeegee manually; do not retry.'
      }, 202);
    }
  } catch {
    console.error('Owner supervised Squeegee test unavailable');
    return response({ error: 'Test connection unavailable. No repeat requests until status is checked.' }, 503);
  }
};
export const config = {
  path: '/api/supervised-test-job',
  method: ['GET', 'POST'],
  rateLimit: { action: 'rate_limit', aggregateBy: 'ip', windowSize: 60, windowLimit: 3 }
};
