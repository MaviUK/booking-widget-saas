import { defaultSettings, normaliseSettings } from '../../lib/core.mjs';
import { db, decrypt, encrypt, errorResponse, getOwnerBusiness, getUser, readJSON, response } from '../../lib/server.mjs';
import { SqueegeeConnectionError, verifySqueegeeConnection } from '../../lib/squeegee.mjs';

async function list(user) {
  const businesses = await db('/businesses?owner_id=eq.' + user.id + '&select=id,public_id,name,created_at&order=created_at.desc');
  return await Promise.all(businesses.map(async b => {
    const [forms, subscriptions, keys] = await Promise.all([
      db('/form_settings?business_id=eq.' + b.id + '&select=settings'),
      db('/subscriptions?business_id=eq.' + b.id + '&select=status,paid_through_at,trial_ends_at,grace_until'),
      db('/integration_credentials?business_id=eq.' + b.id + '&select=business_id,verification_status,verified_at')
    ]);
    return {
      ...b, settings: forms[0]?.settings || defaultSettings,
      subscription: subscriptions[0] || { status: 'incomplete' },
      connected: Boolean(keys?.length),
      verificationStatus: keys?.[0]?.verification_status || 'disconnected',
      verifiedAt: keys?.[0]?.verified_at || null
    };
  }));
}
export default async (req) => {
  try {
    const user = await getUser(req);
    if (!user) return response({ error: 'Please log in' }, 401);
    if (req.method === 'GET') return response({ businesses: await list(user) });
    if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
    const body = await readJSON(req);
    if (body.action === 'create_business') {
      const name = String(body.name || '').trim();
      if (name.length < 2 || name.length > 100) return response({ error: 'Enter a business name' }, 400);
      const existing = await list(user);
      if (existing.length >= 5) return response({ error: 'Business limit reached' }, 400);
      const rows = await db('/businesses?select=id', {
        method: 'POST', prefer: 'return=representation', body: { name, owner_id: user.id }
      });
      const businessId = rows[0].id;
      await Promise.all([
        db('/form_settings', { method: 'POST', body: { business_id: businessId, settings: defaultSettings } }),
        db('/subscriptions', { method: 'POST', body: { business_id: businessId, status: 'incomplete' } })
      ]);
      return response({ businesses: await list(user) }, 201);
    }
    const business = await getOwnerBusiness(body.businessId, user.id);
    if (!business) return response({ error: 'Business not found' }, 404);
    if (body.action === 'save_settings') {
      let settings;
      try { settings = normaliseSettings(body.settings); }
      catch (error) { return response({ error: error.message }, 400); }
      await db('/form_settings?business_id=eq.' + business.id, {
        method: 'PATCH', body: { settings, updated_at: new Date().toISOString() }
      });
      return response({ businesses: await list(user) });
    }
    if (body.action === 'connect_squeegee') {
      const key = String(body.apiKey || '').trim();
      if (key.length < 12 || key.length > 512) return response({ error: 'Enter a valid API key' }, 400);
      const encrypted = await encrypt(key);
      await db('/integration_credentials?on_conflict=business_id', {
        method: 'POST', prefer: 'resolution=merge-duplicates',
        body: { business_id: business.id, ...encrypted, verification_status: 'untested', verified_at: null, updated_at: new Date().toISOString() }
      });
      return response({ businesses: await list(user) });
    }
    if (body.action === 'test_squeegee') {
      const records = await db('/integration_credentials?business_id=eq.' + business.id + '&select=cipher_text,iv');
      if (!records?.length) return response({ error: 'Save a Squeegee API key first.' }, 404);
      let result;
      try {
        const apiKey = await decrypt(records[0]);
        result = await verifySqueegeeConnection(apiKey);
      } catch (error) {
        await db('/integration_credentials?business_id=eq.' + business.id, {
          method: 'PATCH',
          body: { verification_status: 'failed', verified_at: null, updated_at: new Date().toISOString() }
        });
        const message = error instanceof SqueegeeConnectionError
          ? error.message
          : 'Unable to verify Squeegee access right now.';
        return response({ ok: false, error: message }, 422);
      }
      const verifiedAt = new Date().toISOString();
      await db('/integration_credentials?business_id=eq.' + business.id, {
        method: 'PATCH',
        body: { verification_status: 'verified', verified_at: verifiedAt, updated_at: verifiedAt }
      });
      return response({ ok: true, serviceCount: result.serviceCount, verifiedAt });
    }
    if (body.action === 'disconnect_squeegee') {
      await db('/integration_credentials?business_id=eq.' + business.id, { method: 'DELETE' });
      return response({ businesses: await list(user) });
    }
    return response({ error: 'Invalid action' }, 400);
  } catch (error) { return errorResponse(error); }
};
export const config = { path: '/api/admin', method: ['GET', 'POST'] };
