/**
 * Pure helpers for Supabase's client-side implicit authentication redirect.
 * Supabase redirects email verification and recovery links with token values
 * in the URL hash. Tokens must be removed from the address bar immediately.
 */
export function parseAuthRedirect(fragment) {
  const hash = typeof fragment === 'string' ? fragment.replace(/^#/, '') : '';
  if (!hash) return { kind: 'none' };
  const params = new URLSearchParams(hash);
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  const type = params.get('type');
  const error = params.get('error_description') || params.get('error');
  if (error) return { kind: 'error' };
  if (!accessToken && !refreshToken && !type) return { kind: 'none' };
  if (!accessToken || !refreshToken) return { kind: 'invalid' };
  const seconds = Number(params.get('expires_in'));
  const session = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: Number.isFinite(seconds) && seconds > 0 && seconds <= 86400 ? seconds : 3600
  };
  return { kind: type === 'recovery' ? 'recovery' : 'signed_in', session };
}

export function passwordValidationError(password, confirmation) {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Use a password of at least 10 characters.';
  }
  if (password.length > 256) return 'Choose a shorter password.';
  if (password !== confirmation) return 'The two passwords do not match.';
  return null;
}

export function recoveryEndpoint(origin) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) {
    throw new Error('Password recovery requires a secure site.');
  }
  const redirect = new URL('/dashboard.html', url.origin).href;
  return 'recover?redirect_to=' + encodeURIComponent(redirect);
}
