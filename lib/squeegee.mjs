/**
 * Independent Squeegee API connector.
 *
 * Public Squeegee API v3, documented at https://api02.sqgee.com/api/v3/docs
 * The diagnostics below ONLY read the service catalogue. No customer data is
 * requested or returned and no customers, jobs or quotes are ever modified.
 */
const SERVICES_URL = 'https://api02.sqgee.com/api/v3/public/services';

export const connectorReady = false; // Production booking writes are NOT enabled.

export class SqueegeeConnectionError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SqueegeeConnectionError';
    this.code = code;
  }
}

/**
 * Tests whether the supplied API key can call a read-only Squeegee endpoint.
 * No credentials, service IDs or personal details are returned to the client.
 */
export async function verifySqueegeeConnection(apiKey, request = fetch) {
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
  if (payload?.success !== true || !Array.isArray(payload?.data)) {
    throw new SqueegeeConnectionError('Squeegee did not confirm API access.', 'INVALID_RESPONSE');
  }
  return { ok: true, serviceCount: payload.data.length };
}

export async function createBookingInSqueegee(_apiKey, _business, _booking, _clientRef) {
  const error = new Error('Squeegee booking writes have not been enabled or verified');
  error.code = 'CONNECTOR_UNAVAILABLE';
  throw error;
}
