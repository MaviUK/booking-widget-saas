import { defaultSettings, entitled } from '../../lib/core.mjs';

export function getEnv(name, required = true) {
  const value = globalThis.Netlify?.env?.get(name) || process.env[name];
  if (required && !value) throw new Error('Missing server configuration: ' + name);
  return value || '';
}
export function response(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}
export function errorResponse(error) {
  console.error('Booking platform error:', error?.message || 'unknown');
  return response({ error: 'Service temporarily unavailable' }, 503);
}
export function supabaseUrl() { return getEnv('SUPABASE_URL').replace(/\/$/, ''); }
export async function db(path, { method = 'GET', body, prefer } = {}) {
  const key = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const headers = { apikey: key, Authorization: 'Bearer ' + key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(supabaseUrl() + '/rest/v1' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!r.ok) {
    console.error('Database request failed', r.status);
    throw new Error('Database request failed');
  }
  if (r.status === 204) return null;
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
export async function getUser(req) {
  const header = req.headers.get('authorization') || '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return null;
  const key = getEnv('SUPABASE_PUBLISHABLE_KEY');
  const r = await fetch(supabaseUrl() + '/auth/v1/user', {
    headers: { apikey: key, Authorization: 'Bearer ' + match[1] }
  });
  if (!r.ok) return null;
  const user = await r.json();
  return user?.id ? user : null;
}
export async function readJSON(req, limit = 16000) {
  const data = await req.text();
  if (data.length > limit) throw new Error('Request too large');
  return JSON.parse(data);
}
export async function getOwnerBusiness(id, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return null;
  const rows = await db('/businesses?id=eq.' + encodeURIComponent(id) +
    '&owner_id=eq.' + encodeURIComponent(userId) + '&select=id,public_id,name,owner_id');
  return rows[0] || null;
}
export async function getPublicBusiness(publicId) {
  if (!/^[0-9a-f-]{36}$/i.test(publicId || '')) return null;
  const rows = await db('/businesses?public_id=eq.' + encodeURIComponent(publicId) +
    '&select=id,public_id,name');
  if (!rows?.length) return null;
  const business = rows[0];
  const [forms, subscriptions, keys] = await Promise.all([
    db('/form_settings?business_id=eq.' + business.id + '&select=settings'),
    db('/subscriptions?business_id=eq.' + business.id + '&select=status,paid_through_at,trial_ends_at,grace_until'),
    db('/integration_credentials?business_id=eq.' + business.id + '&select=business_id')
  ]);
  const settings = forms[0]?.settings || defaultSettings;
  return {
    business, settings,
    entitlement: entitled(subscriptions[0]),
    connected: !!keys?.length
  };
}
export async function encrypt(value) {
  const secret = Buffer.from(getEnv('BOOKING_ENCRYPTION_KEY'), 'base64');
  if (secret.length !== 32) throw new Error('Encryption key must be 32 bytes encoded as base64');
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(value);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return { cipher_text: Buffer.from(cipher).toString('base64'), iv: Buffer.from(iv).toString('base64') };
}
export async function decrypt(record) {
  const secret = Buffer.from(getEnv('BOOKING_ENCRYPTION_KEY'), 'base64');
  if (secret.length !== 32) throw new Error('Invalid encryption key');
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
  const value = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(record.iv, 'base64') },
    key, Buffer.from(record.cipher_text, 'base64')
  );
  return new TextDecoder().decode(value);
}
