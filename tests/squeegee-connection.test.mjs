import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySqueegeeConnection, SqueegeeConnectionError, connectorReady } from '../lib/squeegee.mjs';

const sampleKey = 'secret-from-secure-server-store';

test('Squeegee diagnostics are read-only and do not return service IDs', async () => {
  let calls = 0;
  const fetchMock = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api02.sqgee.com/api/v3/public/services');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer ' + sampleKey);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    return {
      ok: true, status: 200,
      json: async () => ({ success: true, data: [
        { id: 'private-id-a', description: 'Standard clean' },
        { id: 'private-id-b', description: 'Four-weekly clean' }
      ] })
    };
  };
  assert.deepEqual(await verifySqueegeeConnection(sampleKey, fetchMock), { ok: true, serviceCount: 2 });
  assert.equal(calls, 1);
  assert.equal(connectorReady, false, 'Booking creation must remain disabled');
});

test('Rejects an invalid key without leaking its value', async () => {
  await assert.rejects(
    verifySqueegeeConnection(sampleKey, async () => ({ ok: false, status: 401 })),
    (error) => error instanceof SqueegeeConnectionError &&
      error.code === 'UNAUTHORIZED' && !error.message.includes(sampleKey)
  );
});

test('Reports insufficient service permissions', async () => {
  await assert.rejects(
    verifySqueegeeConnection(sampleKey, async () => ({ ok: false, status: 403 })),
    (error) => error.code === 'FORBIDDEN'
  );
});

test('Fails closed on a 200 response that is not an approved API success', async () => {
  await assert.rejects(
    verifySqueegeeConnection(sampleKey, async () => ({
      ok: true, status: 200, json: async () => ({ success: false, error: 'Secret error detail' })
    })),
    (error) => error.code === 'INVALID_RESPONSE' && !error.message.includes('Secret error detail')
  );
});

test('Fails closed on malformed JSON', async () => {
  await assert.rejects(
    verifySqueegeeConnection(sampleKey, async () => ({
      ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); }
    })),
    (error) => error.code === 'INVALID_RESPONSE'
  );
});

test('Handles timeout and connection errors without leaking credentials', async () => {
  await assert.rejects(
    verifySqueegeeConnection(sampleKey, async () => { throw new Error('fetch failed: '+sampleKey); }),
    (error) => error.code === 'UNAVAILABLE' && !error.message.includes(sampleKey)
  );
});


test('Service catalog returns only safe ID/label pairs from a GET request', async () => {
  const { getSqueegeeServices } = await import('../lib/squeegee.mjs');
  const result = await getSqueegeeServices(sampleKey, async (url, options) => {
    assert.equal(url, 'https://api02.sqgee.com/api/v3/public/services');
    assert.equal(options.method, 'GET');
    return { ok: true, status: 200, json: async () => ({
      success: true,
      data: [
        { id: '11111111-1111-4111-8111-111111111111', description: 'Blue', customer: { name: 'Private' } },
        { id: '22222222-2222-4222-8222-222222222222', description: 'Black', apiKey: 'private' },
        { id: '11111111-1111-4111-8111-111111111111', description: 'Duplicate' }
      ]
    }) };
  });
  assert.deepEqual(result, [
    { id: '22222222-2222-4222-8222-222222222222', description: 'Black' },
    { id: '11111111-1111-4111-8111-111111111111', description: 'Blue' }
  ]);
  assert.equal(JSON.stringify(result).includes('Private'), false);
  assert.equal(JSON.stringify(result).includes('apiKey'), false);
});

test('Service catalog rejects upstream response missing usable identifiers', async () => {
  const { getSqueegeeServices } = await import('../lib/squeegee.mjs');
  await assert.rejects(
    getSqueegeeServices(sampleKey, async () => ({
      ok: true, status: 200, json: async () => ({
        success: true, data: [{ description: 'No id', secret: 'not returned' }]
      })
    })),
    (error) => error.code === 'INVALID_SERVICES'
  );
});
