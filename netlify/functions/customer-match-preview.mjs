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
    const key = await decrypt(keys[0]);
    const result = await previewCustomerMatch(key, lookup);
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
