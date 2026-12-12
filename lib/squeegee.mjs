import { explicitServiceFrequency } from '../assets/frequency.js';

/**
 * Independent Squeegee service-catalog adapter. This module only reads
 * service metadata. Customer matching lives in a separate read-only module.
 * Squeegee public API v3: https://api02.sqgee.com/api/v3/docs
 */
const SERVICES_URL = 'https://api02.sqgee.com/api/v3/public/services';
export const connectorReady = false;

export class SqueegeeConnectionError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SqueegeeConnectionError';
    this.code = code;
  }
}

async function readServiceCatalog(apiKey, request = fetch) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new SqueegeeConnectionError('No Squeegee API key is stored.', 'NO_KEY');
  }
  let upstream;
  try {
    upstream = await request(SERVICES_URL, {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + apiKey.trim(),
        Accept: 'application/json'
      },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new SqueegeeConnectionError('Squeegee could not be reached. Try again later.', 'UNAVAILABLE');
  }

  if (upstream.status === 401) {
    throw new SqueegeeConnectionError('Squeegee rejected this API key. Check that it is enabled.', 'UNAUTHORIZED');
  }
  if (upstream.status === 403) {
    throw new SqueegeeConnectionError('This key does not have permission to view Squeegee services.', 'FORBIDDEN');
  }
  if (upstream.status === 429) {
    throw new SqueegeeConnectionError('Squeegee is rate-limiting requests. Please retry later.', 'RATE_LIMITED');
  }
  if (!upstream.ok) {
    throw new SqueegeeConnectionError('Squeegee returned an error. Please retry later.', 'UPSTREAM_ERROR');
  }

  let payload;
  try {
    payload = await upstream.json();
  } catch {
    throw new SqueegeeConnectionError('Squeegee returned an unexpected response.', 'INVALID_RESPONSE');
  }
  if (payload?.success !== true || !Array.isArray(payload?.data) || payload.data.length > 500) {
    throw new SqueegeeConnectionError('Squeegee did not confirm API access.', 'INVALID_RESPONSE');
  }
  return payload.data;
}

/** Authenticated key test. Only a count is returned; no service identifiers. */
export async function verifySqueegeeConnection(apiKey, request = fetch) {
  const entries = await readServiceCatalog(apiKey, request);
  return { ok: true, serviceCount: entries.length };
}

/**
 * Owner-only, read-only service list for mapping website services to actual
 * Squeegee IDs. Never return the API key, customer records or unbounded JSON.
 */
export async function getSqueegeeServices(apiKey, request = fetch) {
  const entries = await readServiceCatalog(apiKey, request);
  const seen = new Set();
  const services = [];
  for (const item of entries) {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    const description = typeof item?.description === 'string' ? item.description.trim() : '';
    if (!/^[a-zA-Z0-9_-]{6,100}$/.test(id) || !description || description.length > 100 || seen.has(id)) continue;
    seen.add(id);
    const defaultFrequency = explicitServiceFrequency(item);
    services.push({ id, description, ...(defaultFrequency ? { defaultFrequency } : {}) });
  }
  if (entries.length && !services.length) {
    throw new SqueegeeConnectionError('Squeegee returned service identifiers in an unexpected format.', 'INVALID_SERVICES');
  }
  return services.sort((a,b) => a.description.localeCompare(b.description));
}

/** Only implement booking writes after account mapping and write-gating tests. */
export async function createBookingInSqueegee(_apiKey, _business, _booking, _clientRef) {
  const error = new Error('Squeegee booking writes have not been enabled or verified');
  error.code = 'CONNECTOR_UNAVAILABLE';
  throw error;
}

// Read the current tenant's job groups, not names or IDs guessed by BookingKit.
export async function getSqueegeeJobGroups(apiKey, request=fetch){
 if(typeof apiKey!=='string'||!apiKey.trim())throw new SqueegeeConnectionError('No Squeegee API key is stored.','NO_KEY');
 let r,j;
 try{
  r=await request('https://api02.sqgee.com/api/v3/public/job-groups',{method:'GET',headers:{Authorization:'Bearer '+apiKey.trim(),Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error('response');j=await r.json();
 }catch{throw new SqueegeeConnectionError('Could not load Squeegee rounds. Check the job group read permission.','GROUPS_UNAVAILABLE');}
 if(j?.success!==true||!Array.isArray(j.data)||j.data.length>500)throw new SqueegeeConnectionError('Unexpected Squeegee job groups response.','INVALID_GROUPS');
 const seen=new Set(),groups=[];
 for(const g of j.data){
  const id=typeof g?.id==='string'?g.id.toLowerCase():'';
  const description=typeof g?.description==='string'?g.description.trim().slice(0,100):'';
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)||!description||seen.has(id))continue;
  seen.add(id);groups.push({id,description});
 }
 return groups.sort((a,b)=>a.description.localeCompare(b.description,'en-GB',{numeric:true}));
}
