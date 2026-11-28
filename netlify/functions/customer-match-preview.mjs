import { getUser, getOwnerBusiness, db, decrypt, readJSON, response } from '../../lib/server.mjs';
import { parseLookup } from '../../lib/customer-match.mjs';
import { previewCustomerMatch, CustomerLookupError } from '../../lib/squeegee-customers.mjs';

/**
 * Authenticated business-owner preview only.
 * Does not persist submitted contact/address details, expose customer records,
 * create customers, or create/update jobs. Do not log request bodies.
 */
export default async function handler(req) {
  try {
    const user = await getUser(req);
    if (!user) return response({ error: 'Please sign in again.' }, 401);
    if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
    let body;
    try {
      body = await readJSON(req, 3500);
    } catch {
      return response({ error: 'Invalid request.' }, 400);
    }
    const business = await getOwnerBusiness(body?.businessId, user.id);
    if (!business) return response({ error: 'Business not found.' }, 404);
    let lookup;
    try {
      lookup = parseLookup(body?.lookup);
    } catch (error) {
      return response({ error: error.message }, 400);
    }
    const keys = await db('/integration_credentials?business_id=eq.' + business.id +
      '&select=cipher_text,iv,verification_status');
    if (!keys?.length || keys[0].verification_status !== 'verified') {
      return response({ error: 'Please verify the Squeegee API key first.' }, 422);
    }
    let mappedServiceId = null;
    if (body.serviceId !== undefined && body.serviceId !== null && body.serviceId !== '') {
      if (typeof body.serviceId !== 'string' || !/^[a-z0-9-]{1,40}$/.test(body.serviceId)) {
        return response({ error: 'Invalid service choice.' }, 400);
      }
      const formRows = await db('/form_settings?business_id=eq.' + business.id + '&select=settings');
      const service = formRows?.[0]?.settings?.services?.find(s => s.id === body.serviceId);
      if (!service) return response({ error: 'Choose a configured website service.' }, 422);
      if (!/^[0-9a-f-]{36}$/i.test(service.squeegeeServiceId || '')) {
        return response({ error: 'Map this website service to a Squeegee service first.' }, 422);
      }
      mappedServiceId = service.squeegeeServiceId;
    }
    const key = await decrypt(keys[0]);
    const result = await previewCustomerMatch(
      key, lookup, fetch, mappedServiceId ? { mappedServiceId } : {}
    );
    return response(result);
  } catch (error) {
    if (error instanceof CustomerLookupError) return response({ error: error.message }, 422);
    // No sensitive values, upstream response bodies, or credentials in logs.
    console.error('Customer matching preview unavailable');
    return response({ error: 'Customer matching preview is temporarily unavailable.' }, 503);
  }
}
export const config = {
  path: '/api/customer-match-preview',
  method: 'POST',
  rateLimit: { action: 'rate_limit', aggregateBy: 'ip', windowSize: 60, windowLimit: 5 }
};
