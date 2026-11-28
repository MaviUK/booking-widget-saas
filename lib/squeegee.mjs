/**
 * Squeegee integration adapter.
 *
 * The production connector is deliberately disabled until its API contract
 * has been verified using a separately authorised test Squeegee account.
 * Never simulate a successful booking or expose API credentials to clients.
 */
export const connectorReady = false;

export async function createBookingInSqueegee(_apiKey, _business, _booking, _clientRef) {
  const error = new Error('Squeegee connector awaiting verified API contract');
  error.code = 'CONNECTOR_UNAVAILABLE';
  throw error;
}
