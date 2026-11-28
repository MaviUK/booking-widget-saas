import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAuthRedirect, passwordValidationError, recoveryEndpoint } from '../assets/auth-recovery.js';

const access = 'user-jwt-placeholder';
const refresh = 'refresh-placeholder';

test('password reset email uses the already-allowed production dashboard redirect', () => {
  const endpoint = recoveryEndpoint('https://bookingformsqueegee.netlify.app');
  assert.equal(endpoint, 'recover?redirect_to=https%3A%2F%2Fbookingformsqueegee.netlify.app%2Fdashboard.html');
  assert.throws(() => recoveryEndpoint('http://untrusted.example'), /secure site/);
});

test('Supabase password recovery redirect is never interpreted as normal login', () => {
  const hash = '#access_token=' + access + '&refresh_token=' + refresh + '&expires_in=3600&type=recovery';
  const result = parseAuthRedirect(hash);
  assert.equal(result.kind, 'recovery');
  assert.equal(result.session.access_token, access);
  assert.equal(result.session.refresh_token, refresh);
  assert.equal(result.session.expires_in, 3600);
});

test('ordinary signup confirmation still creates a sign-in callback', () => {
  const result = parseAuthRedirect('#access_token=' + access +
    '&refresh_token=' + refresh + '&type=signup');
  assert.equal(result.kind, 'signed_in');
});

test('expired or failed link is recognised without exposing link details', () => {
  assert.deepEqual(parseAuthRedirect('#error=access_denied&error_description=expired_recovery_token'), { kind: 'error' });
  assert.deepEqual(parseAuthRedirect('#type=recovery&access_token=partial'), { kind: 'invalid' });
  assert.deepEqual(parseAuthRedirect('#non_auth=other'), { kind: 'none' });
  assert.deepEqual(parseAuthRedirect(''), { kind: 'none' });
});

test('rejects short, mismatched or excessively long passwords', () => {
  assert.match(passwordValidationError('123', '123'), /at least 10/);
  assert.match(passwordValidationError('long-password-123', 'different-password'), /do not match/);
  assert.match(passwordValidationError('a'.repeat(257), 'a'.repeat(257)), /shorter/);
  assert.equal(passwordValidationError('a-strong-example-password', 'a-strong-example-password'), null);
});

test('invalid token expiry falls back to a bounded session duration', () => {
  const result = parseAuthRedirect('#access_token=x&refresh_token=y&type=recovery&expires_in=Infinity');
  assert.equal(result.session.expires_in, 3600);
});
