/**
 * Squeegee API adapter (not yet connected).
 *
 * Squeegee's public announcement describes early-access keys and permissions,
 * but does not publish the endpoint/schema needed to safely create customers
 * and jobs. Never guess vendor endpoints or return a simulated booking success.
 *
 * Once a separate test Squeegee account + official API contract is available,
 * implement: address/contact match, customer upsert, job(s) creation,
 * scheduling, duplicate handling, error reconciliation and idempotency.
 */
export const connectorReady = false; // Switch only after a verified production adapter is implemented.\n\nexport async function createBookingInSqueegee(_apiKey, _business, _booking, _clientRef) {
  const error = new Error('Squeegee connector awaiting verified API contract');
  error.code = 'CONNECTOR_UNAVAILABLE';
  throw error;
}
