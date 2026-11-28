import { db, getEnv, response } from '../../lib/server.mjs';

export default async () => {
  const url = getEnv('SUPABASE_URL', false);
  const publishableKey = getEnv('SUPABASE_PUBLISHABLE_KEY', false);
  const serviceKeyPresent = Boolean(getEnv('SUPABASE_SERVICE_ROLE_KEY', false));
  const encryptionKey = getEnv('BOOKING_ENCRYPTION_KEY', false);
  const encryptionReady = encryptionKey !== '' && Buffer.from(encryptionKey, 'base64').length === 32;
  const configured = Boolean(url && publishableKey && serviceKeyPresent && encryptionReady);
  let databaseConnected = false;
  if (configured) {
    try {
      // A real REST query verifies the private key, database API and required schema.
      // No customer records or secret credentials are included in the response.
      await db('/businesses?select=id&limit=1');
      databaseConnected = true;
    } catch (error) {
      console.error('Database connectivity check failed:', error?.message);
    }
  }
  return response({
    configured: configured && databaseConnected,
    databaseConnected,
    supabaseUrl: url,
    publishableKey
  });
};
export const config = { path: '/api/client-config', method: 'GET' };
