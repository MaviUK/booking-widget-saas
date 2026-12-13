import { bindCurrentRounds, normaliseSchedule, assertCurrentBackupSchedule } from '../../assets/scheduling.js';
import { defaultSettings, normaliseSettings, ACCESS_MODE } from '../../lib/core.mjs';
import { db, decrypt, encrypt, errorResponse, getOwnerBusiness, getUser, readJSON, response } from '../../lib/server.mjs';
import { SqueegeeConnectionError, verifySqueegeeConnection, getSqueegeeServices, getSqueegeeJobGroups } from '../../lib/squeegee.mjs';

async function list(user) {
  const businesses = await db('/businesses?owner_id=eq.' + user.id + '&select=id,public_id,name,created_at&order=created_at.desc');
  return await Promise.all(businesses.map(async b => {
    const [forms, keys] = await Promise.all([
      db('/form_settings?business_id=eq.' + b.id + '&select=settings'),
      db('/integration_credentials?business_id=eq.' + b.id + '&select=business_id,verification_status,verified_at')
    ]);
    return {
      ...b, settings: forms[0]?.settings || defaultSettings,
      accessMode: ACCESS_MODE,
      connected: Boolean(keys?.length),
      verificationStatus: keys?.[0]?.verification_status || 'disconnected',
      verifiedAt: keys?.[0]?.verified_at || null
    };
  }));
}
async function readCredential(businessId) {
  const records = await db('/integration_credentials?business_id=eq.' + businessId +
    '&select=cipher_text,iv,verification_status');
  if (!records?.length) return null;
  return {
    apiKey: await decrypt(records[0]),
    verified: records[0].verification_status === 'verified'
  };
}

async function clearServiceMappings(businessId) {
  const forms = await db('/form_settings?business_id=eq.' + businessId + '&select=settings');
  const settings = forms?.[0]?.settings;
  if (!Array.isArray(settings?.services)) return;
  if (!settings.services.some(s => s.squeegeeServiceId) && !['rounds','backup'].includes(settings.schedule?.mode)) return;
  const updated = {
    ...settings,
    schedule: { mode: 'manual' },
    services: settings.services.map(s => ({ ...s, squeegeeServiceId: null }))
  };
  await db('/form_settings?business_id=eq.' + businessId, {
    method: 'PATCH',
    body: { settings: updated, updated_at: new Date().toISOString() }
  });
}

export default async (req) => {
  try {
    const user = await getUser(req);
    if (!user) return response({ error: 'Please log in' }, 401);
    if (req.method === 'GET') return response({ businesses: await list(user) });
    if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
    const body = await readJSON(req, 160000); // Supports up to 100 bounded service settings.
    if (body.action === 'create_business') {
      const name = String(body.name || '').trim();
      if (name.length < 2 || name.length > 100) return response({ error: 'Enter a business name' }, 400);
      const existing = await list(user);
      if (existing.length >= 5) return response({ error: 'Business limit reached' }, 400);
      const rows = await db('/businesses?select=id', {
        method: 'POST', prefer: 'return=representation', body: { name, owner_id: user.id }
      });
      const businessId = rows[0].id;
      await db('/form_settings', { method: 'POST', body: { business_id: businessId, settings: defaultSettings } });
      return response({ businesses: await list(user) }, 201);
    }
    const business = await getOwnerBusiness(body.businessId, user.id);
    if (!business) return response({ error: 'Business not found' }, 404);
    if (body.action === 'save_settings') {
      let settings;
      try { settings = normaliseSettings(body.settings); }
      catch (error) { return response({ error: error.message }, 400); }
      const existing = await db('/form_settings?business_id=eq.' + business.id + '&select=settings');
      const previous = existing?.[0]?.settings || {};
      // Older dashboard versions must not erase a previously saved rota.
      if(!Object.hasOwn(body.settings,'schedule'))settings.schedule=normaliseSchedule(previous.schedule);
      // Reject outdated backup approvals even if an old browser submits the
      // identical previously saved settings. Do not relabel old rules as new.
      try { assertCurrentBackupSchedule(settings.schedule); }
      catch (error) { return response({ error: error.message, code: 'backup_reanalysis_required' }, 409); }
      const previousServices = previous.services || [];
      const mappingChanges = settings.services.filter(s => s.squeegeeServiceId && (
        previousServices.find(old => old.id === s.id)?.squeegeeServiceId !== s.squeegeeServiceId
      ));
      if (mappingChanges.length) {
        const credential = await readCredential(business.id);
        if (!credential?.verified) {
          return response({ error: 'Verify your Squeegee API key before mapping services.' }, 422);
        }
        let currentServices;
        try { currentServices = await getSqueegeeServices(credential.apiKey); }
        catch (error) {
          return response({
            error: error instanceof SqueegeeConnectionError
              ? error.message
              : 'Could not verify the Squeegee service list.'
          }, 422);
        }
        const validServiceIds = new Set(currentServices.map(s => s.id));
        if (mappingChanges.some(s => !validServiceIds.has(s.squeegeeServiceId))) {
          return response({ error: 'Choose a service ID from the connected Squeegee account.' }, 422);
        }
      }
      if(['rounds','backup'].includes(settings.schedule.mode)&&JSON.stringify(settings.schedule)!==JSON.stringify(normaliseSchedule(previous.schedule))){
        const credential=await readCredential(business.id);
        if(!credential?.verified)return response({error:'Verify your Squeegee connection before saving rounds.'},422);
        try{settings.schedule=bindCurrentRounds(settings.schedule,await getSqueegeeJobGroups(credential.apiKey));}
        catch(error){return response({error:error.message},422);}
      }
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
      // Old service UUIDs must not survive a change to another business's key.
      await clearServiceMappings(business.id);
      return response({ businesses: await list(user) });
    }
    if(body.action==='list_squeegee_job_groups'){
      const credential=await readCredential(business.id);
      if(!credential?.verified)return response({error:'Verify the Squeegee connection first.'},422);
      try{return response({jobGroups:await getSqueegeeJobGroups(credential.apiKey)});}
      catch(error){return response({error:error.message},422);}
    }
    if (body.action === 'list_squeegee_services') {
      const credential = await readCredential(business.id);
      if (!credential?.verified) {
        return response({ error: 'Test the Squeegee connection before loading services.' }, 422);
      }
      try {
        const services = await getSqueegeeServices(credential.apiKey);
        return response({ services });
      } catch (error) {
        return response({
          error: error instanceof SqueegeeConnectionError
            ? error.message
            : 'Could not load Squeegee services.'
        }, 422);
      }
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
      await clearServiceMappings(business.id);
      await db('/integration_credentials?business_id=eq.' + business.id, { method: 'DELETE' });
      return response({ businesses: await list(user) });
    }
    return response({ error: 'Invalid action' }, 400);
  } catch (error) { return errorResponse(error); }
};
export const config = { path: '/api/admin', method: ['GET', 'POST'] };
