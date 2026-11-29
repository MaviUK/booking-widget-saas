import { publicSettings } from '../../lib/core.mjs';
import { productionContext } from '../../lib/production-runtime.mjs';
import { connectorReady } from '../../lib/squeegee.mjs';
import { errorResponse, getPublicBusiness, response } from '../../lib/server.mjs';
export default async (req) => {
  try {
    const id = new URL(req.url).searchParams.get('id');
    const tenant = await getPublicBusiness(id);
    if (!tenant) return response({ error: 'Form not found' }, 404);
    return response({
      businessName: tenant.business.name,
      settings: publicSettings(tenant.settings),
      available: Boolean(tenant.entitlement && tenant.connected && connectorReady && (await productionContext(tenant.business.id)).available)
    });
  } catch (error) { return errorResponse(error); }
};
export const config = { path: '/api/public-widget', method: 'GET' };
