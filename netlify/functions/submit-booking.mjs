import { normaliseBookingRequest } from '../../lib/core.mjs';
import { db, decrypt, errorResponse, getPublicBusiness, readJSON, response } from '../../lib/server.mjs';
import { connectorReady, createBookingInSqueegee } from '../../lib/squeegee.mjs';

export default async (req) => {
  try {
    const body = await readJSON(req);
    if (!/^[0-9a-f-]{36}$/i.test(body.widgetId || '') || !/^[0-9a-f-]{36}$/i.test(body.clientRef || '')) {
      return response({ error: 'Invalid request' }, 400);
    }
    const tenant = await getPublicBusiness(body.widgetId);
    if (!tenant) return response({ error: 'Form not found' }, 404);
    // Critical: check current subscription entitlement for EVERY submission.
    if (!tenant.entitlement || !connectorReady) return response({ error: 'Bookings are currently unavailable' }, 403);
    if (!tenant.connected) return response({ error: 'Bookings are currently unavailable' }, 503);
    let booking;
    try { booking = normaliseBookingRequest(body.booking, tenant.settings); }
    catch (error) { return response({ error: error.message }, 400); }
    const businessId = tenant.business.id;
    const previous = await db('/booking_requests?business_id=eq.' + businessId + '&client_ref=eq.' + body.clientRef +
      '&select=state,external_reference');
    if (previous.length) {
      if (previous[0].state === 'confirmed') return response({ ok: true, reference: previous[0].external_reference });
      return response({ error: 'This booking request is already being processed' }, 409);
    }
    const keys = await db('/integration_credentials?business_id=eq.' + businessId + '&select=cipher_text,iv');
    if (!keys.length) return response({ error: 'Bookings are currently unavailable' }, 503);
    const apiKey = await decrypt(keys[0]);
    await db('/booking_requests', {
      method: 'POST', body: {
        business_id: businessId, client_ref: body.clientRef, state: 'processing', payload: booking
      }
    });
    try {
      const result = await createBookingInSqueegee(apiKey, tenant.business, booking, body.clientRef);
      if (!result?.reference) throw new Error('Squeegee did not confirm booking creation');
      await db('/booking_requests?business_id=eq.' + businessId + '&client_ref=eq.' + body.clientRef, {
        method: 'PATCH', body: { state: 'confirmed', external_reference: result.reference, updated_at: new Date().toISOString() }
      });
      return response({ ok: true, reference: result.reference });
    } catch (err) {
      await db('/booking_requests?business_id=eq.' + businessId + '&client_ref=eq.' + body.clientRef, {
        method: 'PATCH', body: { state: 'failed', failure_code: err.code || 'BOOKING_FAILED', updated_at: new Date().toISOString() }
      });
      return response({ error: 'We could not confirm your booking. Please contact the business directly.' }, 503);
    }
  } catch (error) { return errorResponse(error); }
};
export const config = {
  path: '/api/submit-booking',
  method: 'POST',
  rateLimit: { action: 'rate_limit', aggregateBy: 'ip', windowSize: 60, windowLimit: 20 }
};
