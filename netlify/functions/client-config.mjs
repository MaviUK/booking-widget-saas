import { getEnv, response } from '../../lib/server.mjs';

export default async () => {
  const url = getEnv('SUPABASE_URL', false);
  const publishableKey = getEnv('SUPABASE_PUBLISHABLE_KEY', false);
  const configured = Boolean(url && publishableKey && getEnv('SUPABASE_SERVICE_ROLE_KEY', false) && getEnv('BOOKING_ENCRYPTION_KEY', false));
  return response({ configured, supabaseUrl: url, publishableKey });
};
export const config = { path: '/api/client-config', method: 'GET' };
