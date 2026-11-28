import { getUser, getOwnerBusiness, db, decrypt, readJSON, response } from '../../lib/server.mjs';
import { entitled, normaliseBooking } from '../../lib/core.mjs';
import { previewCustomerMatch, CustomerLookupError } from '../../lib/squeegee-customers.mjs';
import { getSqueegeeServices, SqueegeeConnectionError } from '../../lib/squeegee.mjs';
import { dryRunSummary, validateTestDate } from '../../lib/booking-dry-run.mjs';

/**
 * Owner-only preflight. All upstream Squeegee requests use GET, and all
 * database operations use SELECT. No customer PII is stored or returned.
 * Never treat this response as authorisation for Squeegee POST requests.
 */
export default async (req) => {
  try {
    if (req.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);
    const user = await getUser(req);
    if (!user) return response({ error: 'Sign in before running a booking test.' }, 401);

    let body;
    try { body = await readJSON(req, 3600); }
    catch { return response({ error: 'Invalid booking test request.' }, 400); }

    const business = await getOwnerBusiness(body?.businessId, user.id);
    if (!business) return response({ error: 'Business not found.' }, 404);
    const [formRows, credentials, subscriptions] = await Promise.all([
      db('/form_settings?business_id=eq.' + business.id + '&select=settings'),
      db('/integration_credentials?business_id=eq.' + business.id +
        '&select=cipher_text,iv,verification_status'),
      db('/subscriptions?business_id=eq.' + business.id +
        '&select=status,paid_through_at,trial_ends_at,grace_until')
    ]);
    if (!credentials?.length || credentials[0].verification_status !== 'verified') {
      return response({ error: 'Verify the Squeegee API connection first.' }, 422);
    }
    const settings = formRows?.[0]?.settings;
    if (!Array.isArray(settings?.services)) return response({ error: 'Configure a service first.' }, 422);
    let booking, scheduledDate;
    try {
      booking = normaliseBooking(body?.booking, settings);
      scheduledDate = validateTestDate(body?.scheduledDate);
    } catch (error) { return response({ error: error.message }, 400); }

    const service = settings.services.find(s => s.id === booking.serviceId);
    if (!service || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(service.squeegeeServiceId || '')) {
      return response({ error: 'Select a website service with a valid Squeegee mapping.' }, 422);
    }

    const apiKey = await decrypt(credentials[0]);
    const catalog = await getSqueegeeServices(apiKey);
    if (!catalog.some(s => s.id.toLowerCase() === service.squeegeeServiceId.toLowerCase())) {
      return response({ error: 'This service is no longer in Squeegee. Refresh its mapping.' }, 422);
    }

    const match = await previewCustomerMatch(apiKey, {
      customerName: booking.customerName,
      addressLine: booking.addressLine,
      postcode: booking.postcode,
      email: booking.email,
      phone: booking.phone
    }, fetch, { mappedServiceId: service.squeegeeServiceId });

    const summary = dryRunSummary({
      service, scheduledDate, match,
      subscriptionActive: entitled(subscriptions?.[0])
    });
    return response(summary);
  } catch (error) {
    if (error instanceof CustomerLookupError || error instanceof SqueegeeConnectionError) {
      return response({ error: error.message }, 422);
    }
    // No request PII, Squeegee API key, or upstream body in error logs.
    console.error('Booking dry-run could not finish');
    return response({ error: 'Booking preview is temporarily unavailable.' }, 503);
  }
};
export const config = {
  path: '/api/booking-dry-run',
  method: 'POST',
  rateLimit: { action: 'rate_limit', aggregateBy: 'ip', windowSize: 60, windowLimit: 5 }
};
